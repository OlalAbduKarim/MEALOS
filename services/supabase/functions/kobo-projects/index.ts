import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import {
  corsHeaders,
  jsonResponse,
  decryptKoboToken,
  authenticateEdgeRequest
} from '../_shared/koboSecurity.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const ctx = await authenticateEdgeRequest(req);
    if (!['org_admin', 'platform_admin', 'meal_officer', 'project_manager'].includes(ctx.role)) {
      return jsonResponse({ success: false, error: 'Insufficient permissions.' }, 403);
    }

    const body = await req.json();
    const { action, connectionId, projectId, koboAssetUid, name } = body || {};
    if (!connectionId) return jsonResponse({ success: false, error: 'connectionId required.' }, 400);

    const { data: conn } = await ctx.serviceClient
      .from('kobo_connections')
      .select('*')
      .eq('id', connectionId)
      .maybeSingle();
    if (!conn) return jsonResponse({ success: false, error: 'Connection not found.' }, 404);
    if (ctx.role !== 'platform_admin' && conn.organisation_id !== ctx.organisationId) {
      return jsonResponse({ success: false, error: 'Forbidden.' }, 403);
    }

    const { data: sec } = await ctx.serviceClient
      .from('kobo_connection_secrets')
      .select('encrypted_token')
      .eq('connection_id', conn.id)
      .maybeSingle();
    if (!sec?.encrypted_token) return jsonResponse({ success: false, error: 'Server credential unavailable.' }, 400);

    const token = await decryptKoboToken(sec.encrypted_token);

    if (action === 'list') {
      const resp = await fetch(`${conn.server_url}/api/v2/assets/?asset_type=survey&format=json`, {
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      });
      if (!resp.ok) return jsonResponse({ success: false, error: `HTTP ${resp.status}` }, resp.status);
      const json = await resp.json();
      return jsonResponse({ success: true, data: json.results || [] });
    }

    if (action === 'create') {
      const resp = await fetch(`${conn.server_url}/api/v2/assets/?format=json`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ name: String(name || '').trim(), asset_type: 'survey' })
      });
      if (!resp.ok) return jsonResponse({ success: false, error: `HTTP ${resp.status}` }, resp.status);
      const created = await resp.json();
      const { data: saved } = await ctx.serviceClient
        .from('kobo_project_links')
        .upsert({
          id: `kproj_${projectId}_${created.uid}`,
          organisation_id: conn.organisation_id,
          connection_id: connectionId,
          project_id: projectId,
          kobo_asset_uid: created.uid,
          kobo_project_name: created.name || name,
          deployment_status: created.has_deployment ? 'deployed' : 'draft',
          last_synced_at: new Date().toISOString()
        })
        .select('*')
        .single();
      return jsonResponse({ success: true, data: saved });
    }

    if (action === 'link') {
      const resp = await fetch(
        `${conn.server_url}/api/v2/assets/${encodeURIComponent(koboAssetUid)}/?format=json`,
        { headers: { Authorization: `Token ${token}`, Accept: 'application/json' } }
      );
      if (!resp.ok) return jsonResponse({ success: false, error: `HTTP ${resp.status}` }, resp.status);
      const asset = await resp.json();
      const { data: saved } = await ctx.serviceClient
        .from('kobo_project_links')
        .upsert({
          id: `kproj_${projectId}_${asset.uid}`,
          organisation_id: conn.organisation_id,
          connection_id: connectionId,
          project_id: projectId,
          kobo_asset_uid: asset.uid,
          kobo_project_name: asset.name || asset.uid,
          deployment_status: asset.has_deployment ? 'deployed' : 'draft',
          deployed_version_id: asset.version_id || null,
          kobo_owner: asset.owner__username || null,
          last_synced_at: new Date().toISOString()
        })
        .select('*')
        .single();
      return jsonResponse({ success: true, data: saved });
    }

    return jsonResponse({ success: false, error: 'Unsupported action.' }, 400);
  } catch (e: any) {
    return jsonResponse({ success: false, error: e.message || 'Server error' }, 400);
  }
});
