import { serve } from 'https://deno.land/std@0.208.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders, jsonResponse } from '../_shared/koboSecurity.ts';

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ success: false, error: 'POST required.' }, 405);

  try {
    const url = new URL(req.url);
    const formLinkId = url.searchParams.get('formLinkId') || url.pathname.split('/').pop() || '';
    if (!formLinkId) return jsonResponse({ success: false, error: 'Missing formLinkId.' }, 400);

    const serviceClient = createClient(
      Deno.env.get('SUPABASE_URL') || '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '',
      { auth: { persistSession: false } }
    );

    const { data: formLink } = await serviceClient
      .from('kobo_form_links')
      .select('*')
      .eq('id', formLinkId)
      .maybeSingle();

    if (!formLink) return jsonResponse({ success: false, error: 'Unknown webhook target.' }, 404);

    const rec = await req.json();
    const extId = String(rec._id || rec._uuid || '').trim();
    if (!extId) return jsonResponse({ success: false, error: 'Missing submission _id.' }, 400);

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
      return jsonResponse({ success: true, deduplicated: true, conflict: changed });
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

    return jsonResponse({ success: true, inserted: true });
  } catch (e: any) {
    return jsonResponse({ success: false, error: e.message || 'Webhook failed.' }, 500);
  }
});
