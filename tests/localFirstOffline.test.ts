import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localFirstStore } from '../services/localFirstDb';
import { mealApiClient } from '../services/apiClient';
import {
  DEFAULT_ORGANISATIONS,
  SEED_COMPLAINTS,
  SEED_EVALUATIONS,
  SEED_FORMS,
  SEED_GEO_SITES,
  SEED_REPORTS,
  SEED_RISKS,
  SEED_SUBMISSIONS
} from '../services/mealStorage';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(globalThis.navigator, 'onLine', {
    configurable: true,
    get: () => value
  });
}

describe('Zero Mock Data & Local-First Offline Engine', () => {
  beforeEach(() => {
    localFirstStore.resetMemoryForTests();
    setNavigatorOnline(false);
  });

  afterEach(() => {
    setNavigatorOnline(true);
    vi.restoreAllMocks();
  });

  it('keeps all legacy SEED_* arrays and default organisations strictly empty', () => {
    expect(DEFAULT_ORGANISATIONS).toEqual([]);
    expect(SEED_FORMS).toEqual([]);
    expect(SEED_SUBMISSIONS).toEqual([]);
    expect(SEED_RISKS).toEqual([]);
    expect(SEED_COMPLAINTS).toEqual([]);
    expect(SEED_EVALUATIONS).toEqual([]);
    expect(SEED_GEO_SITES).toEqual([]);
    expect(SEED_REPORTS).toEqual([]);
  });

  it('coalesces repeated offline putRecord writes inside sync_outbox and preserves tableName/onConflict', async () => {
    await localFirstStore.putRecord({
      entityType: 'indicator_entries',
      id: 'entry-1',
      onConflict: 'indicator_id,reporting_period_id',
      data: { id: 'entry-1', indicator_id: 'ind-1', reporting_period_id: 'per-1', actual_value: 10 },
      queueOutbox: true
    });
    await localFirstStore.putRecord({
      entityType: 'indicator_entries',
      id: 'entry-1',
      onConflict: 'indicator_id,reporting_period_id',
      data: { id: 'entry-1', indicator_id: 'ind-1', reporting_period_id: 'per-1', actual_value: 42 },
      queueOutbox: true
    });

    const outbox = await localFirstStore.getOutboxItems();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].payload.actual_value).toBe(42);
    expect(outbox[0].onConflict).toBe('indicator_id,reporting_period_id');
  });

  it('flushes sync_outbox in parent-to-child order and honors custom tableName and onConflict', async () => {
    // Queue child before parent intentionally
    await localFirstStore.putRecord({
      entityType: 'indicator_entries',
      id: 'entry-9',
      onConflict: 'indicator_id,reporting_period_id',
      data: { id: 'entry-9', indicator_id: 'ind-9', reporting_period_id: 'per-9', actual_value: 75 },
      queueOutbox: true
    });
    await localFirstStore.putRecord({
      entityType: 'frameworks',
      id: 'fw-9',
      tableName: 'logical_frameworks',
      data: { id: 'fw-9', project_id: 'proj-9', goal: 'Clean water access' },
      queueOutbox: true
    });
    await localFirstStore.putRecord({
      entityType: 'projects',
      id: 'proj-9',
      data: { id: 'proj-9', organisation_id: 'org-1', name: 'WASH Initiative' },
      queueOutbox: true
    });

    const calls: Array<{ table: string; onConflict?: string }> = [];
    const mockSupabase = {
      from: (table: string) => ({
        upsert: (_payload: any, opts?: { onConflict?: string }) => {
          calls.push({ table, onConflict: opts?.onConflict });
          return Promise.resolve({ error: null });
        },
        delete: () => ({
          eq: () => Promise.resolve({ error: null })
        })
      })
    };

    setNavigatorOnline(true);
    const res = await localFirstStore.flushOutbox({ supabaseClient: mockSupabase });
    expect(res.failed).toBe(0);
    expect(res.synced).toBe(3);
    expect(calls.map(c => c.table)).toEqual(['projects', 'indicator_entries', 'logical_frameworks']);
    expect(calls[1].onConflict).toBe('indicator_id,reporting_period_id');
    expect(await localFirstStore.getOutboxCount()).toBe(0);
  });

  it('protects unsynced local edits from being overwritten during bulkCacheRemote', async () => {
    await localFirstStore.putRecord({
      entityType: 'indicators',
      id: 'ind-dirty',
      projectId: 'proj-1',
      data: { id: 'ind-dirty', project_id: 'proj-1', name: 'Local Unsynced Edit' },
      queueOutbox: true
    });

    await localFirstStore.bulkCacheRemote({
      entityType: 'indicators',
      projectId: 'proj-1',
      rows: [
        { id: 'ind-dirty', project_id: 'proj-1', name: 'Stale Server Version' },
        { id: 'ind-clean', project_id: 'proj-1', name: 'Fresh Server Record' }
      ]
    });

    const all = await localFirstStore.getAll('indicators', { projectId: 'proj-1' });
    const dirty = all.find(r => r.id === 'ind-dirty');
    const clean = all.find(r => r.id === 'ind-clean');
    expect(dirty?.data.name).toBe('Local Unsynced Edit');
    expect(dirty?.synced).toBe(false);
    expect(clean?.data.name).toBe('Fresh Server Record');
    expect(clean?.synced).toBe(true);
  });

  it('queues V3 logframe items, period entries, datasets, and dataset rows offline with client UUIDs', async () => {
    const lfRes = await mealApiClient.saveLogframeItem({
      projectId: 'proj-offline',
      parentId: null,
      levelType: 'goal',
      title: 'Improve household nutrition',
      description: 'Survey verification',
      assumptions: 'Stable market access',
      sortOrder: 0
    });
    expect(lfRes.success).toBe(true);
    expect(lfRes.source).toBe('local');
    expect(lfRes.data?.id).toMatch(UUID_REGEX);

    const fetchedLf = await mealApiClient.getLogframeItems('proj-offline');
    expect(fetchedLf.success).toBe(true);
    expect(fetchedLf.data?.map(i => i.title)).toEqual(['Improve household nutrition']);

    const entry1 = await mealApiClient.upsertIndicatorEntry({
      indicatorId: 'ind-1',
      reportingPeriodId: 'per-1',
      actualValue: 12,
      status: 'at_risk',
      qualitativeNote: 'Initial count'
    });
    const entry2 = await mealApiClient.upsertIndicatorEntry({
      indicatorId: 'ind-1',
      reportingPeriodId: 'per-1',
      actualValue: 28,
      status: 'on_track',
      qualitativeNote: 'Updated count'
    });
    expect(entry1.success).toBe(true);
    expect(entry2.success).toBe(true);
    // Coalesced onto the same client UUID
    expect(entry2.data?.id).toBe(entry1.data?.id);
    const fetchedEntries = await mealApiClient.getIndicatorEntries(['ind-1']);
    expect(fetchedEntries.data).toHaveLength(1);
    expect(fetchedEntries.data?.[0].actualValue).toBe(28);

    const dsRes = await mealApiClient.saveDataset({
      projectId: 'proj-offline',
      name: 'Household Visits',
      sourceType: 'manual',
      columnsSchema: [{ key: 'hh', label: 'Household', type: 'text' }]
    });
    expect(dsRes.success).toBe(true);
    expect(dsRes.source).toBe('local');

    const rowRes = await mealApiClient.saveDatasetRow({
      datasetId: dsRes.data!.id,
      reportingPeriodId: null,
      rowData: { hh: 'HH-001' }
    });
    expect(rowRes.success).toBe(true);
    expect(rowRes.source).toBe('local');

    const fetchedRows = await mealApiClient.getDatasetRows(dsRes.data!.id);
    expect(fetchedRows.data).toHaveLength(1);
    expect(fetchedRows.data?.[0].rowData).toEqual({ hh: 'HH-001' });
  });
});
