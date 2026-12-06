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

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1'
  ) {
    return true;
  }
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function normalizeKoboServerUrl(serverType: string, rawUrl?: string): string {
  if (serverType === 'global') return 'https://kf.kobotoolbox.org';
  if (serverType === 'eu') return 'https://eu.kobotoolbox.org';
  const parsed = new URL((rawUrl || '').trim());
  if (parsed.protocol !== 'https:' || !parsed.hostname || isPrivateHost(parsed.hostname)) {
    throw new Error('Custom KoboToolbox URL must be public HTTPS.');
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
}

async function getAesKey(): Promise<CryptoKey> {
  const secret = Deno.env.get('KOBO_ENCRYPTION_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  if (!secret) throw new Error('Server encryption secret is not configured.');
  const raw = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptKoboToken(plaintext: string): Promise<string> {
  const key = await getAesKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);
  const toHex = (buf: ArrayBuffer | Uint8Array) =>
    Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  return `gcm:${toHex(iv)}:${toHex(cipherBuf)}`;
}

export async function decryptKoboToken(payload: string): Promise<string> {
  const parts = String(payload || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'gcm') throw new Error('Invalid encrypted secret payload.');
  const fromHex = (hex: string) =>
    new Uint8Array((hex.match(/.{1,2}/g) || []).map(h => parseInt(h, 16)));
  const key = await getAesKey();
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromHex(parts[1]) },
    key,
    fromHex(parts[2])
  );
  return new TextDecoder().decode(plainBuf);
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
