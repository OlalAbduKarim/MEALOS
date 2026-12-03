import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import {
  corsHeaders,
  jsonResponse,
  decryptKoboToken,
  authenticateEdgeRequest
} from '../_shared/koboSecurity.ts';

function deriveKoboCollectUrl(kfUrl: string): string {
  if (kfUrl.includes('eu.kobotoolbox.org')) return 'https://kc-eu.kobotoolbox.org';
  if (kfUrl.includes('kf.kobotoolbox.org')) return 'https://kc.kobotoolbox.org';
  return kfUrl.replace('://kf.', '://kc.');
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const ctx = await authenticateEdgeRequest(req);
    if (!['org_admin', 'platform_admin', 'meal_officer', 'project_manager'].includes(ctx.role)) {
      return jsonResponse({ success: false, error: 'Insufficient permissions.' }, 403);
    }

    const { connectionId, projectId, form, confirmOverwrite } = await req.json();
    if (!connectionId || !projectId || !form?.id) {
      return jsonResponse({ success: false, error: 'connectionId, projectId, and form required.' }, 400);
    }

    const { data: conn } = await ctx.serviceClient
      .from('kobo_connections')
      .select('*')
      .eq('id', connectionId)
      .maybeSingle();
    if (!conn) return jsonResponse({ success: false, error: 'Connection not found.' }, 404);
    if (ctx.role !== 'platform_admin' && conn.organisation_id !== ctx.organisationId) {
      return jsonResponse({ success: false, error: 'Forbidden.' }, 403);
    }

    const { data: existingLink } = await ctx.serviceClient
      .from('kobo_form_links')
      .select('*')
      .eq('form_id', form.id)
      .maybeSingle();

    if (existingLink?.deployment_status === 'deployed' && !confirmOverwrite) {
      return jsonResponse({
        success: false,
        requiresOverwriteConfirmation: true,
        error: 'Form already deployed. Confirm overwrite to redeploy.'
      }, 409);
    }

    const { data: sec } = await ctx.serviceClient
      .from('kobo_connection_secrets')
      .select('encrypted_token')
      .eq('connection_id', conn.id)
      .maybeSingle();
    if (!sec?.encrypted_token) return jsonResponse({ success: false, error: 'Credential unavailable.' }, 400);

    const token = await decryptKoboToken(sec.encrypted_token);

    const survey = (form.fields || []).map((f: any, idx: number) => ({
      type: f.fieldType === 'number' ? 'integer' : f.fieldType === 'gps' ? 'geopoint' : 'text',
      name: f.koboQuestionName || `q_${idx + 1}`,
      label: [f.label],
      required: Boolean(f.required)
    }));

    let assetUid = existingLink?.kobo_asset_uid;
    if (assetUid) {
      const patchResp = await fetch(
        `${conn.server_url}/api/v2/assets/${encodeURIComponent(assetUid)}/?format=json`,
        {
          method: 'PATCH',
          headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: form.title, content: { survey, choices: [] } })
        }
      );
      if (!patchResp.ok) return jsonResponse({ success: false, error: `HTTP ${patchResp.status}` }, patchResp.status);
    } else {
      const createResp = await fetch(`${conn.server_url}/api/v2/assets/?format=json`, {
        method: 'POST',
        headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.title, asset_type: 'survey', content: { survey, choices: [] } })
      });
      if (!createResp.ok) return jsonResponse({ success: false, error: `HTTP ${createResp.status}` }, createResp.status);
      const created = await createResp.json();
      assetUid = created.uid;
    }

    const deployResp = await fetch(
      `${conn.server_url}/api/v2/assets/${encodeURIComponent(assetUid)}/deployment/?format=json`,
      {
        method: existingLink?.deployment_status === 'deployed' ? 'PATCH' : 'POST',
        headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: true })
      }
    );
    if (!deployResp.ok) return jsonResponse({ success: false, error: `Deploy HTTP ${deployResp.status}` }, deployResp.status);

    const deployed = await deployResp.json().catch(() => ({}));
    const { data: savedLink } = await ctx.serviceClient
      .from('kobo_form_links')
      .upsert({
        id: existingLink?.id || `kform_${form.id}`,
        organisation_id: conn.organisation_id,
        project_id: projectId,
        form_id: form.id,
        connection_id: connectionId,
        kobo_asset_uid: assetUid,
        kobo_version_id: deployed.version_id || null,
        deployed_version_number: Number(form.version) || 1,
        deployment_status: 'deployed',
        kobocollect_server_url: deriveKoboCollectUrl(conn.server_url),
        sync_enabled: true,
        updated_at: new Date().toISOString()
      })
      .select('*')
      .single();

    return jsonResponse({ success: true, data: savedLink });
  } catch (e: any) {
    return jsonResponse({ success: false, error: e.message || 'Server error' }, 400);
  }
});
