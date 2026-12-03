import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mealApiClient } from '../services/apiClient';
import { supabase } from '../services/supabaseClient';

type QueryRecorder = {
  table: string;
  selectArgs: any[];
  eqCalls: Array<[string, any]>;
  inCalls: Array<[string, any[]]>;
  ilikeCalls: Array<[string, string]>;
  orderCalls: Array<[string, any]>;
  rangeCalls: Array<[number, number]>;
  upsertRows: any[];
};

function createSupabaseQueryMock(
  response: { data: any; error: any; count?: number | null },
  recorderList?: QueryRecorder[]
) {
  return vi.fn((table: string) => {
    const rec: QueryRecorder = {
      table,
      selectArgs: [],
      eqCalls: [],
      inCalls: [],
      ilikeCalls: [],
      orderCalls: [],
      rangeCalls: [],
      upsertRows: []
    };
    if (recorderList) recorderList.push(rec);

    const builder: any = {
      select: (...args: any[]) => {
        rec.selectArgs.push(args);
        return builder;
      },
      eq: (col: string, val: any) => {
        rec.eqCalls.push([col, val]);
        return builder;
      },
      in: (col: string, vals: any[]) => {
        rec.inCalls.push([col, vals]);
        return builder;
      },
      ilike: (col: string, pattern: string) => {
        rec.ilikeCalls.push([col, pattern]);
        return builder;
      },
      order: (col: string, opts: any) => {
        rec.orderCalls.push([col, opts]);
        return builder;
      },
      range: (from: number, to: number) => {
        rec.rangeCalls.push([from, to]);
        return builder;
      },
      upsert: (row: any) => {
        rec.upsertRows.push(row);
        return builder;
      },
      delete: () => builder,
      maybeSingle: () => Promise.resolve(response),
      then: (resolve: (val: any) => any) => resolve(response)
    };

    return builder;
  });
}

