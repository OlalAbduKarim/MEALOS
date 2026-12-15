import express from 'express';
import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { createServiceRoleSupabaseClient, createUserScopedSupabaseClient } from './supabaseAuth';

interface IntegrationCaller {
  userId: string;
  email: string;
  role: string;
  organisationId: string;
  jwt: string;
}

const ALLOWED_EVENTS = new Set([
  'submission.created',
  'submission.approved',
  'indicator.updated',
  'report.published',
  'risk.escalated'
]);

async function authenticateAdmin(req: express.Request): Promise<IntegrationCaller> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    const err: any = new Error('Missing Authorization Bearer token.');
    err.status = 401;
    throw err;
  }
  const jwt = match[1].trim();
  const userClient = createUserScopedSupabaseClient(jwt);
  const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
  if (userErr || !userData?.user) {
    const err: any = new Error('Invalid or expired session.');
    err.status = 401;
    throw err;
  }

  const { data: profile } = await userClient
    .from('user_profiles')
    .select('id, email, role, organisation_id')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (!profile?.organisation_id) {
    const err: any = new Error('Organisation profile not found.');
    err.status = 403;
    throw err;
  }

  if (profile.role !== 'org_admin' && profile.role !== 'platform_admin') {
    const err: any = new Error('Administrator access required for API & Webhook management.');
    err.status = 403;
    throw err;
  }

  return {
    userId: userData.user.id,
    email: userData.user.email || profile.email || '',
    role: profile.role,
    organisationId: String(profile.organisation_id),
    jwt
  };
}

export function isPrivateOrBlockedIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const cleanIp = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(cleanIp)) {
    const parts = cleanIp.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => Number.isNaN(p))) return true;
    const [a, b] = parts;
    if (a === 127) return true; // loopback
    if (a === 10) return true; // RFC1918
    if (a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true; // multicast / reserved
  }
  return false;
}

export async function validateWebhookUrlSafe(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Webhook URL must be a valid URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Webhook URL must use https:// or http://.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname === '0.0.0.0'
  ) {
    throw new Error('Local or internal hostnames are not permitted for webhook endpoints.');
  }
  if (net.isIP(hostname) && isPrivateOrBlockedIp(hostname)) {
    throw new Error('Private or loopback IP addresses are not permitted for webhook endpoints.');
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new Error('Webhook hostname resolves to a private or reserved network address.');
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('private') || err?.message?.includes('reserved')) {
      throw err;
    }
    throw new Error(`Could not resolve webhook hostname "${hostname}".`);
  }
  return parsed;
}

