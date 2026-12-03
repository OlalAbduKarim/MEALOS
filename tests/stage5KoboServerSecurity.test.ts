import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  validateAndNormalizeKoboServerUrl,
  isPrivateOrBlockedHost,
  encryptSecret,
  decryptSecret,
  deriveKoboCollectServerUrl,
  probeKoboServer,
  buildTokenHint
} from '../server/koboCore';

describe('Stage 5: KoboToolbox Server Security & Capability Probing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('normalizes preset server regions and enforces HTTPS + blocks private SSRF targets on custom URLs', () => {
    expect(validateAndNormalizeKoboServerUrl('', 'global')).toBe('https://kf.kobotoolbox.org');
    expect(validateAndNormalizeKoboServerUrl('', 'eu')).toBe('https://eu.kobotoolbox.org');
    expect(validateAndNormalizeKoboServerUrl('https://kobo.example.org/', 'custom')).toBe('https://kobo.example.org');

    expect(() => validateAndNormalizeKoboServerUrl('http://kf.example.org', 'custom')).toThrow(/HTTPS/i);
    expect(() => validateAndNormalizeKoboServerUrl('https://localhost:8080', 'custom')).toThrow(/blocked/i);
    expect(() => validateAndNormalizeKoboServerUrl('https://127.0.0.1/api', 'custom')).toThrow(/blocked/i);
    expect(() => validateAndNormalizeKoboServerUrl('https://169.254.169.254/latest', 'custom')).toThrow(/blocked/i);
    expect(() => validateAndNormalizeKoboServerUrl('https://192.168.1.20', 'custom')).toThrow(/blocked/i);
    expect(isPrivateOrBlockedHost('10.0.0.5')).toBe(true);
    expect(isPrivateOrBlockedHost('kf.kobotoolbox.org')).toBe(false);
  });

  it('encrypts and decrypts Kobo API tokens using AES-256-GCM without plaintext leakage', () => {
    const rawToken = 'kobo_live_secret_token_987654321';
    const ciphertext = encryptSecret(rawToken);

    expect(ciphertext.startsWith('v1:')).toBe(true);
    expect(ciphertext).not.toContain(rawToken);
    expect(decryptSecret(ciphertext)).toBe(rawToken);
    expect(buildTokenHint(rawToken)).toBe('kob***4321');
  });

  it('derives OpenRosa KoboCollect server URLs accurately from KPI URLs', () => {
    expect(deriveKoboCollectServerUrl('https://kf.kobotoolbox.org')).toBe('https://kc.kobotoolbox.org');
    expect(deriveKoboCollectServerUrl('https://eu.kobotoolbox.org')).toBe('https://kc-eu.kobotoolbox.org');
    expect(deriveKoboCollectServerUrl('https://kf.myngo.org')).toBe('https://kc.myngo.org');
  });

  it('probes KoboToolbox API v2 endpoints and rejects 401 unauthorized tokens', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v2/assets/')) {
        return new Response(
          JSON.stringify({ count: 2, next: null, results: [{ uid: 'a1', owner__username: 'ngo_meal' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json', Allow: 'GET, POST, OPTIONS' } }
        );
      }
      if (url.includes('/me/')) {
        return new Response(JSON.stringify({ username: 'ngo_meal' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const okRes = await probeKoboServer('https://kf.kobotoolbox.org', 'valid_token_abc');
    expect(okRes.ok).toBe(true);
    expect(okRes.accountUsername).toBe('ngo_meal');
    expect(okRes.capabilities.supportsApiV2).toBe(true);
    expect(okRes.capabilities.supportsProjectCreation).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('Invalid token', { status: 401 }))
    );
    const badRes = await probeKoboServer('https://kf.kobotoolbox.org', 'bad_token');
    expect(badRes.ok).toBe(false);
    expect(badRes.httpStatus).toBe(401);
  });
});
