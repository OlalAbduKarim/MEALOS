import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import {
  corsHeaders,
  jsonResponse,
  decryptKoboToken,
  authenticateEdgeRequest
} from '../_shared/koboSecurity.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const startedAt = new Date().toISOString();
  try {
    const ctx = await authenticateEdgeRequest(req);
    if (!['org_admin', 'platform_admin', 'meal_officer', 'project_manager', 'reviewer'].includes(ctx.role)) {
      return jsonResponse({ success: false, error: 'Insufficient permissions.' }, 403);
    }

    const { formLinkId, syncMode } = await req.json();
    if (!formLinkId) return jsonResponse({ success: false, error: 'formLinkId required.' }, 400);

    const { data: formLink } = await ctx.serviceClient
      .from('kobo_form_links')
      .select('*')
      .eq('id', formLinkId)
      .maybeSingle();
    if (!formLink) return jsonResponse({ success: false, error: 'Form link not found.' }, 404);
    if (ctx.role !== 'platform_admin' && formLink.organisation_id !== ctx.organisationId) {
      return jsonResponse({ success: false, error: 'Forbidden.' }, 403);
    }

    const { data: conn } = await ctx.serviceClient
      .from('kobo_connections')
      .select('*')
      .eq('id', formLink.connection_id)
      .maybeSingle();
    if (!conn) return jsonResponse({ success: false, error: 'Connection missing.' }, 404);

    const { data: sec } = await ctx.serviceClient
      .from('kobo_connection_secrets')
      .select('encrypted_token')
      .eq('connection_id', conn.id)
      .maybeSingle();
    if (!sec?.encrypted_token) return jsonResponse({ success: false, error: 'Credential unavailable.' }, 400);

    const token = await decryptKoboToken(sec.encrypted_token);
    let nextUrl: string | null =
      `${conn.server_url}/api/v2/assets/${encodeURIComponent(formLink.kobo_asset_uid)}/data/?limit=100&start=0&format=json`;
    const fetched: any[] = [];
    let guard = 0;

    while (nextUrl && guard < 50) {
      guard += 1;
      const resp = await fetch(nextUrl, {
        headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
      });
      if (!resp.ok) throw new Error(`Kobo returned HTTP ${resp.status}`);
      const json = await resp.json();
      if (Array.isArray(json.results)) fetched.push(...json.results);
      nextUrl = typeof json.next === 'string' && json.next.startsWith('https://') ? json.next : null;
    }

    const { data: existingSubs } = await ctx.serviceClient
      .from('form_submissions')
      .select('id, external_submission_id, raw_payload')
      .eq('form_id', formLink.form_id)
      .eq('external_source', 'kobo');

    const existingMap = new Map<string, any>();
    for (const s of existingSubs || []) {
      if (s.external_submission_id) existingMap.set(String(s.external_submission_id), s);
    }

    let inserted = 0;
    let skippedDuplicate = 0;
    let conflictsDetected = 0;

    for (const rec of fetched) {
      const extId = String(rec._id || rec._uuid || '').trim();
      if (!extId) continue;
      const existing = existingMap.get(extId);
      if (existing) {
        if (JSON.stringify(existing.raw_payload || {}) !== JSON.stringify(rec)) {
          await ctx.serviceClient
            .from('form_submissions')
            .update({ sync_conflict_status: 'upstream_modified', raw_payload: rec })
            .eq('id', existing.id);
          conflictsDetected += 1;
        } else {
          skippedDuplicate += 1;
        }
        continue;
      }

      const { error: insErr } = await ctx.serviceClient.from('form_submissions').insert({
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
      if (!insErr) inserted += 1;
      else skippedDuplicate += 1;
    }

    const completedAt = new Date().toISOString();
    await ctx.serviceClient
      .from('kobo_form_links')
      .update({ last_submission_sync_at: completedAt })
      .eq('id', formLink.id);

    const logRow = {
      id: `ksync_${crypto.randomUUID().slice(0, 8)}`,
      organisation_id: formLink.organisation_id,
      project_id: formLink.project_id,
      form_link_id: formLink.id,
      sync_mode: syncMode || 'manual',
      status: 'success',
      records_fetched: fetched.length,
      records_inserted: inserted,
      records_skipped_duplicate: skippedDuplicate,
      conflicts_detected: conflictsDetected,
      started_at: startedAt,
      completed_at: completedAt
    };
    await ctx.serviceClient.from('kobo_sync_logs').insert(logRow);

    return jsonResponse({ success: true, data: logRow });
  } catch (e: any) {
    return jsonResponse({ success: false, error: e.message || 'Sync error' }, 400);
  }
});