function hashSecret(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function isV7MissingTable(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === 'PGRST205' || code === '42P01' || (msg.includes('relation') && msg.includes('does not exist')) || msg.includes('schema cache');
}

export function createIntegrationsRouter(): express.Router {
  const router = express.Router();

  // -------------------- API KEYS --------------------
  router.get('/keys', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const client = createUserScopedSupabaseClient(caller.jwt);
      const { data, error } = await client
        .from('api_keys')
        .select('id, name, key_prefix, scopes, created_at, last_used_at, revoked_at')
        .eq('organisation_id', caller.organisationId)
        .order('created_at', { ascending: false });

      if (error) {
        if (isV7MissingTable(error)) {
          return res.status(503).json({
            code: 'V7_MIGRATION_REQUIRED',
            error: 'Run supabase_migrations_v7_integrations.sql in Supabase SQL Editor to enable persistent API keys & webhooks.'
          });
        }
        return res.status(400).json({ error: error.message });
      }
      return res.json({ keys: data || [] });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to load API keys.' });
    }
  });

  router.post('/keys', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawScopes = Array.isArray(req.body?.scopes) ? req.body.scopes : ['read:projects', 'read:indicators'];
      const scopes = rawScopes.filter((s: unknown) => typeof s === 'string' && s.trim().length > 0).slice(0, 6);

      if (!name || name.length < 2) {
        return res.status(400).json({ error: 'API key name is required.' });
      }

      const rawToken = `mealos_${crypto.randomBytes(24).toString('hex')}`;
      const prefix = rawToken.slice(0, 14);
      const keyHash = hashSecret(rawToken);

      const client = createUserScopedSupabaseClient(caller.jwt);
      const { data, error } = await client
        .from('api_keys')
        .insert({
          organisation_id: caller.organisationId,
          name,
          key_prefix: prefix,
          key_hash: keyHash,
          scopes: scopes.length > 0 ? scopes : ['read:projects', 'read:indicators'],
          created_by: caller.userId
        })
        .select('id, name, key_prefix, scopes, created_at, last_used_at, revoked_at')
        .single();

      if (error) {
        if (isV7MissingTable(error)) {
          return res.status(503).json({
            code: 'V7_MIGRATION_REQUIRED',
            error: 'Run supabase_migrations_v7_integrations.sql in Supabase SQL Editor first.'
          });
        }
        return res.status(400).json({ error: error.message });
      }

      return res.status(201).json({ key: data, secretKey: rawToken });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to create API key.' });
    }
  });

  router.delete('/keys/:id', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const keyId = String(req.params.id || '').trim();
      const client = createUserScopedSupabaseClient(caller.jwt);
      const { error } = await client
        .from('api_keys')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', keyId)
        .eq('organisation_id', caller.organisationId);

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ revoked: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to revoke API key.' });
    }
  });

  // -------------------- WEBHOOKS --------------------
  router.get('/webhooks', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const client = createUserScopedSupabaseClient(caller.jwt);
      const { data, error } = await client
        .from('webhook_endpoints')
        .select('id, name, url, secret_hint, events, active, last_status, last_error, last_triggered_at, created_at')
        .eq('organisation_id', caller.organisationId)
        .order('created_at', { ascending: false });

      if (error) {
        if (isV7MissingTable(error)) {
          return res.status(503).json({
            code: 'V7_MIGRATION_REQUIRED',
            error: 'Run supabase_migrations_v7_integrations.sql in Supabase SQL Editor first.'
          });
        }
        return res.status(400).json({ error: error.message });
      }
      return res.json({ webhooks: data || [] });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to load webhooks.' });
    }
  });

  router.post('/webhooks', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const events = (Array.isArray(req.body?.events) ? req.body.events : []).filter(
        (e: unknown) => typeof e === 'string' && ALLOWED_EVENTS.has(e)
      );

      if (!name) return res.status(400).json({ error: 'Webhook name is required.' });
      const safeUrl = await validateWebhookUrlSafe(rawUrl);

      const signingSecret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
      const client = createUserScopedSupabaseClient(caller.jwt);
      const { data, error } = await client
        .from('webhook_endpoints')
        .insert({
          organisation_id: caller.organisationId,
          name,
          url: safeUrl.toString(),
          secret_hash: hashSecret(signingSecret),
          secret_hint: signingSecret.slice(0, 11),
          events: events.length > 0 ? events : ['submission.created', 'indicator.updated'],
          active: true
        })
        .select('id, name, url, secret_hint, events, active, last_status, last_error, last_triggered_at, created_at')
        .single();

      if (error) {
        if (isV7MissingTable(error)) {
          return res.status(503).json({
            code: 'V7_MIGRATION_REQUIRED',
            error: 'Run supabase_migrations_v7_integrations.sql in Supabase SQL Editor first.'
          });
        }
        return res.status(400).json({ error: error.message });
      }

      return res.status(201).json({ webhook: data, signingSecret });
    } catch (err: any) {
      return res.status(err?.status || 400).json({ error: err?.message || 'Failed to register webhook.' });
    }
  });

  router.post('/webhooks/:id/test', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const webhookId = String(req.params.id || '').trim();
      const client = createUserScopedSupabaseClient(caller.jwt);

      const { data: hook, error } = await client
        .from('webhook_endpoints')
        .select('id, name, url, events, active')
        .eq('id', webhookId)
        .eq('organisation_id', caller.organisationId)
        .maybeSingle();

      if (error || !hook) {
        return res.status(404).json({ error: 'Webhook endpoint not found.' });
      }

      const safeUrl = await validateWebhookUrlSafe(hook.url);
      const payload = JSON.stringify({
        event: 'mealos.webhook.test',
        organisationId: caller.organisationId,
        webhookId: hook.id,
        timestamp: new Date().toISOString(),
        data: { message: 'Test event dispatched from Mealos Analytica' }
      });

      let statusCode = 0;
      let errMsg: string | null = null;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const resp = await fetch(safeUrl.toString(), {
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'Mealos-Analytica-Webhook/1.0'
          },
          body: payload,
          signal: controller.signal
        });
        clearTimeout(timer);
        statusCode = resp.status;
        if (!resp.ok) {
          errMsg = `HTTP ${resp.status} ${resp.statusText}`;
        }
      } catch (fetchErr: any) {
        errMsg = fetchErr?.name === 'AbortError' ? 'Request timed out (8s)' : fetchErr?.message || 'Delivery failed';
      }

      await client
        .from('webhook_endpoints')
        .update({
          last_status: statusCode || null,
          last_error: errMsg,
          last_triggered_at: new Date().toISOString()
        })
        .eq('id', hook.id)
        .eq('organisation_id', caller.organisationId);

      return res.json({
        delivered: statusCode >= 200 && statusCode < 300,
        statusCode,
        error: errMsg
      });
    } catch (err: any) {
      return res.status(err?.status || 400).json({ error: err?.message || 'Webhook test failed.' });
    }
  });

  router.delete('/webhooks/:id', async (req, res) => {
    try {
      const caller = await authenticateAdmin(req);
      const webhookId = String(req.params.id || '').trim();
      const client = createUserScopedSupabaseClient(caller.jwt);
      const { error } = await client
        .from('webhook_endpoints')
        .delete()
        .eq('id', webhookId)
        .eq('organisation_id', caller.organisationId);

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ deleted: true });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'Failed to delete webhook.' });
    }
  });

  return router;
}

