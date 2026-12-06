import express from 'express';
import {
  createUserScopedSupabaseClient,
  createServiceRoleSupabaseClient,
  validateAndNormalizeKoboServerUrl,
  probeKoboServer,
  saveEncryptedConnectionSecret,
  loadDecryptedConnectionSecret,
  deleteEncryptedConnectionSecret,
  deriveKoboCollectServerUrl,
  koboFetchWithRetry,
  syncKoboSubmissionsForFormLink
} from './koboCore';
import type { KoboServerType } from '../types';

interface AuthedUserContext {
  userId: string;
  email: string;
  role: string;
  organisationId: string;
  jwt: string;
  supabaseUserClient: ReturnType<typeof createUserScopedSupabaseClient>;
}

async function authenticateRequest(req: express.Request): Promise<AuthedUserContext> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const err: any = new Error('Missing Authorization Bearer token.');
    err.status = 401;
    throw err;
  }
  const jwt = match[1].trim();
  const client = createUserScopedSupabaseClient(jwt);
  const { data: userData, error: userErr } = await client.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    const err: any = new Error('Invalid or expired Supabase session token.');
    err.status = 401;
    throw err;
  }

  const { data: profile, error: profErr } = await client
    .from('user_profiles')
    .select('id, role, organisation_id')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profErr || !profile) {
    const err: any = new Error('Authenticated user profile not found.');
    err.status = 403;
    throw err;
  }

  return {
    userId: userData.user.id,
    email: userData.user.email || '',
    role: profile.role || 'viewer',
    organisationId: profile.organisation_id || '',
    jwt,
    supabaseUserClient: client
  };
}

function assertOrgAccess(ctx: AuthedUserContext, targetOrgId: string) {
  if (!targetOrgId) {
    const err: any = new Error('organisationId is required.');
    err.status = 400;
    throw err;
  }
  if (ctx.role !== 'platform_admin' && ctx.organisationId !== targetOrgId) {
    const err: any = new Error('Forbidden: Cross-organisation access denied.');
    err.status = 403;
    throw err;
  }
}

function assertRoles(ctx: AuthedUserContext, allowedRoles: string[]) {
  if (!allowedRoles.includes(ctx.role)) {
    const err: any = new Error(`Forbidden: Requires one of [${allowedRoles.join(', ')}].`);
    err.status = 403;
    throw err;
  }
}

function mapConnectionRow(d: any) {
  return {
    id: d.id,
    organisationId: d.organisation_id,
    serverUrl: d.server_url,
    serverType: d.server_type,
    accountUsername: d.account_username || undefined,
    capabilities: d.capabilities || {},
    status: d.status,
    lastTestedAt: d.last_tested_at || undefined,
    lastError: d.last_error || undefined,
    createdBy: d.created_by || undefined,
    createdAt: d.created_at,
    updatedAt: d.updated_at
  };
}

