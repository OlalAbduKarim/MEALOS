import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import {
  corsHeaders,
  jsonResponse,
  normalizeKoboServerUrl,
  encryptKoboToken,
  decryptKoboToken,
  authenticateEdgeRequest
} from '../_shared/koboSecurity.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const ctx = await authenticateEdgeRequest(req);
    const body = await req.json();
    const action = body?.action;

    if (action === 'connect') {
      if (!['org_admin', 'platform_admin'].includes(ctx.role)) {
        return jsonResponse({ success: false, error: 'Admin role required.' }, 403);
      }
      const orgId = body.organisationId || ctx.organisationId;
      if (ctx.role !== 'platform_admin' && orgId !== ctx.organisationId) {
        return jsonResponse({ success: false, error: 'Cross-organisation access denied.' }, 403);
      }
      const serverUrl = normalizeKoboServerUrl(body.serverType || 'global', body.serverUrl);
      const token = String(body.apiToken || '').trim();
      if (!token) return jsonResponse({ success: false, error: 'API token required.' }, 400);

      const assetsResp = await fetch(`${serverUrl}/api/v2/assets/?limit=1&format=json`, {
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      });
      if (!assetsResp.ok) {
        return jsonResponse({
          success: false,
          error: `KoboToolbox rejected credentials (HTTP ${assetsResp.status}).`
        }, assetsResp.status === 401 ? 401 : 400);
      }
      const meResp = await fetch(`${serverUrl}/me/?format=json`, {
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      }).catch(() => null);
      const meJson = meResp && meResp.ok ? await meResp.json().catch(() => ({})) : {};

      const connId = `kobo_${crypto.randomUUID().slice(0, 8)}`;
      const nowIso = new Date().toISOString();
      const { data: conn, error: connErr } = await ctx.serviceClient
        .from('kobo_connections')
        .upsert({
          id: connId,
          organisation_id: orgId,
          server_url: serverUrl,
          server_type: body.serverType || 'global',
          account_username: meJson.username || null,
          capabilities: {
            supportsApiV2: true,
            supportsProjectCreation: true,
            supportsXlsFormExport: true,
            supportsRestServices: true,
            supportsSubmissionsPagination: true
          },
          status: 'connected',
          last_tested_at: nowIso,
          created_by: ctx.email,
          updated_at: nowIso
        })
        .select('*')
        .single();

      if (connErr) return jsonResponse({ success: false, error: connErr.message }, 400);

      const encrypted = await encryptKoboToken(token);
      await ctx.serviceClient.from('kobo_connection_secrets').upsert({
        connection_id: conn.id,
        encrypted_token: encrypted,
        token_hint: `${token.slice(0, 3)}***${token.slice(-4)}`,
        updated_at: nowIso
      });

      return jsonResponse({ success: true, data: conn });
    }

    if (action === 'test') {
      const { data: conn } = await ctx.serviceClient
        .from('kobo_connections')
        .select('*')
        .eq('id', body.connectionId)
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
      if (!sec?.encrypted_token) {
        return jsonResponse({ success: false, error: 'No credential stored.' }, 400);
      }

      const token = await decryptKoboToken(sec.encrypted_token);
      const resp = await fetch(`${conn.server_url}/api/v2/assets/?limit=1&format=json`, {
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      });

      const ok = resp.ok;
      const { data: updated } = await ctx.serviceClient
        .from('kobo_connections')
        .update({
          status: ok ? 'connected' : 'error',
          last_tested_at: new Date().toISOString(),
          last_error: ok ? null : `HTTP ${resp.status}`
        })
        .eq('id', conn.id)
        .select('*')
        .single();

      return jsonResponse({ success: ok, data: updated, error: ok ? undefined : `HTTP ${resp.status}` }, ok ? 200 : 400);
    }

    if (action === 'disconnect') {
      if (!['org_admin', 'platform_admin'].includes(ctx.role)) {
        return jsonResponse({ success: false, error: 'Admin role required.' }, 403);
      }
      await ctx.serviceClient.from('kobo_connection_secrets').delete().eq('connection_id', body.connectionId);
      const { data: updated } = await ctx.serviceClient
        .from('kobo_connections')
        .update({ status: 'disconnected', updated_at: new Date().toISOString() })
        .eq('id', body.connectionId)
        .select('*')
        .single();
      return jsonResponse({ success: true, data: updated });
    }

    return jsonResponse({ success: false, error: 'Unsupported action.' }, 400);
  } catch (e: any) {
    return jsonResponse({ success: false, error: e.message || 'Server error' }, 400);
  }
});