// Public read-only REST API v1 authenticated via X-API-Key (with Service Role lookup) or Supabase Bearer JWT
export function createPublicApiV1Router(): express.Router {
  const router = express.Router();

  async function resolveV1Client(req: express.Request): Promise<{ orgId: string; mode: 'api_key' | 'jwt'; jwt?: string }> {
    const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
    if (apiKeyHeader) {
      const serviceClient = createServiceRoleSupabaseClient();
      if (!serviceClient) {
        const err: any = new Error('Server API key verification requires SUPABASE_SERVICE_ROLE_KEY in Secrets.');
        err.status = 503;
        throw err;
      }
      const keyHash = hashSecret(apiKeyHeader);
      const { data: keyRow } = await serviceClient
        .from('api_keys')
        .select('id, organisation_id, revoked_at')
        .eq('key_hash', keyHash)
        .maybeSingle();

      if (!keyRow || keyRow.revoked_at) {
        const err: any = new Error('Invalid or revoked X-API-Key.');
        err.status = 401;
        throw err;
      }
      await serviceClient
        .from('api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', keyRow.id);

      return { orgId: String(keyRow.organisation_id), mode: 'api_key' };
    }

    const authHeader = req.headers.authorization || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      const jwt = match[1].trim();
      const userClient = createUserScopedSupabaseClient(jwt);
      const { data: u } = await userClient.auth.getUser(jwt);
      if (u?.user) {
        const { data: prof } = await userClient
          .from('user_profiles')
          .select('organisation_id')
          .eq('id', u.user.id)
          .maybeSingle();
        if (prof?.organisation_id) {
          return { orgId: String(prof.organisation_id), mode: 'jwt', jwt };
        }
      }
    }

    const err: any = new Error('Provide a valid X-API-Key header or Authorization Bearer token.');
    err.status = 401;
    throw err;
  }

  router.get('/projects', async (req, res) => {
    try {
      const ctx = await resolveV1Client(req);
      const client = ctx.mode === 'jwt' && ctx.jwt
        ? createUserScopedSupabaseClient(ctx.jwt)
        : createServiceRoleSupabaseClient()!;
      const { data, error } = await client
        .from('projects')
        .select('id, name, code, sector, status, start_date, end_date, location')
        .eq('organisation_id', ctx.orgId)
        .order('created_at', { ascending: false });
      if (error) return res.status(400).json({ error: error.message });
      return res.json({ organisationId: ctx.orgId, projects: data || [] });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'API error.' });
    }
  });

  router.get('/indicators', async (req, res) => {
    try {
      const ctx = await resolveV1Client(req);
      const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
      const client = ctx.mode === 'jwt' && ctx.jwt
        ? createUserScopedSupabaseClient(ctx.jwt)
        : createServiceRoleSupabaseClient()!;

      const { data: orgProjects } = await client
        .from('projects')
        .select('id')
        .eq('organisation_id', ctx.orgId);

      const allowedIds = new Set((orgProjects || []).map((p: any) => String(p.id)));
      const filterIds = projectId ? (allowedIds.has(projectId) ? [projectId] : []) : Array.from(allowedIds);

      if (filterIds.length === 0) {
        return res.json({ organisationId: ctx.orgId, indicators: [] });
      }

      const { data, error } = await client
        .from('indicators')
        .select('id, project_id, code, name, unit_of_measure, data_type, target_value, baseline_value, frequency, framework_level')
        .in('project_id', filterIds)
        .order('created_at', { ascending: false });

      if (error) return res.status(400).json({ error: error.message });
      return res.json({ organisationId: ctx.orgId, indicators: data || [] });
    } catch (err: any) {
      return res.status(err?.status || 500).json({ error: err?.message || 'API error.' });
    }
  });

  return router;
}