describe('Scoped & Paginated Supabase Loading', () => {
  beforeEach(() => {
    mealApiClient.clearCache();
    vi.restoreAllMocks();
  });

  it('getProjectsPage requests exact range offsets, scopes by organisation_id, and computes hasMore', async () => {
    expect(supabase).not.toBeNull();
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'proj_2',
            organisation_id: 'org_oak',
            name: 'Education Support',
            description: 'Desc',
            start_date: '2026-01-01',
            end_date: '2026-12-31'
          }
        ],
        error: null,
        count: 65
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getProjectsPage({
      organisationId: 'org_oak',
      page: 2,
      pageSize: 50
    });

    expect(res.success).toBe(true);
    expect(recorders).toHaveLength(1);
    expect(recorders[0].table).toBe('projects');
    expect(recorders[0].selectArgs[0]).toEqual(['*', { count: 'exact' }]);
    expect(recorders[0].eqCalls).toContainEqual(['organisation_id', 'org_oak']);
    expect(recorders[0].rangeCalls).toContainEqual([50, 99]);
    expect(res.data).toMatchObject({
      page: 2,
      pageSize: 50,
      totalCount: 65,
      hasMore: true
    });
    expect(res.data?.items).toHaveLength(1);
    expect(res.data?.items[0].organisationId).toBe('org_oak');
  });

  it('getIndicatorsPage short-circuits on empty projectIds without scanning Supabase', async () => {
    const fromSpy = vi.spyOn(supabase!, 'from');

    const res = await mealApiClient.getIndicatorsPage({
      projectIds: [],
      page: 1,
      pageSize: 100
    });

    expect(res.success).toBe(true);
    expect(res.data).toEqual({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 100,
      hasMore: false
    });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it('getIndicatorsPage scopes by projectIds and optional searchTerm with pagination', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'ind_1',
            project_id: 'proj_1',
            name: 'School Attendance Rate',
            unit_of_measure: '%',
            data_type: 'percentage',
            target_value: 90,
            baseline_value: 60
          }
        ],
        error: null,
        count: 1
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getIndicatorsPage({
      projectIds: ['proj_1', 'proj_2'],
      searchTerm: 'Attendance',
      page: 1,
      pageSize: 25
    });

    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('indicators');
    expect(recorders[0].inCalls).toContainEqual(['project_id', ['proj_1', 'proj_2']]);
    expect(recorders[0].ilikeCalls).toContainEqual(['name', '%Attendance%']);
    expect(recorders[0].rangeCalls).toContainEqual([0, 24]);
    expect(res.data?.hasMore).toBe(false);
    expect(res.data?.items[0].name).toBe('School Attendance Rate');
  });

  it('getDataPointsPage short-circuits on empty indicatorIds without hitting data_points table', async () => {
    const fromSpy = vi.spyOn(supabase!, 'from');

    const res = await mealApiClient.getDataPointsPage({
      projectId: 'proj_empty',
      indicatorIds: [],
      page: 1,
      pageSize: 200
    });

    expect(res.success).toBe(true);
    expect(res.data?.items).toEqual([]);
    expect(res.data?.totalCount).toBe(0);
    expect(res.data?.hasMore).toBe(false);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it('getDataPointsPage applies indicatorIds scoping, page range, and maps projectId', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'dp_101',
            indicator_id: 'ind_1',
            project_id: 'proj_1',
            actual_value: 84,
            collection_date: '2026-06-15',
            verification_status: 'verified'
          }
        ],
        error: null,
        count: 250
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getDataPointsPage({
      projectId: 'proj_1',
      indicatorIds: ['ind_1', 'ind_2'],
      page: 1,
      pageSize: 200
    });

    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('data_points');
    expect(recorders[0].inCalls).toContainEqual(['indicator_id', ['ind_1', 'ind_2']]);
    expect(recorders[0].rangeCalls).toContainEqual([0, 199]);
    expect(res.data?.hasMore).toBe(true);
    expect(res.data?.totalCount).toBe(250);
    expect(res.data?.items[0].projectId).toBe('proj_1');
  });

  it('getBoundedDataPointsForIndicators chunks >75 indicator IDs into bounded batches', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'dp_batch',
            indicator_id: 'ind_0',
            project_id: 'proj_1',
            actual_value: 12,
            collection_date: '2026-07-01'
          }
        ],
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const ids = Array.from({ length: 160 }, (_, idx) => `ind_${idx}`);
    const res = await mealApiClient.getBoundedDataPointsForIndicators(ids, 100);

    expect(res.success).toBe(true);
    // 160 / 75 -> 3 chunks (75, 75, 10)
    expect(recorders).toHaveLength(3);
    expect(recorders[0].inCalls[0][1]).toHaveLength(75);
    expect(recorders[1].inCalls[0][1]).toHaveLength(75);
    expect(recorders[2].inCalls[0][1]).toHaveLength(10);
    expect(recorders[0].rangeCalls[0]).toEqual([0, 99]);
    expect(res.data).toHaveLength(3);
  });

  it('saveDataPoint persists project_id alongside indicator_id and verifies returned row', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: {
          id: 'dp_new',
          indicator_id: 'ind_1',
          project_id: 'proj_oak_1',
          actual_value: '45',
          numerator: null,
          denominator: null,
          collection_date: '2026-07-10',
          verification_status: 'verified',
          tags: {}
        },
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.saveDataPoint({
      id: 'dp_new',
      indicatorId: 'ind_1',
      projectId: 'proj_oak_1',
      actualValue: 45,
      collectionDate: '2026-07-10'
    });

    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('data_points');
    expect(recorders[0].upsertRows[0]).toMatchObject({
      id: 'dp_new',
      indicator_id: 'ind_1',
      project_id: 'proj_oak_1',
      actual_value: 45
    });
    expect(res.data?.projectId).toBe('proj_oak_1');
    expect(res.data?.actualValue).toBe(45);
    expect(res.data?.numerator).toBeUndefined();
    expect(res.data?.denominator).toBeUndefined();
  });

  it('getIndicatorsPage preserves persisted thresholds and leaves empty status_thresholds undefined', async () => {
    const mockFrom = createSupabaseQueryMock({
      data: [
        {
          id: 'ind_norm',
          project_id: 'proj_oak_1',
          name: 'Clinic Visits',
          description: 'Total visits',
          unit_of_measure: 'Visits',
          data_type: 'numeric',
          target_value: '100',
          baseline_value: '20',
          status_thresholds: {}
        },
        {
          id: 'ind_custom',
          project_id: 'proj_oak_1',
          name: 'Outreach Coverage',
          description: 'Custom RAG thresholds',
          unit_of_measure: '%',
          data_type: 'percentage',
          target_value: '100',
          baseline_value: '0',
          status_thresholds: { offTrackLessThan: 40, atRiskLessThan: 75 }
        }
      ],
      count: 2,
      error: null
    });
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getIndicatorsPage({ projectId: 'proj_oak_1', page: 1, pageSize: 50 });
    expect(res.success).toBe(true);
    const indEmpty = res.data?.items[0];
    expect(indEmpty?.dataType).toBe('Numeric');
    expect(indEmpty?.targetValue).toBe(100);
    expect(indEmpty?.baselineValue).toBe(20);
    expect(indEmpty?.statusThresholds).toBeUndefined();

    const indCustom = res.data?.items[1];
    expect(indCustom?.dataType).toBe('Percentage');
    expect(indCustom?.statusThresholds).toEqual({ offTrackLessThan: 40, atRiskLessThan: 75 });
  });

  it('saveIndicator persists edited custom thresholds to Supabase and verifies returned row', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: {
          id: 'ind_edit_1',
          project_id: 'proj_oak_1',
          name: 'Households Trained',
          description: 'Training reach',
          unit_of_measure: 'Households',
          data_type: 'Numeric',
          target_value: 200,
          baseline_value: 10,
          directionality: 'higher_is_better',
          status_thresholds: { offTrackLessThan: 45, atRiskLessThan: 75 }
        },
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.saveIndicator({
      id: 'ind_edit_1',
      projectId: 'proj_oak_1',
      name: 'Households Trained',
      description: 'Training reach',
      unitOfMeasure: 'Households',
      dataType: 'Numeric' as any,
      targetValue: 200,
      baselineValue: 10,
      directionality: 'higher_is_better',
      statusThresholds: { offTrackLessThan: 45, atRiskLessThan: 75 }
    });

    expect(res.success).toBe(true);
    expect(recorders[0].upsertRows[0].status_thresholds).toEqual({ offTrackLessThan: 45, atRiskLessThan: 75 });
    expect(res.data?.statusThresholds).toEqual({ offTrackLessThan: 45, atRiskLessThan: 75 });

    // If RLS prevents read-back, saveIndicator reports failure instead of silently claiming success
    vi.spyOn(supabase!, 'from').mockImplementation(
      createSupabaseQueryMock({ data: null, error: null }) as any
    );
    const blocked = await mealApiClient.saveIndicator({
      id: 'ind_blocked',
      projectId: 'proj_oak_1',
      name: 'Blocked',
      description: '',
      unitOfMeasure: 'Count',
      dataType: 'Numeric' as any,
      targetValue: 10,
      statusThresholds: { offTrackLessThan: 50, atRiskLessThan: 80 }
    });
    expect(blocked.success).toBe(false);
    expect(blocked.error).toContain('RLS');
  });

  it('saveDataPoint preserves text indicator values without leaking internal _textValue tag and fails if unconfirmed', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: {
          id: 'dp_text',
          indicator_id: 'ind_text',
          project_id: 'proj_oak_1',
          actual_value: 0,
          collection_date: '2026-07-11',
          verification_status: 'verified',
          tags: { District: 'Gulu', _textValue: 'Fully Achieved' }
        },
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.saveDataPoint({
      id: 'dp_text',
      indicatorId: 'ind_text',
      projectId: 'proj_oak_1',
      actualValue: 'Fully Achieved',
      collectionDate: '2026-07-11',
      tags: { District: 'Gulu' }
    });

    expect(res.success).toBe(true);
    expect(res.data?.actualValue).toBe('Fully Achieved');
    expect(res.data?.tags).toEqual({ District: 'Gulu' });

    // If RLS prevents read-back (savedRow === null), saveDataPoint reports failure explicitly
    vi.spyOn(supabase!, 'from').mockImplementation(
      createSupabaseQueryMock({ data: null, error: null }) as any
    );
    const blockedRes = await mealApiClient.saveDataPoint({
      id: 'dp_blocked',
      indicatorId: 'ind_1',
      projectId: 'proj_oak_1',
      actualValue: 12,
      collectionDate: '2026-07-11'
    });
    expect(blockedRes.success).toBe(false);
    expect(blockedRes.error).toContain('RLS');
  });

  it('getEvaluations supports portfolio projectIds scoping and deleteEvaluation deletes by id', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'eval_1',
            project_id: 'proj_1',
            title: 'Midterm Study',
            type: 'midterm',
            status: 'in_progress',
            lead_evaluator: 'Makerere Consultancy',
            criteria: ['Relevance', 'Effectiveness'],
            recommendations: ['Scale training'],
            start_date: '2026-03-01',
            end_date: '2026-06-01'
          }
        ],
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const emptyPortfolio = await mealApiClient.getEvaluations(undefined, []);
    expect(emptyPortfolio.success).toBe(true);
    expect(emptyPortfolio.data).toEqual([]);
    expect(recorders).toHaveLength(0);

    const res = await mealApiClient.getEvaluations(undefined, ['proj_1', 'proj_2']);
    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('evaluations');
    expect(recorders[0].inCalls).toContainEqual(['project_id', ['proj_1', 'proj_2']]);
    expect(res.data?.[0].title).toBe('Midterm Study');

    const delRes = await mealApiClient.deleteEvaluation('eval_1');
    expect(delRes.success).toBe(true);
    expect(recorders[1].table).toBe('evaluations');
    expect(recorders[1].eqCalls).toContainEqual(['id', 'eval_1']);
  });

  it('getFormSubmissionsPage paginates and filters by project_id and status', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          {
            id: 'sub_51',
            form_id: 'form_1',
            project_id: 'proj_1',
            enumerator_id: 'enum_1',
            enumerator_name: 'Grace',
            submission_date: '2026-07-02T10:00:00Z',
            status: 'submitted',
            data: { q1: 10 }
          }
        ],
        error: null,
        count: 55
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getFormSubmissionsPage({
      projectId: 'proj_1',
      status: 'submitted',
      page: 3,
      pageSize: 25
    });

    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('form_submissions');
    expect(recorders[0].eqCalls).toContainEqual(['project_id', 'proj_1']);
    expect(recorders[0].eqCalls).toContainEqual(['status', 'submitted']);
    expect(recorders[0].rangeCalls).toContainEqual([50, 74]);
    expect(res.data?.page).toBe(3);
    expect(res.data?.totalCount).toBe(55);
    expect(res.data?.hasMore).toBe(true);
  });

  it('getCollectionFormSubmissionCounts fetches only form_id column and aggregates totals', async () => {
    const recorders: QueryRecorder[] = [];
    const mockFrom = createSupabaseQueryMock(
      {
        data: [
          { form_id: 'form_a' },
          { form_id: 'form_a' },
          { form_id: 'form_b' }
        ],
        error: null
      },
      recorders
    );
    vi.spyOn(supabase!, 'from').mockImplementation(mockFrom as any);

    const res = await mealApiClient.getCollectionFormSubmissionCounts('proj_1');

    expect(res.success).toBe(true);
    expect(recorders[0].table).toBe('form_submissions');
    expect(recorders[0].selectArgs[0]).toEqual(['form_id']);
    expect(recorders[0].eqCalls).toContainEqual(['project_id', 'proj_1']);
    expect(recorders[0].rangeCalls).toContainEqual([0, 4999]);
    expect(res.data).toEqual({ form_a: 2, form_b: 1 });
  });
});
