import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  classifyKoboSyncRecord,
  koboFetchWithRetry,
  syncKoboSubmissionsForFormLink
} from '../server/koboCore';

describe('Stage 7: Kobo Submission Sync, Deduplication, Retries & Conflict Detection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('classifies incoming Kobo records accurately (insert, deduplicate, upstream_modified)', () => {
    const existingMap = new Map<string, { id: string; raw_payload?: any }>([
      ['101', { id: 'sub_101', raw_payload: { _id: 101, water_taps: 5 } }]
    ]);

    expect(classifyKoboSyncRecord({}, existingMap).action).toBe('skip_invalid');
    expect(classifyKoboSyncRecord({ _id: 102, water_taps: 8 }, existingMap)).toEqual({
      action: 'insert',
      externalId: '102'
    });
    expect(classifyKoboSyncRecord({ _id: 101, water_taps: 5 }, existingMap)).toEqual({
      action: 'skip_duplicate',
      externalId: '101',
      existingId: 'sub_101'
    });
    expect(classifyKoboSyncRecord({ _id: 101, water_taps: 9 }, existingMap)).toEqual({
      action: 'conflict_modified',
      externalId: '101',
      existingId: 'sub_101'
    });
  });

  it('retries Kobo HTTP 429 rate-limit responses and succeeds on subsequent retry', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    const resp = await koboFetchWithRetry('https://kf.kobotoolbox.org/api/v2/assets/', { method: 'GET' }, 2);
    expect(resp.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('synchronises paginated Kobo submissions, enforces submitted status, skips duplicates, and detects upstream modification & deletion', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('start=0')) {
        return new Response(
          JSON.stringify({
            next: 'https://kf.kobotoolbox.org/api/v2/assets/a1/data/?limit=100&start=100&format=json',
            results: [
              { _id: 1001, _submitted_by: 'enum_a', _submission_time: '2026-03-01T12:00:00Z', taps: 4 },
              { _id: 1002, _submitted_by: 'enum_b', _submission_time: '2026-03-02T12:00:00Z', taps: 99 }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          next: null,
          results: [
            {
              _id: 1003,
              _submitted_by: 'enum_c',
              _submission_time: '2026-03-03T12:00:00Z',
              _geolocation: [0.347, 32.582],
              taps: 12
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const insertedRows: any[] = [];
    const updatedRows: Array<{ id: string; payload: any }> = [];
    const syncLogs: any[] = [];

    const mockDbClient: any = {
      from: (table: string) => {
        if (table === 'form_submissions') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [
                    // 1001 unchanged -> skip duplicate
                    {
                      id: 'ksub_form_1_1001',
                      external_submission_id: '1001',
                      raw_payload: { _id: 1001, _submitted_by: 'enum_a', _submission_time: '2026-03-01T12:00:00Z', taps: 4 },
                      sync_conflict_status: 'none'
                    },
                    // 1002 changed upstream -> mark upstream_modified
                    {
                      id: 'ksub_form_1_1002',
                      external_submission_id: '1002',
                      raw_payload: { _id: 1002, _submitted_by: 'enum_b', _submission_time: '2026-03-02T12:00:00Z', taps: 10 },
                      sync_conflict_status: 'none'
                    },
                    // 1004 missing from upstream -> mark upstream_deleted
                    {
                      id: 'ksub_form_1_1004',
                      external_submission_id: '1004',
                      raw_payload: { _id: 1004, taps: 3 },
                      sync_conflict_status: 'none'
                    }
                  ],
                  error: null
                })
              })
            }),
            insert: async (row: any) => {
              insertedRows.push(row);
              return { error: null };
            },
            update: (payload: any) => ({
              eq: async (_col: string, id: string) => {
                updatedRows.push({ id, payload });
                return { error: null };
              }
            })
          };
        }
        if (table === 'kobo_form_links') {
          return {
            update: () => ({
              eq: async () => ({ error: null })
            })
          };
        }
        if (table === 'kobo_sync_logs') {
          return {
            insert: async (row: any) => {
              syncLogs.push(row);
              return { error: null };
            }
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }
    };

    const log = await syncKoboSubmissionsForFormLink({
      dbClient: mockDbClient,
      formLink: {
        id: 'kform_1',
        organisation_id: 'org_001',
        project_id: 'proj_001',
        form_id: 'form_1',
        kobo_asset_uid: 'a1'
      },
      connRow: { server_url: 'https://kf.kobotoolbox.org' },
      token: 'secret_token_xyz',
      syncMode: 'manual'
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(log.records_fetched).toBe(3);
    expect(log.records_inserted).toBe(1);
    expect(log.records_skipped_duplicate).toBe(1);
    expect(log.conflicts_detected).toBe(2);

    // Newly synced Kobo submission strictly enters verification queue ('submitted'), never auto-approved
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0].status).toBe('submitted');
    expect(insertedRows[0].external_source).toBe('kobo');
    expect(insertedRows[0].external_submission_id).toBe('1003');
    expect(insertedRows[0].gps_location).toEqual({ latitude: 0.347, longitude: 32.582 });

    expect(updatedRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'ksub_form_1_1002',
          payload: expect.objectContaining({ sync_conflict_status: 'upstream_modified' })
        }),
        expect.objectContaining({
          id: 'ksub_form_1_1004',
          payload: { sync_conflict_status: 'upstream_deleted' }
        })
      ])
    );
    expect(syncLogs).toHaveLength(1);
  });
});
