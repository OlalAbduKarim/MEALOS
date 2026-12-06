import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAnomalyGuidance,
  checkIndicatorEntryPeriodDeviation,
  classifyColumnType,
  computeDatasetAnomalies,
  computeDatasetSidePanelStats,
  findMissingCellsInPopulatedRows,
  isValidCalendarDate,
  parseBooleanValue
} from '../utils/datasetAnalytics';
import { computePearsonCorrelation } from '../utils/statisticsEngine';
import {
  DatasetAnomaly,
  DatasetColumnSchema,
  DatasetRow,
  Indicator,
  IndicatorDataType,
  IndicatorEntry,
  ReportingPeriod
} from '../types';
import { mealApiClient } from '../services/apiClient';
import { supabase } from '../services/supabaseClient';

describe('V4 Dataset Anomaly Detection, Type-Aware Stats Side Panel & Period Checks', () => {
  const genericSchema: DatasetColumnSchema[] = [
    { key: 'Region', label: 'Region', type: 'categorical' },
    { key: 'Harvest_Kg', label: 'Harvest_Kg', type: 'number' },
    { key: 'Visit_Date', label: 'Visit_Date', type: 'date' },
    { key: 'Verified', label: 'Verified', type: 'boolean' },
    { key: 'Notes', label: 'Notes', type: 'text' },
    { key: 'Double_Harvest', label: 'Double_Harvest', type: 'formula', formulaExpression: '{Harvest_Kg} * 2' }
  ];

  it('safely detects type mismatches, IQR mild/extreme outliers, missingness spikes, and duplicate rows', () => {
    const rows: DatasetRow[] = [
      { id: 'r1', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '10', Visit_Date: '2026-01-10', Verified: 'Yes', Notes: 'ok' } },
      { id: 'r2', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '12', Visit_Date: '2026-01-12', Verified: 'true', Notes: 'ok' } },
      { id: 'r3', datasetId: 'ds1', rowData: { Region: 'South', Harvest_Kg: '11', Visit_Date: '2026-01-14', Verified: 'no', Notes: '' } },
      { id: 'r4', datasetId: 'ds1', rowData: { Region: 'East', Harvest_Kg: '13', Visit_Date: '2026-01-16', Verified: 'false', Notes: '' } },
      { id: 'r5', datasetId: 'ds1', rowData: { Region: 'West', Harvest_Kg: '10', Visit_Date: '2026-01-18', Verified: 'Yes', Notes: '' } },
      { id: 'r6', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '12', Visit_Date: '2026-01-20', Verified: 'No', Notes: '' } },
      // Mild outlier: values mostly 10..13 -> Q1=10, Q3=13, IQR=3 -> 1.5*IQR upper=17.5, 3*IQR upper=22
      { id: 'r7', datasetId: 'ds1', rowData: { Region: 'South', Harvest_Kg: '19', Visit_Date: '2026-01-22', Verified: 'Yes', Notes: '' } },
      // Extreme outlier + invalid date
      { id: 'r8', datasetId: 'ds1', rowData: { Region: 'East', Harvest_Kg: '50', Visit_Date: '2026-02-30', Verified: 'Yes', Notes: '' } },
      // Type mismatch in number & boolean columns
      { id: 'r9', datasetId: 'ds1', rowData: { Region: 'West', Harvest_Kg: 'not-a-number', Visit_Date: '2026-01-25', Verified: 'maybe', Notes: '' } },
      // Exact duplicate of r1
      { id: 'r10', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '10', Visit_Date: '2026-01-10', Verified: 'Yes', Notes: 'ok' } }
    ];

    const anomalies = computeDatasetAnomalies('ds1', rows, genericSchema);

    // Dirty text inside Number column does not crash and flags type_mismatch
    expect(
      anomalies.some((a) => a.rowId === 'r9' && a.columnKey === 'Harvest_Kg' && a.anomalyType === 'type_mismatch' && a.severity === 'critical')
    ).toBe(true);

    // Invalid calendar date 2026-02-30 flagged
    expect(
      anomalies.some((a) => a.rowId === 'r8' && a.columnKey === 'Visit_Date' && a.anomalyType === 'type_mismatch' && a.severity === 'critical')
    ).toBe(true);

    // Invalid boolean 'maybe' flagged
    expect(
      anomalies.some((a) => a.rowId === 'r9' && a.columnKey === 'Verified' && a.anomalyType === 'type_mismatch' && a.severity === 'critical')
    ).toBe(true);

    // Outliers (mild and extreme)
    expect(
      anomalies.some((a) => a.rowId === 'r7' && a.columnKey === 'Harvest_Kg' && a.anomalyType === 'outlier_mild' && a.severity === 'warning')
    ).toBe(true);
    expect(
      anomalies.some((a) => a.rowId === 'r8' && a.columnKey === 'Harvest_Kg' && a.anomalyType === 'outlier_extreme' && a.severity === 'critical')
    ).toBe(true);

    // Missingness spike on Notes (7/10 = 70% blank > 25%)
    expect(
      anomalies.some((a) => a.rowId === null && a.columnKey === 'Notes' && a.anomalyType === 'missing_spike' && a.severity === 'warning')
    ).toBe(true);

    // Exact duplicate row r10
    expect(
      anomalies.some((a) => a.rowId === 'r10' && a.anomalyType === 'duplicate_row' && a.severity === 'warning')
    ).toBe(true);
  });

  it('guards IQR outlier checks when n < 4 or when IQR === 0', () => {
    const numSchema: DatasetColumnSchema[] = [{ key: 'Score', label: 'Score', type: 'number' }];

    // n = 3 -> no IQR outliers
    const smallRows: DatasetRow[] = [
      { id: 's1', datasetId: 'ds', rowData: { Score: '10' } },
      { id: 's2', datasetId: 'ds', rowData: { Score: '10' } },
      { id: 's3', datasetId: 'ds', rowData: { Score: '9999' } }
    ];
    expect(computeDatasetAnomalies('ds', smallRows, numSchema).filter((a) => a.anomalyType.startsWith('outlier_'))).toHaveLength(0);

    // IQR = 0 (mostly identical values) -> no false extreme outlier flood
    const flatRows: DatasetRow[] = [
      { id: 'f1', datasetId: 'ds', rowData: { Score: '5' } },
      { id: 'f2', datasetId: 'ds', rowData: { Score: '5' } },
      { id: 'f3', datasetId: 'ds', rowData: { Score: '5' } },
      { id: 'f4', datasetId: 'ds', rowData: { Score: '5' } },
      { id: 'f5', datasetId: 'ds', rowData: { Score: '5' } },
      { id: 'f6', datasetId: 'ds', rowData: { Score: '6' } }
    ];
    expect(computeDatasetAnomalies('ds', flatRows, numSchema).filter((a) => a.anomalyType.startsWith('outlier_'))).toHaveLength(0);
  });

  it('parses boolean & calendar date types cleanly and classifies boolean columns', () => {
    expect(parseBooleanValue('Yes')).toBe(true);
    expect(parseBooleanValue('FALSE')).toBe(false);
    expect(parseBooleanValue('unknown')).toBeNull();
    expect(isValidCalendarDate('2026-02-28')).toBe(true);
    expect(isValidCalendarDate('2026-02-29')).toBe(false);
    expect(classifyColumnType(['true', 'false', 'yes', 'no'])).toBe('boolean');
  });

  it('computes type-aware Side Panel descriptive stats for Number, Formula, Category, Text, Date, and Boolean columns', () => {
    const rows: DatasetRow[] = [
      { id: '1', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '10', Visit_Date: '2026-01-01', Verified: 'Yes', Notes: 'alpha' } },
      { id: '2', datasetId: 'ds1', rowData: { Region: 'North', Harvest_Kg: '20', Visit_Date: '2026-01-11', Verified: 'No', Notes: 'beta' } },
      { id: '3', datasetId: 'ds1', rowData: { Region: 'South', Harvest_Kg: '30', Visit_Date: '2026-01-21', Verified: 'Yes', Notes: 'alpha' } },
      { id: '4', datasetId: 'ds1', rowData: { Region: 'East', Harvest_Kg: '40', Visit_Date: 'bad-date', Verified: '', Notes: '' } }
    ];
    const openAnomalies: DatasetAnomaly[] = [
      {
        id: 'a1',
        datasetId: 'ds1',
        rowId: '4',
        columnKey: 'Visit_Date',
        anomalyType: 'type_mismatch',
        severity: 'critical',
        message: 'Invalid date',
        status: 'open'
      }
    ];

    const stats = computeDatasetSidePanelStats(rows, genericSchema, openAnomalies);
    expect(stats.overview.totalRows).toBe(4);
    expect(stats.overview.totalColumns).toBe(6);
    expect(stats.overview.openAnomaliesCount).toBe(1);
    expect(stats.overview.completenessPct).toBeGreaterThan(80);

    const numCol = stats.columns.find((c) => c.key === 'Harvest_Kg');
    expect(numCol?.kind).toBe('numeric');
    if (numCol?.kind === 'numeric') {
      expect(numCol.validCount).toBe(4);
      expect(numCol.mean).toBe(25);
      expect(numCol.median).toBe(25);
      expect(numCol.min).toBe(10);
      expect(numCol.max).toBe(40);
      expect(numCol.histogram.length).toBeGreaterThan(0);
    }

    const formulaCol = stats.columns.find((c) => c.key === 'Double_Harvest');
    expect(formulaCol?.kind).toBe('numeric');
    if (formulaCol?.kind === 'numeric') {
      expect(formulaCol.mean).toBe(50);
    }

    const catCol = stats.columns.find((c) => c.key === 'Region');
    expect(catCol?.kind).toBe('categorical');
    if (catCol?.kind === 'categorical') {
      expect(catCol.uniqueCount).toBe(3);
      expect(catCol.mode).toBe('North');
      expect(catCol.categories[0]).toEqual({ label: 'North', count: 2, pct: 50 });
    }

    const dateCol = stats.columns.find((c) => c.key === 'Visit_Date');
    expect(dateCol?.kind).toBe('date');
    if (dateCol?.kind === 'date') {
      expect(dateCol.validCount).toBe(3);
      expect(dateCol.invalidDateCount).toBe(1);
      expect(dateCol.earliestDate).toBe('2026-01-01');
      expect(dateCol.latestDate).toBe('2026-01-21');
      expect(dateCol.spanDays).toBe(20);
    }

    const boolCol = stats.columns.find((c) => c.key === 'Verified');
    expect(boolCol?.kind).toBe('boolean');
    if (boolCol?.kind === 'boolean') {
      expect(boolCol.trueCount).toBe(2);
      expect(boolCol.falseCount).toBe(1);
      expect(boolCol.missingCount).toBe(1);
      expect(Math.round(boolCol.truePct)).toBe(67);
    }

    const textCol = stats.columns.find((c) => c.key === 'Notes');
    expect(textCol?.kind).toBe('text');
    if (textCol?.kind === 'text') {
      expect(textCol.validCount).toBe(3);
      expect(textCol.uniqueCount).toBe(2);
      expect(textCol.duplicateValueCount).toBe(1);
      expect(textCol.avgCharLength).toBeCloseTo((5 + 4 + 5) / 3, 2);
    }
  });

  it('flags indicator period-over-period shifts exceeding +/- 50% and ignores normal shifts', () => {
    const ind: Indicator = {
      id: 'ind1',
      projectId: 'p1',
      name: 'Clean Water Points Constructed',
      description: '',
      unitOfMeasure: 'count',
      dataType: IndicatorDataType.Numeric,
      targetValue: 100
    };
    const p1: ReportingPeriod = { id: 'per1', projectId: 'p1', name: 'Q1', sortOrder: 0 };
    const p2: ReportingPeriod = { id: 'per2', projectId: 'p1', name: 'Q2', sortOrder: 1 };
    const existing: IndicatorEntry[] = [
      { id: 'e1', indicatorId: 'ind1', reportingPeriodId: 'per1', actualValue: 40, status: 'on_track', qualitativeNote: '' }
    ];

    // +30% shift -> not flagged
    expect(checkIndicatorEntryPeriodDeviation(ind, p2, 52, [p1, p2], existing)).toBeNull();

    // +75% shift -> flagged
    const highAlert = checkIndicatorEntryPeriodDeviation(ind, p2, 70, [p1, p2], existing);
    expect(highAlert).not.toBeNull();
    expect(highAlert?.percentChange).toBe(75);

    // -60% shift -> flagged
    const dropAlert = checkIndicatorEntryPeriodDeviation(ind, p2, 16, [p1, p2], existing);
    expect(dropAlert).not.toBeNull();
    expect(dropAlert?.percentChange).toBe(-60);
  });

  it('reconciles dataset anomalies in apiClient while preserving verified_ignored alerts', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const insertedPayloads: any[] = [];
    const updatedStatuses: any[] = [];

    vi.spyOn(supabase.functions, 'invoke').mockResolvedValueOnce({
      data: null,
      error: { message: 'Edge function not deployed in unit test' }
    } as any);

    const existingDbRows = [
      {
        id: 'anom-ignored',
        dataset_id: 'ds-test',
        row_id: 'r2',
        column_key: 'Qty',
        anomaly_type: 'type_mismatch',
        severity: 'critical',
        message: 'Old mismatch',
        status: 'verified_ignored'
      },
      {
        id: 'anom-fixed',
        dataset_id: 'ds-test',
        row_id: 'r1',
        column_key: 'Qty',
        anomaly_type: 'type_mismatch',
        severity: 'critical',
        message: 'Fixed mismatch',
        status: 'open'
      }
    ];

    let selectCallCount = 0;
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table !== 'dataset_anomalies') throw new Error(`Unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => {
            selectCallCount++;
            if (selectCallCount === 1) {
              return Promise.resolve({ data: existingDbRows, error: null });
            }
            return {
              order: () => ({
                eq: () =>
                  Promise.resolve({
                    data: insertedPayloads.map((p, idx) => ({ ...p, id: `new-${idx}` })),
                    error: null
                  })
              })
            };
          }
        }),
        update: (payload: any) => ({
          in: (_col: string, ids: string[]) => {
            updatedStatuses.push({ payload, ids });
            return Promise.resolve({ error: null });
          },
          eq: () => Promise.resolve({ error: null })
        }),
        insert: (batch: any[]) => {
          insertedPayloads.push(...batch);
          return Promise.resolve({ error: null });
        }
      } as any;
    });

    const schema: DatasetColumnSchema[] = [{ key: 'Qty', label: 'Qty', type: 'number' }];
    const rows: DatasetRow[] = [
      { id: 'r1', datasetId: 'ds-test', rowData: { Qty: '15' } }, // fixed!
      { id: 'r2', datasetId: 'ds-test', rowData: { Qty: 'bad' } }, // verified_ignored -> must not re-insert
      { id: 'r3', datasetId: 'ds-test', rowData: { Qty: 'oops' } } // brand new open mismatch
    ];

    const res = await mealApiClient.runDatasetHealthCheck('ds-test', rows, schema);
    fromSpy.mockRestore();

    expect(res.success).toBe(true);
    // r1's old anomaly resolved
    expect(updatedStatuses.some((u) => u.ids.includes('anom-fixed') && u.payload.status === 'resolved')).toBe(true);
    // r2's verified_ignored not re-inserted, only r3 inserted
    expect(insertedPayloads.some((p) => p.row_id === 'r2')).toBe(false);
    expect(insertedPayloads.some((p) => p.row_id === 'r3' && p.anomaly_type === 'type_mismatch')).toBe(true);
  });

  it('ships complete SQL migration and Deno analyze-dataset Edge Function using simple-statistics', () => {
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'supabase_migrations_v4_anomalies.sql'), 'utf-8');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.dataset_anomalies');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('check_indicator_entry_period_anomaly');

    const edgeFn = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/analyze-dataset/index.ts'),
      'utf-8'
    );
    expect(edgeFn).toContain('simple-statistics');
    expect(edgeFn).toContain('authenticateEdgeRequest');
    expect(edgeFn).toContain('verified_ignored');
    expect(edgeFn).toContain('outlier_extreme');
    expect(edgeFn).toContain('missing_spike');
    expect(edgeFn).toContain('duplicate_row');
  });

  it('builds plain-English anomaly guidance and one-click recommended fixes for all anomaly types', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'Group', label: 'Group', type: 'categorical' },
      { key: 'Yield_Kg', label: 'Yield_Kg', type: 'number' },
      { key: 'Notes', label: 'Notes', type: 'text' }
    ];
    const rows: DatasetRow[] = [
      { id: 'r1', datasetId: 'ds1', rowData: { Group: 'North', Yield_Kg: '10', Notes: '' } },
      { id: 'r2', datasetId: 'ds1', rowData: { Group: 'North', Yield_Kg: '12', Notes: '' } },
      { id: 'r3', datasetId: 'ds1', rowData: { Group: 'South', Yield_Kg: '14', Notes: '' } },
      { id: 'r4', datasetId: 'ds1', rowData: { Group: 'East', Yield_Kg: '100', Notes: 'spike' } },
      { id: 'r5', datasetId: 'ds1', rowData: { Group: 'West', Yield_Kg: 'bad', Notes: '' } },
      { id: 'r6', datasetId: 'ds1', rowData: { Group: 'North', Yield_Kg: '10', Notes: '' } }
    ];

    const extremeGuide = buildAnomalyGuidance(
      { rowId: 'r4', columnKey: 'Yield_Kg', anomalyType: 'outlier_extreme', severity: 'critical', message: '' },
      rows,
      schema
    );
    expect(extremeGuide.categoryLabel).toContain('Extreme Statistical Outlier');
    expect(extremeGuide.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(extremeGuide.suggestedFix?.kind).toBe('replace_value');
    expect(extremeGuide.suggestedFix?.value).toBe('12');

    const mismatchGuide = buildAnomalyGuidance(
      { rowId: 'r5', columnKey: 'Yield_Kg', anomalyType: 'type_mismatch', severity: 'critical', message: '' },
      rows,
      schema
    );
    expect(mismatchGuide.categoryLabel).toContain('Invalid Data Type');
    expect(mismatchGuide.suggestedFix?.kind).toBe('clear_blank');

    const dupGuide = buildAnomalyGuidance(
      { rowId: 'r6', columnKey: '', anomalyType: 'duplicate_row', severity: 'warning', message: 'Dup' },
      rows,
      schema
    );
    expect(dupGuide.categoryLabel).toContain('Duplicate');
    expect(dupGuide.suggestedFix?.kind).toBe('delete_row');

    const missingSpikeGuide = buildAnomalyGuidance(
      { rowId: null, columnKey: 'Yield_Kg', anomalyType: 'missing_spike', severity: 'info', message: '' },
      rows,
      schema
    );
    expect(missingSpikeGuide.categoryLabel).toContain('Missing Data Spike');
    expect(missingSpikeGuide.suggestedFix?.kind).toBe('fill_column_blanks');
  });

  it('detects missing cells in populated rows while ignoring completely empty rows', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'District', label: 'District', type: 'categorical' },
      { key: 'Attendance', label: 'Attendance', type: 'number' },
      { key: 'Rate_Pct', label: 'Rate_Pct', type: 'formula', formulaExpression: '{Attendance} * 2' }
    ];
    const rows: DatasetRow[] = [
      { id: 'r1', datasetId: 'ds1', rowData: { District: 'North', Attendance: '20' } },
      { id: 'r2', datasetId: 'ds1', rowData: { District: 'North', Attendance: '30' } },
      { id: 'r3', datasetId: 'ds1', rowData: { District: 'South', Attendance: '' } },
      { id: 'r4', datasetId: 'ds1', rowData: { District: '', Attendance: '40' } },
      { id: 'r5', datasetId: 'ds1', rowData: { District: '', Attendance: '' } } // totally blank row -> ignored
    ];

    const findings = findMissingCellsInPopulatedRows('ds1', rows, schema);
    expect(findings).toHaveLength(2);

    const numFinding = findings.find((f) => f.rowId === 'r3' && f.columnKey === 'Attendance');
    expect(numFinding?.suggestedFix?.value).toBe('30'); // median of [20, 30, 40]

    const catFinding = findings.find((f) => f.rowId === 'r4' && f.columnKey === 'District');
    expect(catFinding?.suggestedFix?.value).toBe('North'); // mode of ['North', 'North', 'South']
  });

  it('computes least-squares regression slope and intercept for Pearson correlation scatter plots', () => {
    const corr = computePearsonCorrelation(
      [
        { x: 1, y: 5 },
        { x: 2, y: 7 },
        { x: 3, y: 9 },
        { x: 4, y: 11 }
      ],
      'Input_X',
      'Output_Y'
    );
    expect(corr).not.toBeNull();
    expect(corr?.r).toBeCloseTo(1, 5);
    expect(corr?.slope).toBeCloseTo(2, 5);
    expect(corr?.intercept).toBeCloseTo(3, 5);
  });
});
