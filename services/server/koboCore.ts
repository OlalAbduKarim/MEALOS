import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { KoboServerCapabilities, KoboServerType } from '../types';

export const PRESET_KOBO_SERVERS: Record<'global' | 'eu', string> = {
  global: 'https://kf.kobotoolbox.org',
  eu: 'https://eu.kobotoolbox.org'
};

const SECRETS_DIR = path.resolve(process.cwd(), '.server_secrets');
const KEY_FILE = path.join(SECRETS_DIR, '.kobo_master_key');
const SECRETS_STORE_FILE = path.join(SECRETS_DIR, 'kobo_secrets.enc.json');

function ensureSecretsDir() {
  if (!fs.existsSync(SECRETS_DIR)) {
    fs.mkdirSync(SECRETS_DIR, { recursive: true, mode: 0o700 });
  }
}

function getMasterKey(): Buffer {
  const envKey = process.env.KOBO_ENCRYPTION_KEY || '';
  if (envKey.trim().length >= 16) {
    return crypto.createHash('sha256').update(envKey.trim()).digest();
  }
  ensureSecretsDir();
  if (fs.existsSync(KEY_FILE)) {
    const hex = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (hex.length === 64) {
      return Buffer.from(hex, 'hex');
    }
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  return generated;
}

export function encryptSecret(plaintext: string): string {
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string): string {
  const parts = String(payload || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted secret format.');
  }
  const key = getMasterKey();
  const iv = Buffer.from(parts[1], 'hex');
  const tag = Buffer.from(parts[2], 'hex');
  const encrypted = Buffer.from(parts[3], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

export function buildTokenHint(token: string): string {
  const clean = token.trim();
  if (clean.length <= 6) return '***';
  return `${clean.slice(0, 3)}***${clean.slice(-4)}`;
}

export function isPrivateOrBlockedHost(hostname: string): boolean {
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
  // IPv4 private / link-local ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

export function validateAndNormalizeKoboServerUrl(
  rawUrl: string,
  serverType: KoboServerType
): string {
  if (serverType === 'global') return PRESET_KOBO_SERVERS.global;
  if (serverType === 'eu') return PRESET_KOBO_SERVERS.eu;

  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    throw new Error('Custom KoboToolbox server URL is invalid.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('KoboToolbox server URL must use HTTPS for secure credential transport.');
  }
  if (!parsed.hostname || isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Private, loopback, or internal network hostnames are blocked.');
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function deriveKoboCollectServerUrl(kfServerUrl: string): string {
  const clean = kfServerUrl.replace(/\/+$/, '');
  if (clean.includes('eu.kobotoolbox.org')) return 'https://kc-eu.kobotoolbox.org';
  if (clean.includes('kf.kobotoolbox.org')) return 'https://kc.kobotoolbox.org';
  return clean.replace('://kf.', '://kc.');
}

export async function koboFetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 3
): Promise<Response> {
  let attempt = 0;
  let lastError: any = null;

  while (attempt <= maxRetries) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);

      if (resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
        if (attempt === maxRetries) return resp;
        const retryAfterHeader = resp.headers.get('Retry-After');
        const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
        const delayMs = Number.isFinite(retryAfterSec)
          ? Math.min(10000, retryAfterSec * 1000)
          : Math.min(8000, 500 * Math.pow(2, attempt));
        await new Promise(r => setTimeout(r, delayMs));
        attempt += 1;
        continue;
      }

      return resp;
    } catch (err: any) {
      clearTimeout(timer);
      lastError = err;
      if (attempt === maxRetries) break;
      await new Promise(r => setTimeout(r, 500 * Math.pow(2, attempt)));
      attempt += 1;
    }
  }

  throw new Error(lastError?.message || 'KoboToolbox upstream request timed out or failed.');
}

export async function probeKoboServer(
  serverUrl: string,
  apiToken: string
): Promise<{
  ok: boolean;
  accountUsername?: string;
  capabilities: KoboServerCapabilities;
  error?: string;
  httpStatus?: number;
}> {
  const headers: Record<string, string> = {
    Authorization: `Token ${apiToken.trim()}`,
    Accept: 'application/json'
  };

  try {
    const assetsResp = await koboFetchWithRetry(`${serverUrl}/api/v2/assets/?limit=1&format=json`, {
      method: 'GET',
      headers
    }, 1);

    if (assetsResp.status === 401 || assetsResp.status === 403) {
      return {
        ok: false,
        httpStatus: assetsResp.status,
        capabilities: {
          supportsApiV2: false,
          supportsProjectCreation: false,
          supportsXlsFormExport: false,
          supportsRestServices: false,
          supportsSubmissionsPagination: false
        },
        error: 'KoboToolbox rejected the API token (401/403). Verify the token and server region.'
      };
    }

    if (!assetsResp.ok) {
      return {
        ok: false,
        httpStatus: assetsResp.status,
        capabilities: {
          supportsApiV2: false,
          supportsProjectCreation: false,
          supportsXlsFormExport: false,
          supportsRestServices: false,
          supportsSubmissionsPagination: false
        },
        error: `KoboToolbox server responded with HTTP ${assetsResp.status}.`
      };
    }

    const assetsPayload: any = await assetsResp.json().catch(() => ({}));
    const allowHeader = (assetsResp.headers.get('Allow') || '').toUpperCase();
    const supportsPostAssets = allowHeader.includes('POST') || assetsResp.ok;

    // Fetch authenticated Kobo account identity via /me/
    let accountUsername: string | undefined;
    try {
      const meResp = await koboFetchWithRetry(`${serverUrl}/me/?format=json`, {
        method: 'GET',
        headers
      }, 0);
      if (meResp.ok) {
        const meJson: any = await meResp.json().catch(() => ({}));
        accountUsername = meJson.username || meJson.email || undefined;
      }
    } catch {
      // Optional /me/ endpoint may be disabled on some custom Kobo deployments
    }

    if (!accountUsername && Array.isArray(assetsPayload?.results) && assetsPayload.results[0]?.owner__username) {
      accountUsername = assetsPayload.results[0].owner__username;
    }

    return {
      ok: true,
      httpStatus: assetsResp.status,
      accountUsername,
      capabilities: {
        supportsApiV2: true,
        supportsProjectCreation: supportsPostAssets,
        supportsXlsFormExport: true,
        supportsRestServices: true,
        supportsSubmissionsPagination: 'next' in assetsPayload || 'results' in assetsPayload,
        detectedServerLabel: serverUrl.includes('eu.')
          ? 'KoboToolbox EU Server (KPI v2)'
          : serverUrl.includes('kf.kobotoolbox.org')
            ? 'KoboToolbox Global Server (KPI v2)'
            : 'Custom KoboToolbox KPI v2 Server'
      }
    };
  } catch (e: any) {
    return {
      ok: false,
      capabilities: {
        supportsApiV2: false,
        supportsProjectCreation: false,
        supportsXlsFormExport: false,
        supportsRestServices: false,
        supportsSubmissionsPagination: false
      },
      error: e?.message || 'Unable to connect to KoboToolbox server.'
    };
  }
}

export function createServiceRoleSupabaseClient(): SupabaseClient | null {
  const url = (process.env.VITE_SUPABASE_URL || 'https://xojheaczfnlsszghykej.supabase.co').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

export function createUserScopedSupabaseClient(bearerToken: string): SupabaseClient {
  const url = (process.env.VITE_SUPABASE_URL || 'https://xojheaczfnlsszghykej.supabase.co').replace(/\/$/, '');
  const anonKey =
    process.env.VITE_SUPABASE_ANON_KEY ||
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhvamhlYWN6Zm5sc3N6Z2h5a2VqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTMwMzg4MDYsImV4cCI6MjEwODYxNDgwNn0.3t7d3gIbD7K2Hp-oRiwW0-W55yWAURpx54icPsMYZHg';
  return createClient(url, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${bearerToken}` } }
  });
}

function readLocalSecretsMap(): Record<string, { encryptedToken: string; tokenHint: string; updatedAt: string }> {
  try {
    if (!fs.existsSync(SECRETS_STORE_FILE)) return {};
    return JSON.parse(fs.readFileSync(SECRETS_STORE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeLocalSecretsMap(data: Record<string, { encryptedToken: string; tokenHint: string; updatedAt: string }>) {
  ensureSecretsDir();
  fs.writeFileSync(SECRETS_STORE_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
}

export async function saveEncryptedConnectionSecret(
  connectionId: string,
  plainToken: string
): Promise<{ tokenHint: string }> {
  const encryptedToken = encryptSecret(plainToken.trim());
  const tokenHint = buildTokenHint(plainToken);
  const serviceClient = createServiceRoleSupabaseClient();

  if (serviceClient) {
    const { error } = await serviceClient.from('kobo_connection_secrets').upsert({
      connection_id: connectionId,
      encrypted_token: encryptedToken,
      token_hint: tokenHint,
      updated_at: new Date().toISOString()
    });
    if (!error) {
      return { tokenHint };
    }
  }

  // Encrypted local backend store when SUPABASE_SERVICE_ROLE_KEY is not configured in dev env
  const store = readLocalSecretsMap();
  store[connectionId] = {
    encryptedToken,
    tokenHint,
    updatedAt: new Date().toISOString()
  };
  writeLocalSecretsMap(store);
  return { tokenHint };
}

export async function loadDecryptedConnectionSecret(connectionId: string): Promise<string | null> {
  const serviceClient = createServiceRoleSupabaseClient();
  if (serviceClient) {
    const { data, error } = await serviceClient
      .from('kobo_connection_secrets')
      .select('encrypted_token')
      .eq('connection_id', connectionId)
      .maybeSingle();
    if (!error && data?.encrypted_token) {
      return decryptSecret(data.encrypted_token);
    }
  }

  const store = readLocalSecretsMap();
  const entry = store[connectionId];
  if (!entry?.encryptedToken) return null;
  return decryptSecret(entry.encryptedToken);
}

export async function deleteEncryptedConnectionSecret(connectionId: string): Promise<void> {
  const serviceClient = createServiceRoleSupabaseClient();
  if (serviceClient) {
    await serviceClient.from('kobo_connection_secrets').delete().eq('connection_id', connectionId);
  }
  const store = readLocalSecretsMap();
  if (connectionId in store) {
    delete store[connectionId];
    writeLocalSecretsMap(store);
  }
}

export interface KoboSubmissionClassification {
  action: 'insert' | 'skip_duplicate' | 'conflict_modified' | 'skip_invalid';
  externalId?: string;
  existingId?: string;
}

export function classifyKoboSyncRecord(
  rec: Record<string, any>,
  existingMap: Map<string, { id: string; raw_payload?: any }>
): KoboSubmissionClassification {
  const extId = String(rec?._id || rec?._uuid || '').trim();
  if (!extId) return { action: 'skip_invalid' };

  const existing = existingMap.get(extId);
  if (!existing) {
    return { action: 'insert', externalId: extId };
  }

  const prevHash = existing.raw_payload ? JSON.stringify(existing.raw_payload) : '';
  const nextHash = JSON.stringify(rec);
  if (prevHash !== nextHash) {
    return { action: 'conflict_modified', externalId: extId, existingId: existing.id };
  }
  return { action: 'skip_duplicate', externalId: extId, existingId: existing.id };
}

export async function syncKoboSubmissionsForFormLink(params: {
  dbClient: SupabaseClient;
  formLink: any;
  connRow: any;
  token: string;
  syncMode: 'manual' | 'scheduled' | 'webhook';
}): Promise<Record<string, any>> {
  const { dbClient, formLink, connRow, token, syncMode } = params;
  const startedAt = new Date().toISOString();

  let nextUrl: string | null =
    `${connRow.server_url}/api/v2/assets/${encodeURIComponent(formLink.kobo_asset_uid)}/data/?limit=100&start=0&format=json`;

  const fetchedRecords: any[] = [];
  let pageGuard = 0;
  let lastStatus = 200;

  while (nextUrl && pageGuard < 50) {
    pageGuard += 1;
    const pageResp = await koboFetchWithRetry(nextUrl, {
      method: 'GET',
      headers: { Authorization: `Token ${token}`, Accept: 'application/json' }
    });
    lastStatus = pageResp.status;
    if (!pageResp.ok) {
      throw new Error(`Kobo submissions fetch failed with HTTP ${pageResp.status}`);
    }
    const json: any = await pageResp.json();
    if (Array.isArray(json.results)) {
      fetchedRecords.push(...json.results);
    }
    nextUrl = typeof json.next === 'string' && json.next.startsWith('https://') ? json.next : null;
  }

  const { data: existingSubs } = await dbClient
    .from('form_submissions')
    .select('id, external_submission_id, raw_payload, external_modified_at, sync_conflict_status')
    .eq('form_id', formLink.form_id)
    .eq('external_source', 'kobo');

  const existingMap = new Map<string, any>();
  for (const s of existingSubs || []) {
    if (s.external_submission_id) {
      existingMap.set(String(s.external_submission_id), s);
    }
  }

  let inserted = 0;
  let skippedDuplicate = 0;
  let conflictsDetected = 0;
  const seenUpstreamIds = new Set<string>();

  for (const rec of fetchedRecords) {
    const decision = classifyKoboSyncRecord(rec, existingMap);
    if (decision.action === 'skip_invalid' || !decision.externalId) continue;
    const extId = decision.externalId;
    seenUpstreamIds.add(extId);

    if (decision.action === 'conflict_modified' && decision.existingId) {
      await dbClient
        .from('form_submissions')
        .update({
          sync_conflict_status: 'upstream_modified',
          external_modified_at: rec._submission_time || new Date().toISOString(),
          raw_payload: rec
        })
        .eq('id', decision.existingId);
      conflictsDetected += 1;
      continue;
    }

    if (decision.action === 'skip_duplicate') {
      skippedDuplicate += 1;
      continue;
    }

    // Parse geopoint if present
    let gpsLocation: any = null;
    if (Array.isArray(rec._geolocation) && rec._geolocation.length >= 2) {
      const lat = Number(rec._geolocation[0]);
      const lon = Number(rec._geolocation[1]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        gpsLocation = { latitude: lat, longitude: lon };
      }
    }

    const submissionRow = {
      id: `ksub_${formLink.form_id}_${extId}`,
      form_id: formLink.form_id,
      project_id: formLink.project_id,
      enumerator_name: rec._submitted_by || rec.username || 'KoboCollect Enumerator',
      submission_date: rec._submission_time || new Date().toISOString(),
      data: rec,
      status: 'submitted', // Never bypass human verification workflow
      gps_location: gpsLocation,
      external_source: 'kobo',
      external_submission_id: extId,
      external_version_id: rec.__version__ || null,
      raw_payload: rec,
      sync_conflict_status: 'none',
      external_modified_at: rec._submission_time || new Date().toISOString()
    };

    const { error: insErr } = await dbClient.from('form_submissions').insert(submissionRow);
    if (!insErr) {
      inserted += 1;
    } else {
      skippedDuplicate += 1;
    }
  }

  // Detect upstream deletions
  for (const [extId, existing] of existingMap.entries()) {
    if (!seenUpstreamIds.has(extId) && existing.sync_conflict_status !== 'upstream_deleted') {
      await dbClient
        .from('form_submissions')
        .update({ sync_conflict_status: 'upstream_deleted' })
        .eq('id', existing.id);
      conflictsDetected += 1;
    }
  }

  const completedAt = new Date().toISOString();
  await dbClient
    .from('kobo_form_links')
    .update({ last_submission_sync_at: completedAt, updated_at: completedAt })
    .eq('id', formLink.id);

  const logRow = {
    id: `ksync_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    organisation_id: formLink.organisation_id,
    project_id: formLink.project_id,
    form_link_id: formLink.id,
    sync_mode: syncMode,
    status: 'success',
    records_fetched: fetchedRecords.length,
    records_inserted: inserted,
    records_skipped_duplicate: skippedDuplicate,
    conflicts_detected: conflictsDetected,
    http_status: lastStatus,
    started_at: startedAt,
    completed_at: completedAt
  };
  await dbClient.from('kobo_sync_logs').insert(logRow);
  return logRow;
}

let schedulerHandle: ReturnType<typeof setInterval> | null = null;

export function startKoboAutoSyncScheduler(): void {
  if (schedulerHandle) return;
  const serviceClient = createServiceRoleSupabaseClient();
  if (!serviceClient) {
    // Scheduled background polling requires service role access across sessions; skips quietly if unset in dev.
    return;
  }

  schedulerHandle = setInterval(async () => {
    try {
      const { data: links } = await serviceClient
        .from('kobo_form_links')
        .select('*')
        .eq('sync_enabled', true)
        .gt('auto_sync_interval_minutes', 0);

      if (!links || links.length === 0) return;

      const nowMs = Date.now();
      for (const fl of links) {
        const intervalMs = Math.max(5, Number(fl.auto_sync_interval_minutes || 60)) * 60_000;
        const lastSyncMs = fl.last_submission_sync_at ? new Date(fl.last_submission_sync_at).getTime() : 0;
        if (nowMs - lastSyncMs < intervalMs) continue;

        const { data: connRow } = await serviceClient
          .from('kobo_connections')
          .select('*')
          .eq('id', fl.connection_id)
          .eq('status', 'connected')
          .maybeSingle();

        if (!connRow) continue;
        const token = await loadDecryptedConnectionSecret(connRow.id);
        if (!token) continue;

        await syncKoboSubmissionsForFormLink({
          dbClient: serviceClient,
          formLink: fl,
          connRow,
          token,
          syncMode: 'scheduled'
        }).catch(err => {
          console.error(`[KoboAutoSync] Scheduled sync error for formLink ${fl.id}:`, err?.message || err);
        });
      }
    } catch (e: any) {
      console.error('[KoboAutoSync] Scheduler tick error:', e?.message || e);
    }
  }, 60_000);
}

