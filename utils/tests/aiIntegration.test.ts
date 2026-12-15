import http from 'http';
import express from 'express';
import { describe, it, expect, afterEach } from 'vitest';
import { createAiRouter, GEMINI_MODEL, safeSerializePayload } from '../server/aiRouter';

async function startTestApp(router: express.Router) {
  const app = express();
  app.use(express.json());
  app.use('/api/ai', router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
}

describe('Server-Side Gemini AI Router (/api/ai/*)', () => {
  let closeServer: (() => Promise<void>) | null = null;
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  it('rejects unauthenticated requests with 401 when Bearer token is missing', async () => {
    const server = await startTestApp(createAiRouter());
    closeServer = server.close;

    const resp = await fetch(`${server.baseUrl}/api/ai/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: { id: 'p1', name: 'Clean Water Access' }, indicators: [] })
    });

    expect(resp.status).toBe(401);
    const json = await resp.json();
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/Bearer token/i);
  });

  it('enforces organisation isolation and blocks cross-organisation project access with 403', async () => {
    const server = await startTestApp(
      createAiRouter({
        authenticate: async () => ({
          userId: 'user_1',
          email: 'user1@example.org',
          organisationId: 'org_alpha'
        }),
        generateText: async () => 'Should not run'
      })
    );
    closeServer = server.close;

    const resp = await fetch(`${server.baseUrl}/api/ai/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake.jwt.token' },
      body: JSON.stringify({
        project: { id: 'p2', organisationId: 'org_beta', name: 'Other Org Project' },
        indicators: []
      })
    });

    expect(resp.status).toBe(403);
    const json = await resp.json();
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/Forbidden/i);
  });

  it('returns 503 with clear Secrets guidance when GEMINI_API_KEY is missing on server', async () => {
    delete process.env.GEMINI_API_KEY;
    const server = await startTestApp(
      createAiRouter({
        authenticate: async () => ({
          userId: 'user_1',
          email: 'user1@example.org',
          organisationId: 'org_alpha'
        })
      })
    );
    closeServer = server.close;

    const resp = await fetch(`${server.baseUrl}/api/ai/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fake.jwt.token' },
      body: JSON.stringify({
        project: { id: 'p1', organisationId: 'org_alpha', name: 'Solar Borehole Rollout' },
        indicators: [{ id: 'ind_1', name: 'Functional water points', target: 25, latestActual: 18 }]
      })
    });

    expect(resp.status).toBe(503);
    const json = await resp.json();
    expect(json.success).toBe(false);
    expect(json.error).toContain('GEMINI_API_KEY');
    expect(json.error).toContain('Settings > Secrets');
  });

  it('generates domain-agnostic insights, statistical explanations, and donor reports with grounded prompts', async () => {
    const capturedPrompts: string[] = [];
    const server = await startTestApp(
      createAiRouter({
        authenticate: async () => ({
          userId: 'user_1',
          email: 'user1@example.org',
          organisationId: 'org_agri'
        }),
        generateText: async ({ prompt }) => {
          capturedPrompts.push(prompt);
          return '## Executive Performance Summary\nGrounded analysis output.';
        }
      })
    );
    closeServer = server.close;

    const insightsResp = await fetch(`${server.baseUrl}/api/ai/insights`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt.ok' },
      body: JSON.stringify({
        project: { id: 'p1', organisationId: 'org_agri', name: 'Smallholder Irrigation Initiative' },
        indicators: [{ id: 'i1', name: 'Hectares under drip irrigation', target: 500, latestActual: 410 }]
      })
    });
    expect(insightsResp.status).toBe(200);
    const insightsJson = await insightsResp.json();
    expect(insightsJson.success).toBe(true);
    expect(insightsJson.data.model).toBe(GEMINI_MODEL);
    expect(capturedPrompts[0]).toContain('Smallholder Irrigation Initiative');
    expect(capturedPrompts[0]).toContain('Hectares under drip irrigation');

    const explainResp = await fetch(`${server.baseUrl}/api/ai/explain-analysis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt.ok' },
      body: JSON.stringify({
        organisationId: 'org_agri',
        projectName: 'Smallholder Irrigation Initiative',
        sourceLabel: 'Data Sheet: Yield Survey',
        selectedMethod: 'Paired Before / After Test',
        statsPayload: {
          pairedTTest: { nPairs: 42, meanBefore: 1.8, meanAfter: 2.9, pValue: 0.0021, significantAt05: true }
        }
      })
    });
    expect(explainResp.status).toBe(200);
    const explainJson = await explainResp.json();
    expect(explainJson.success).toBe(true);
    expect(capturedPrompts[1]).toContain('0.0021');
    expect(capturedPrompts[1]).toContain('Data Sheet: Yield Survey');

    const donorResp = await fetch(`${server.baseUrl}/api/ai/donor-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt.ok' },
      body: JSON.stringify({
        project: { id: 'p1', organisationId: 'org_agri', name: 'Smallholder Irrigation Initiative' },
        indicators: [{ id: 'i1', name: 'Hectares under drip irrigation', baseline: 120, target: 500, latestActual: 410 }],
        reportConfig: { donorName: 'Global Resilience Fund', reportingPeriodLabel: '2026-Q2' }
      })
    });
    expect(donorResp.status).toBe(200);
    const donorJson = await donorResp.json();
    expect(donorJson.success).toBe(true);
    expect(capturedPrompts[2]).toContain('Global Resilience Fund');
    expect(capturedPrompts[2]).toContain('2026-Q2');
  });

  it('bounds oversized context payloads cleanly via safeSerializePayload', () => {
    const huge = { items: Array.from({ length: 500 }, (_, i) => ({ idx: i, note: 'x'.repeat(200) })) };
    const serialized = safeSerializePayload(huge, 1500);
    expect(serialized.length).toBeLessThan(1700);
    expect(serialized).toContain('truncated');
  });
});