export function createKoboRouter(): express.Router {
  const router = express.Router();

  // ---------------- MODULE 4A: CONNECT / SAVE CREDENTIALS ----------------
  router.post('/admin/connect', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin']);

      const { organisationId, serverType, serverUrl, apiToken } = req.body || {};
      const orgId = organisationId || ctx.organisationId;
      assertOrgAccess(ctx, orgId);

      if (!apiToken || typeof apiToken !== 'string' || apiToken.trim().length < 8) {
        return res.status(400).json({ success: false, error: 'A valid KoboToolbox API token is required.' });
      }

      const safeType: KoboServerType =
        serverType === 'eu' || serverType === 'custom' ? serverType : 'global';
      const normalizedUrl = validateAndNormalizeKoboServerUrl(serverUrl || '', safeType);

      // Probe KoboToolbox API v2 live before persisting
      const probe = await probeKoboServer(normalizedUrl, apiToken.trim());
      if (!probe.ok) {
        return res.status(probe.httpStatus === 401 || probe.httpStatus === 403 ? 401 : 400).json({
          success: false,
          error: probe.error || 'Failed to verify KoboToolbox connection.'
        });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const nowIso = new Date().toISOString();

      const { data: existing } = await dbClient
        .from('kobo_connections')
        .select('id')
        .eq('organisation_id', orgId)
        .eq('server_url', normalizedUrl)
        .maybeSingle();

      const connectionId = existing?.id || `kobo_${Date.now().toString(36)}`;
      const upsertRow = {
        id: connectionId,
        organisation_id: orgId,
        server_url: normalizedUrl,
        server_type: safeType,
        account_username: probe.accountUsername || null,
        capabilities: probe.capabilities,
        status: 'connected',
        last_tested_at: nowIso,
        last_error: null,
        created_by: ctx.email || ctx.userId,
        updated_at: nowIso
      };

      const { data: savedConn, error: saveErr } = await dbClient
        .from('kobo_connections')
        .upsert(upsertRow)
        .select('*')
        .single();

      if (saveErr || !savedConn) {
        return res.status(500).json({
          success: false,
          error: saveErr?.message || 'Failed to save KoboToolbox connection metadata. Ensure v2 migration has run.'
        });
      }

      await saveEncryptedConnectionSecret(connectionId, apiToken.trim());

      return res.json({
        success: true,
        data: mapConnectionRow(savedConn)
      });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Connection failed.' });
    }
  });

  // ---------------- MODULE 4A: TEST SAVED CONNECTION ----------------
  router.post('/admin/test', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);

      const { connectionId } = req.body || {};
      if (!connectionId) {
        return res.status(400).json({ success: false, error: 'connectionId is required.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: connRow, error: connErr } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();

      if (connErr || !connRow) {
        return res.status(404).json({ success: false, error: 'Kobo connection not found or access denied.' });
      }
      assertOrgAccess(ctx, connRow.organisation_id);

      const token = await loadDecryptedConnectionSecret(connectionId);
      if (!token) {
        return res.status(400).json({
          success: false,
          error: 'No stored server credential found for this connection. Reconnect with your API token.'
        });
      }

      const probe = await probeKoboServer(connRow.server_url, token);
      const nowIso = new Date().toISOString();

      const { data: updatedConn } = await dbClient
        .from('kobo_connections')
        .update({
          status: probe.ok ? 'connected' : 'error',
          account_username: probe.accountUsername || connRow.account_username,
          capabilities: probe.ok ? probe.capabilities : connRow.capabilities,
          last_tested_at: nowIso,
          last_error: probe.ok ? null : (probe.error || 'Connection test failed'),
          updated_at: nowIso
        })
        .eq('id', connectionId)
        .select('*')
        .maybeSingle();

      if (!probe.ok) {
        return res.status(400).json({
          success: false,
          error: probe.error,
          data: updatedConn ? mapConnectionRow(updatedConn) : undefined
        });
      }

      return res.json({
        success: true,
        data: updatedConn ? mapConnectionRow(updatedConn) : mapConnectionRow(connRow)
      });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Test failed.' });
    }
  });

  // ---------------- MODULE 4A: DISCONNECT ----------------
  router.post('/admin/disconnect', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin']);

      const { connectionId } = req.body || {};
      if (!connectionId) {
        return res.status(400).json({ success: false, error: 'connectionId is required.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: connRow, error: connErr } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();

      if (connErr || !connRow) {
        return res.status(404).json({ success: false, error: 'Connection not found.' });
      }
      assertOrgAccess(ctx, connRow.organisation_id);

      await deleteEncryptedConnectionSecret(connectionId);

      const { data: updated } = await dbClient
        .from('kobo_connections')
        .update({
          status: 'disconnected',
          last_error: null,
          updated_at: new Date().toISOString()
        })
        .eq('id', connectionId)
        .select('*')
        .maybeSingle();

      return res.json({
        success: true,
        data: updated ? mapConnectionRow(updated) : { ...mapConnectionRow(connRow), status: 'disconnected' }
      });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Disconnect failed.' });
    }
  });

  // ---------------- MODULE 4B: LIST / REFRESH KOBO PROJECTS ----------------
  router.post('/projects/list', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);
      const { connectionId } = req.body || {};
      if (!connectionId) {
        return res.status(400).json({ success: false, error: 'connectionId is required.' });
      }

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();

      if (!connRow) return res.status(404).json({ success: false, error: 'Connection not found.' });
      assertOrgAccess(ctx, connRow.organisation_id);

      const token = await loadDecryptedConnectionSecret(connectionId);
      if (!token) {
        return res.status(400).json({ success: false, error: 'Server token missing. Reconnect Kobo account.' });
      }

      const resp = await koboFetchWithRetry(`${connRow.server_url}/api/v2/assets/?asset_type=survey&format=json`, {
        method: 'GET',
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      });

      if (!resp.ok) {
        return res.status(resp.status).json({
          success: false,
          error: `KoboToolbox returned HTTP ${resp.status} while listing survey assets.`
        });
      }

      const payload: any = await resp.json();
      const assets = (payload.results || []).map((a: any) => ({
        uid: a.uid,
        name: a.name || a.uid,
        assetType: a.asset_type,
        ownerUsername: a.owner__username,
        hasDeployment: Boolean(a.has_deployment),
        deploymentActive: Boolean(a.deployment__active),
        versionId: a.version_id || undefined,
        submissionCount: Number(a.deployment__submission_count || 0),
        dateModified: a.date_modified,
        enketoUrl: a.deployment__links?.url || a.deployment__links?.offline_url || undefined,
        kobocollectServerUrl: deriveKoboCollectServerUrl(connRow.server_url)
      }));

      return res.json({ success: true, data: assets });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Failed to fetch Kobo projects.' });
    }
  });

  // ---------------- MODULE 4B: CREATE KOBO ASSET (WHEN SUPPORTED) ----------------
  router.post('/projects/create', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);
      const { connectionId, projectId, name } = req.body || {};
      if (!connectionId || !projectId || !name) {
        return res.status(400).json({ success: false, error: 'connectionId, projectId, and name are required.' });
      }

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();
      if (!connRow) return res.status(404).json({ success: false, error: 'Connection not found.' });
      assertOrgAccess(ctx, connRow.organisation_id);

      if (connRow.capabilities && connRow.capabilities.supportsProjectCreation === false) {
        return res.status(400).json({
          success: false,
          error: 'Connected KoboToolbox server does not support remote asset creation via KPI API v2.'
        });
      }

      const token = await loadDecryptedConnectionSecret(connectionId);
      if (!token) return res.status(400).json({ success: false, error: 'Server credential unavailable.' });

      const resp = await koboFetchWithRetry(`${connRow.server_url}/api/v2/assets/?format=json`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          name: String(name).trim(),
          asset_type: 'survey',
          settings: { description: `Created from Mealos Analytica for project ${projectId}` }
        })
      });

      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        return res.status(resp.status).json({
          success: false,
          error: `KoboToolbox refused asset creation (${resp.status}): ${text.slice(0, 200)}`
        });
      }

      const created: any = await resp.json();
      const linkRow = {
        id: `kproj_${Date.now().toString(36)}`,
        organisation_id: connRow.organisation_id,
        connection_id: connectionId,
        project_id: projectId,
        kobo_asset_uid: created.uid,
        kobo_project_name: created.name || name,
        deployment_status: created.has_deployment ? 'deployed' : 'draft',
        deployed_version_id: created.version_id || null,
        kobo_owner: created.owner__username || null,
        last_synced_at: new Date().toISOString(),
        metadata: { enketoUrl: created.deployment__links?.url || null }
      };

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      await dbClient.from('kobo_project_links').upsert(linkRow);

      return res.json({ success: true, data: linkRow });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Failed to create Kobo project.' });
    }
  });

  // ---------------- MODULE 4B: ASSOCIATE OR REFRESH KOBO PROJECT ----------------
  router.post('/projects/link', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);
      const { connectionId, projectId, koboAssetUid } = req.body || {};
      if (!connectionId || !projectId || !koboAssetUid) {
        return res.status(400).json({ success: false, error: 'connectionId, projectId, and koboAssetUid are required.' });
      }

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();
      if (!connRow) return res.status(404).json({ success: false, error: 'Connection not found.' });
      assertOrgAccess(ctx, connRow.organisation_id);

      const token = await loadDecryptedConnectionSecret(connectionId);
      if (!token) return res.status(400).json({ success: false, error: 'Server credential unavailable.' });

      const resp = await koboFetchWithRetry(
        `${connRow.server_url}/api/v2/assets/${encodeURIComponent(koboAssetUid)}/?format=json`,
        {
          method: 'GET',
          headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
        }
      );

      if (!resp.ok) {
        return res.status(resp.status).json({
          success: false,
          error: `Unable to load Kobo asset ${koboAssetUid} (HTTP ${resp.status}).`
        });
      }

      const asset: any = await resp.json();
      const linkRow = {
        id: `kproj_${projectId}_${asset.uid}`,
        organisation_id: connRow.organisation_id,
        connection_id: connectionId,
        project_id: projectId,
        kobo_asset_uid: asset.uid,
        kobo_project_name: asset.name || asset.uid,
        deployment_status: asset.has_deployment ? 'deployed' : 'draft',
        deployed_version_id: asset.version_id || null,
        kobo_owner: asset.owner__username || null,
        last_synced_at: new Date().toISOString(),
        metadata: {
          submissionCount: asset.deployment__submission_count || 0,
          enketoUrl: asset.deployment__links?.url || null,
          kobocollectServerUrl: deriveKoboCollectServerUrl(connRow.server_url)
        }
      };

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: saved, error } = await dbClient
        .from('kobo_project_links')
        .upsert(linkRow)
        .select('*')
        .single();

      if (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
      return res.json({ success: true, data: saved });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Failed to associate Kobo project.' });
    }
  });

  // ---------------- MODULE 4D: DEPLOY FORM TO KOBOTOOLBOX ----------------
  router.post('/forms/deploy', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);
      const { connectionId, projectId, form, confirmOverwrite } = req.body || {};
      if (!connectionId || !projectId || !form?.id || !form?.title) {
        return res.status(400).json({ success: false, error: 'connectionId, projectId, and form payload are required.' });
      }

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', connectionId)
        .maybeSingle();
      if (!connRow) return res.status(404).json({ success: false, error: 'Connection not found.' });
      assertOrgAccess(ctx, connRow.organisation_id);

      const token = await loadDecryptedConnectionSecret(connectionId);
      if (!token) return res.status(400).json({ success: false, error: 'Server credential unavailable.' });

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: existingLink } = await dbClient
        .from('kobo_form_links')
        .select('*')
        .eq('form_id', form.id)
        .maybeSingle();

      if (existingLink && existingLink.deployment_status === 'deployed' && !confirmOverwrite) {
        return res.status(409).json({
          success: false,
          requiresOverwriteConfirmation: true,
          error: 'This form is already deployed on KoboToolbox. Confirm overwrite to redeploy a new version.'
        });
      }

      // Build valid Kobo KPI v2 JSON asset content
      const choices: Array<{ list_name: string; name: string; label: string[] }> = [];
      const survey: any[] = [];
      let currentGroup: string | null = null;

      const mapFieldTypeToKobo = (t: string): string => {
        if (t === 'number') return 'integer';
        if (t === 'date') return 'date';
        if (t === 'gps') return 'geopoint';
        if (t === 'select' || t === 'radio') return 'select_one';
        if (t === 'checkbox') return 'select_multiple';
        if (t === 'photo') return 'image';
        if (t === 'calculated') return 'calculate';
        return 'text';
      };

      for (const fld of form.fields || []) {
        const grp = fld.groupName?.trim() || null;
        if (currentGroup && grp !== currentGroup) {
          survey.push({ type: 'end_group', name: `end_${currentGroup.replace(/\W+/g, '_')}` });
          currentGroup = null;
        }
        if (grp && grp !== currentGroup) {
          const safeGrp = grp.replace(/\W+/g, '_').toLowerCase();
          survey.push({ type: 'begin_group', name: `grp_${safeGrp}`, label: [grp] });
          currentGroup = grp;
        }

        const qName = (fld.koboQuestionName || fld.id || 'q').replace(/[^a-zA-Z0-9_]/g, '_');
        const baseType = mapFieldTypeToKobo(fld.fieldType);
        const listName = fld.choiceListName || `list_${qName}`;

        if ((baseType === 'select_one' || baseType === 'select_multiple') && Array.isArray(fld.options)) {
          for (const opt of fld.options) {
            choices.push({
              list_name: listName,
              name: String(opt).toLowerCase().replace(/[^a-z0-9_]+/g, '_').slice(0, 40) || 'opt',
              label: [String(opt)]
            });
          }
        }

        const qRow: any = {
          type:
            baseType === 'select_one' || baseType === 'select_multiple'
              ? `${baseType} ${listName}`
              : baseType,
          name: qName,
          label: [fld.label || qName],
          required: Boolean(fld.required)
        };
        if (fld.relevant) qRow.relevant = fld.relevant;
        if (fld.constraintExpr) qRow.constraint = fld.constraintExpr;
        if (fld.constraintMessage) qRow.constraint_message = [fld.constraintMessage];
        if (fld.helpText) qRow.hint = [fld.helpText];

        survey.push(qRow);
      }

      if (currentGroup) {
        survey.push({ type: 'end_group', name: `end_${currentGroup.replace(/\W+/g, '_')}` });
      }

      const contentPayload = {
        survey,
        choices,
        settings: { form_title: form.title, id_string: form.id }
      };

      let assetUid = existingLink?.kobo_asset_uid;
      if (assetUid) {
        const patchResp = await koboFetchWithRetry(
          `${connRow.server_url}/api/v2/assets/${encodeURIComponent(assetUid)}/?format=json`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Token ${token}`,
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify({ name: form.title, content: contentPayload })
          }
        );
        if (!patchResp.ok) {
          const txt = await patchResp.text().catch(() => '');
          return res.status(patchResp.status).json({
            success: false,
            error: `Kobo asset update failed (${patchResp.status}): ${txt.slice(0, 200)}`
          });
        }
      } else {
        const createResp = await koboFetchWithRetry(`${connRow.server_url}/api/v2/assets/?format=json`, {
          method: 'POST',
          headers: {
            Authorization: `Token ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            name: form.title,
            asset_type: 'survey',
            content: contentPayload
          })
        });
        if (!createResp.ok) {
          const txt = await createResp.text().catch(() => '');
          return res.status(createResp.status).json({
            success: false,
            error: `Kobo asset creation failed (${createResp.status}): ${txt.slice(0, 200)}`
          });
        }
        const createdAsset: any = await createResp.json();
        assetUid = createdAsset.uid;
      }

      // Deploy / Redeploy the asset
      const deployResp = await koboFetchWithRetry(
        `${connRow.server_url}/api/v2/assets/${encodeURIComponent(assetUid!)}/deployment/?format=json`,
        {
          method: existingLink?.deployment_status === 'deployed' ? 'PATCH' : 'POST',
          headers: {
            Authorization: `Token ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({ active: true })
        }
      );

      if (!deployResp.ok) {
        const txt = await deployResp.text().catch(() => '');
        return res.status(deployResp.status).json({
          success: false,
          error: `Kobo deployment step failed (${deployResp.status}): ${txt.slice(0, 200)}`
        });
      }

      const deployedJson: any = await deployResp.json().catch(() => ({}));
      const linkRecord = {
        id: existingLink?.id || `kform_${form.id}`,
        organisation_id: connRow.organisation_id,
        project_id: projectId,
        form_id: form.id,
        connection_id: connectionId,
        kobo_asset_uid: assetUid,
        kobo_version_id: deployedJson.version_id || deployedJson.asset?.version_id || null,
        deployed_version_number: Number(form.version) || 1,
        deployment_status: 'deployed',
        enketo_url: deployedJson.asset?.deployment__links?.url || existingLink?.enketo_url || null,
        kobocollect_server_url: deriveKoboCollectServerUrl(connRow.server_url),
        sync_enabled: true,
        updated_at: new Date().toISOString()
      };

      const { data: savedLink, error: linkErr } = await dbClient
        .from('kobo_form_links')
        .upsert(linkRecord)
        .select('*')
        .single();

      if (linkErr) {
        return res.status(400).json({ success: false, error: linkErr.message });
      }

      return res.json({ success: true, data: savedLink });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Deployment error.' });
    }
  });

  // ---------------- MODULE 4F & 4G: PAGINATED SUBMISSION SYNC + CONFLICT DETECTION ----------------
  router.post('/sync/pull', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager', 'reviewer']);
      const { formLinkId, syncMode } = req.body || {};
      if (!formLinkId) {
        return res.status(400).json({ success: false, error: 'formLinkId is required.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: formLink, error: flErr } = await ctx.supabaseUserClient
        .from('kobo_form_links')
        .select('*')
        .eq('id', formLinkId)
        .maybeSingle();

      if (flErr || !formLink) {
        return res.status(404).json({ success: false, error: 'Kobo form link not found.' });
      }
      assertOrgAccess(ctx, formLink.organisation_id);

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', formLink.connection_id)
        .maybeSingle();
      if (!connRow) {
        return res.status(404).json({ success: false, error: 'Parent Kobo connection missing.' });
      }

      const token = await loadDecryptedConnectionSecret(connRow.id);
      if (!token) {
        return res.status(400).json({ success: false, error: 'Server credential unavailable for sync.' });
      }

      const mode = syncMode === 'scheduled' || syncMode === 'webhook' ? syncMode : 'manual';
      const logRow = await syncKoboSubmissionsForFormLink({
        dbClient,
        formLink,
        connRow,
        token,
        syncMode: mode
      });

      return res.json({ success: true, data: logRow });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Submission sync failed.' });
    }
  });

  // ---------------- MODULE 4F: SCHEDULED SYNC CONFIGURATION ----------------
  router.post('/sync/schedule', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager']);
      const { formLinkId, syncEnabled, autoSyncIntervalMinutes } = req.body || {};
      if (!formLinkId) {
        return res.status(400).json({ success: false, error: 'formLinkId is required.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: formLink } = await ctx.supabaseUserClient
        .from('kobo_form_links')
        .select('*')
        .eq('id', formLinkId)
        .maybeSingle();

      if (!formLink) {
        return res.status(404).json({ success: false, error: 'Kobo form link not found.' });
      }
      assertOrgAccess(ctx, formLink.organisation_id);

      const safeInterval = Number.isFinite(Number(autoSyncIntervalMinutes))
        ? Math.max(0, Math.min(1440, Math.round(Number(autoSyncIntervalMinutes))))
        : 60;

      const { data: updated, error } = await dbClient
        .from('kobo_form_links')
        .update({
          sync_enabled: Boolean(syncEnabled),
          auto_sync_interval_minutes: safeInterval,
          updated_at: new Date().toISOString()
        })
        .eq('id', formLinkId)
        .select('*')
        .single();

      if (error) return res.status(400).json({ success: false, error: error.message });
      return res.json({ success: true, data: updated });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Failed to update sync schedule.' });
    }
  });

  // ---------------- MODULE 4F: REGISTER KOBO REST SERVICE WEBHOOK ----------------
  router.post('/forms/register-webhook', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer']);
      const { formLinkId, webhookBaseUrl } = req.body || {};
      if (!formLinkId || !webhookBaseUrl) {
        return res.status(400).json({ success: false, error: 'formLinkId and webhookBaseUrl are required.' });
      }

      let parsedHookBase: URL;
      try {
        parsedHookBase = new URL(String(webhookBaseUrl).trim());
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid webhook base URL.' });
      }
      if (!['https:', 'http:'].includes(parsedHookBase.protocol)) {
        return res.status(400).json({ success: false, error: 'Invalid webhook URL protocol.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: formLink } = await ctx.supabaseUserClient
        .from('kobo_form_links')
        .select('*')
        .eq('id', formLinkId)
        .maybeSingle();
      if (!formLink) return res.status(404).json({ success: false, error: 'Form link not found.' });
      assertOrgAccess(ctx, formLink.organisation_id);

      const { data: connRow } = await ctx.supabaseUserClient
        .from('kobo_connections')
        .select('*')
        .eq('id', formLink.connection_id)
        .maybeSingle();
      if (!connRow) return res.status(404).json({ success: false, error: 'Parent connection missing.' });

      const token = await loadDecryptedConnectionSecret(connRow.id);
      if (!token) return res.status(400).json({ success: false, error: 'Server credential missing.' });

      const endpointUrl = `${parsedHookBase.origin}/api/kobo/webhook/${encodeURIComponent(formLinkId)}`;
      const hookResp = await koboFetchWithRetry(
        `${connRow.server_url}/api/v2/assets/${encodeURIComponent(formLink.kobo_asset_uid)}/hooks/?format=json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Token ${token}`,
            'Content-Type': 'application/json',
            Accept: 'application/json'
          },
          body: JSON.stringify({
            name: 'Mealos Analytica Webhook',
            endpoint: endpointUrl,
            active: true,
            subset_fields: []
          })
        }
      );

      if (!hookResp.ok) {
        const txt = await hookResp.text().catch(() => '');
        return res.status(hookResp.status).json({
          success: false,
          error: `KoboToolbox rejected webhook registration (${hookResp.status}): ${txt.slice(0, 180)}`
        });
      }

      const hookJson: any = await hookResp.json().catch(() => ({}));
      const { data: updated, error } = await dbClient
        .from('kobo_form_links')
        .update({
          webhook_uid: hookJson.uid || hookJson.id || 'registered',
          updated_at: new Date().toISOString()
        })
        .eq('id', formLinkId)
        .select('*')
        .single();

      if (error) return res.status(400).json({ success: false, error: error.message });
      return res.json({ success: true, data: updated });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Webhook registration failed.' });
    }
  });

  // ---------------- MODULE 4G: RESOLVE UPSTREAM CONFLICT ----------------
  router.post('/sync/resolve-conflict', async (req, res) => {
    try {
      const ctx = await authenticateRequest(req);
      assertRoles(ctx, ['org_admin', 'platform_admin', 'meal_officer', 'project_manager', 'reviewer']);
      const { submissionId, resolution } = req.body || {};
      if (!submissionId || !['accept_upstream', 'keep_local'].includes(resolution)) {
        return res.status(400).json({ success: false, error: 'submissionId and valid resolution are required.' });
      }

      const dbClient = createServiceRoleSupabaseClient() || ctx.supabaseUserClient;
      const { data: subRow } = await ctx.supabaseUserClient
        .from('form_submissions')
        .select('*')
        .eq('id', submissionId)
        .maybeSingle();

      if (!subRow) {
        return res.status(404).json({ success: false, error: 'Submission not found.' });
      }

      const updates: any = {
        sync_conflict_status: 'resolved',
        review_notes: `${subRow.review_notes || ''} [Kobo conflict resolved (${resolution}) by ${ctx.email}]`.trim()
      };
      if (resolution === 'accept_upstream' && subRow.raw_payload) {
        updates.data = subRow.raw_payload;
        updates.status = 'under_review';
      }

      const { data: updated, error } = await dbClient
        .from('form_submissions')
        .update(updates)
        .eq('id', submissionId)
        .select('*')
        .single();

      if (error) return res.status(400).json({ success: false, error: error.message });

      await dbClient.from('audit_logs').insert({
        id: `aud_${Date.now().toString(36)}`,
        organisation_id: ctx.organisationId || 'org_001',
        project_id: subRow.project_id || null,
        actor_name: ctx.email,
        actor_role: ctx.role,
        action: 'RESOLVE_KOBO_CONFLICT',
        entity_type: 'form_submission',
        entity_id: submissionId,
        details: `Kobo sync conflict (${subRow.sync_conflict_status}) resolved as "${resolution}" by ${ctx.email}`,
        timestamp: new Date().toISOString()
      });

      return res.json({ success: true, data: updated });
    } catch (e: any) {
      return res.status(e.status || 400).json({ success: false, error: e.message || 'Conflict resolution failed.' });
    }
  });

  // ---------------- MODULE 4F: KOBO REST SERVICE WEBHOOK RECEIVER ----------------
  router.post('/webhook/:formLinkId', async (req, res) => {
    try {
      const { formLinkId } = req.params;
      const serviceClient = createServiceRoleSupabaseClient();
      if (!serviceClient) {
        return res.status(503).json({
          success: false,
          error: 'SUPABASE_SERVICE_ROLE_KEY is required on server to process asynchronous Kobo webhooks.'
        });
      }

      const { data: formLink } = await serviceClient
        .from('kobo_form_links')
        .select('*')
        .eq('id', formLinkId)
        .maybeSingle();

      if (!formLink) {
        return res.status(404).json({ success: false, error: 'Unknown webhook target.' });
      }

      const rec = req.body || {};
      const extId = String(rec._id || rec._uuid || '');
      if (!extId) {
        return res.status(400).json({ success: false, error: 'Payload missing Kobo submission _id/_uuid.' });
      }

      const { data: existing } = await serviceClient
        .from('form_submissions')
        .select('id, raw_payload')
        .eq('form_id', formLink.form_id)
        .eq('external_source', 'kobo')
        .eq('external_submission_id', extId)
        .maybeSingle();

      if (existing) {
        const changed = JSON.stringify(existing.raw_payload || {}) !== JSON.stringify(rec);
        if (changed) {
          await serviceClient
            .from('form_submissions')
            .update({
              sync_conflict_status: 'upstream_modified',
              raw_payload: rec,
              external_modified_at: new Date().toISOString()
            })
            .eq('id', existing.id);
        }
        return res.json({ success: true, deduplicated: true, conflict: changed });
      }

      await serviceClient.from('form_submissions').insert({
        id: `ksub_${formLink.form_id}_${extId}`,
        form_id: formLink.form_id,
        project_id: formLink.project_id,
        enumerator_name: rec._submitted_by || 'KoboCollect Enumerator',
        submission_date: rec._submission_time || new Date().toISOString(),
        data: rec,
        status: 'submitted',
        external_source: 'kobo',
        external_submission_id: extId,
        raw_payload: rec,
        sync_conflict_status: 'none'
      });

      return res.json({ success: true, inserted: true });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e.message || 'Webhook error.' });
    }
  });

  return router;
}
