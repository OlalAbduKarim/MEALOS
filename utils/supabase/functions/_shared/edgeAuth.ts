import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS'
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' }
  });
}

export async function authenticateEdgeRequest(req: Request): Promise<{
  userId: string;
  email: string;
  role: string;
  organisationId: string;
  userClient: SupabaseClient;
  serviceClient: SupabaseClient;
}> {
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) throw new Error('Missing Authorization header.');

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } }
  });
  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false }
  });

  const { data: userData, error } = await userClient.auth.getUser(jwt);
  if (error || !userData?.user) throw new Error('Invalid authentication token.');

  const { data: profile } = await serviceClient
    .from('user_profiles')
    .select('id, role, organisation_id')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (!profile) throw new Error('User profile missing.');

  return {
    userId: userData.user.id,
    email: userData.user.email || '',
    role: profile.role || 'viewer',
    organisationId: profile.organisation_id || '',
    userClient,
    serviceClient
  };
}
