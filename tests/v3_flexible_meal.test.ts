import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeCohortPrePostMetrics,
  computePeriodDelta,
  inferDatasetSchema,
  parseNumericValue,
  sanitizeSpreadsheetCell
} from '../utils/datasetAnalytics';
import {
  computeDescriptiveStats,
  computeIndependentTTest,
  computeOneWayAnova,
  computePairedTTest
} from '../utils/statisticsEngine';
import { DatasetRow } from '../types';

describe('V3 Flexible M&E Analytics & Statistics', () => {
  it('parses numbers cleanly and keeps missing/blank exits as null (never 0)', () => {
    expect(parseNumericValue('')).toBeNull();
    expect(parseNumericValue(null)).toBeNull();
    expect(parseNumericValue(undefined)).toBeNull();
    expect(parseNumericValue('NA')).toBeNull();
    expect(parseNumericValue('N/A')).toBeNull();
    expect(parseNumericValue('-')).toBeNull();
    expect(parseNumericValue('0')).toBe(0);
    expect(parseNumericValue('1,250.5')).toBe(1250.5);
  });

  it('infers schema column types accurately from imported rows', () => {
    const schema = inferDatasetSchema([
      { Participant_ID: 'P001', Gender: 'Female', Intake_GAD7: '16', Exit_GAD7: '8', Date: '2026-01-15' },
      { Participant_ID: 'P002', Gender: 'Male', Intake_GAD7: '14', Exit_GAD7: '', Date: '2026-01-16' },
      { Participant_ID: 'P003', Gender: 'Female', Intake_GAD7: '18', Exit_GAD7: '7', Date: '2026-01-17' }
    ]);
    const byKey = Object.fromEntries(schema.map((s) => [s.key, s.type]));
    expect(byKey.Intake_GAD7).toBe('number');
    expect(byKey.Exit_GAD7).toBe('number');
    expect(byKey.Date).toBe('date');
    expect(byKey.Gender).toBe('categorical');
  });

  it('computes Completers vs True Cohort success rates, dropout rate, and disaggregation equity alert', () => {
    const rows: DatasetRow[] = [
      // School A: 2 enrolled, 2 completed, both <= 10 (100% completer & 100% true cohort)
      { id: '1', datasetId: 'ds1', rowData: { ID: '1', School: 'North', Intake: 15, Exit: 7 } },
      { id: '2', datasetId: 'ds1', rowData: { ID: '2', School: 'North', Intake: 14, Exit: 9 } },
      // School B: 4 enrolled, 2 dropped out (null exit), 1 of 2 completers succeeded -> 50% completers vs 25% true cohort!
      { id: '3', datasetId: 'ds1', rowData: { ID: '3', School: 'South', Intake: 16, Exit: 8 } },
      { id: '4', datasetId: 'ds1', rowData: { ID: '4', School: 'South', Intake: 15, Exit: 13 } },
      { id: '5', datasetId: 'ds1', rowData: { ID: '5', School: 'South', Intake: 17, Exit: '' } },
      { id: '6', datasetId: 'ds1', rowData: { ID: '6', School: 'South', Intake: 16, Exit: null } }
    ];

    const summary = computeCohortPrePostMetrics(
      rows,
      {
        participantIdCol: 'ID',
        intakeCol: 'Intake',
        exitCol: 'Exit',
        successRule: 'lte_threshold',
        successThreshold: 10,
        disaggregationCols: ['School']
      },
      'School'
    );

    expect(summary.totalEnrolled).toBe(6);
    expect(summary.completersCount).toBe(4);
    expect(summary.dropoutCount).toBe(2);
    expect(summary.dropoutRatePct).toBeCloseTo(33.333, 2);
    expect(summary.completersSuccessCount).toBe(3);
    expect(summary.completersSuccessRatePct).toBeCloseTo(75.0, 2);
    expect(summary.trueCohortSuccessRatePct).toBeCloseTo(50.0, 2);
    expect(summary.disaggregated.length).toBe(2);
    expect(summary.equityAlert).toContain('South');
  });

  it('computes period deltas safely including null/zero denominators', () => {
    expect(computePeriodDelta(50, 75)).toEqual({ absoluteDelta: 25, percentDelta: 50 });
    expect(computePeriodDelta(0, 20)).toEqual({ absoluteDelta: 20, percentDelta: null });
    expect(computePeriodDelta(null, 20)).toEqual({ absoluteDelta: null, percentDelta: null });
  });

  it('neutralizes spreadsheet formula injection prefixes', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeSpreadsheetCell('+1234')).toBe("'+1234");
    expect(sanitizeSpreadsheetCell('Normal text')).toBe('Normal text');
    expect(sanitizeSpreadsheetCell(42)).toBe(42);
  });

  it('computes accurate descriptive stats, paired t-test, Welch t-test, and One-Way ANOVA', () => {
    const desc = computeDescriptiveStats([10, 12, 14, 16, 18, null], 6);
    expect(desc.n).toBe(5);
    expect(desc.missingCount).toBe(1);
    expect(desc.mean).toBe(14);
    expect(desc.median).toBe(14);
    expect(desc.min).toBe(10);
    expect(desc.max).toBe(18);

    const paired = computePairedTTest([
      { before: 18, after: 9 },
      { before: 16, after: 8 },
      { before: 15, after: 7 },
      { before: 19, after: 10 },
      { before: 17, after: 9 }
    ]);
    expect(paired).not.toBeNull();
    expect(paired!.nPairs).toBe(5);
    expect(paired!.meanDifference).toBeCloseTo(-8.4, 2);
    expect(paired!.significantAt05).toBe(true);
    expect(paired!.pValue).toBeLessThan(0.01);

    const indTest = computeIndependentTTest([20, 21, 19, 22], [10, 11, 9, 12], 'Urban', 'Rural');
    expect(indTest).not.toBeNull();
    expect(indTest!.significantAt05).toBe(true);
    expect(indTest!.pValue).toBeLessThan(0.01);

    const anova = computeOneWayAnova([
      { label: 'School A', values: [22, 24, 23, 25] },
      { label: 'School B', values: [15, 14, 16, 15] },
      { label: 'School C', values: [8, 9, 7, 10] }
    ]);
    expect(anova).not.toBeNull();
    expect(anova!.dfBetween).toBe(2);
    expect(anova!.dfWithin).toBe(9);
    expect(anova!.significantAt05).toBe(true);
    expect(anova!.fStatistic).toBeGreaterThan(50);
    expect(anova!.pValue).toBeLessThan(0.001);
  });

  it('handles statisticsEngine edge cases accurately (unequal ANOVA groups, zero variance, n<2)', () => {
    // n < 2 returns null for t-tests & ANOVA
    expect(computePairedTTest([{ before: 10, after: 12 }])).toBeNull();
    expect(computeIndependentTTest([10], [12, 14])).toBeNull();
    expect(computeOneWayAnova([{ label: 'OnlyOne', values: [10, 12] }])).toBeNull();

    // Single valid observation in descriptive stats gives stdDev=0, variance=0
    const singleDesc = computeDescriptiveStats([42, null, undefined], 3);
    expect(singleDesc.n).toBe(1);
    expect(singleDesc.missingCount).toBe(2);
    expect(singleDesc.stdDev).toBe(0);
    expect(singleDesc.variance).toBe(0);

    // Zero-variance paired shift: uniform +5 across pairs
    const uniformShift = computePairedTTest([
      { before: 10, after: 15 },
      { before: 12, after: 17 },
      { before: 14, after: 19 }
    ]);
    expect(uniformShift).not.toBeNull();
    expect(uniformShift!.pValue).toBe(0);
    expect(uniformShift!.significantAt05).toBe(true);

    // Identical pairs: zero difference -> p=1
    const zeroDiff = computePairedTTest([
      { before: 10, after: 10 },
      { before: 12, after: 12 }
    ]);
    expect(zeroDiff).not.toBeNull();
    expect(zeroDiff!.tStatistic).toBe(0);
    expect(zeroDiff!.pValue).toBe(1);
    expect(zeroDiff!.significantAt05).toBe(false);

    // Unequal-group One-Way ANOVA verified against exact jStat F-test reference
    const unequalAnova = computeOneWayAnova([
      { label: 'G1', values: [10, 12, 11, 13, 9] },
      { label: 'G2', values: [15, 17, 16] },
      { label: 'G3', values: [22, 20, 21, 23] }
    ]);
    expect(unequalAnova).not.toBeNull();
    expect(unequalAnova!.dfBetween).toBe(2);
    expect(unequalAnova!.dfWithin).toBe(9);
    expect(unequalAnova!.fStatistic).toBeCloseTo(64.9191, 3);
    expect(unequalAnova!.pValue).toBeCloseTo(0.000004496, 7);

    // Zero within-group variance with distinct group means -> p=0
    const zeroWithinDiff = computeOneWayAnova([
      { label: 'A', values: [5, 5, 5] },
      { label: 'B', values: [10, 10, 10] }
    ]);
    expect(zeroWithinDiff).not.toBeNull();
    expect(zeroWithinDiff!.fStatistic).toBe(Infinity);
    expect(zeroWithinDiff!.pValue).toBe(0);

    // Zero within-group variance with identical means -> p=1
    const zeroWithinSame = computeOneWayAnova([
      { label: 'A', values: [5, 5, 5] },
      { label: 'B', values: [5, 5, 5] }
    ]);
    expect(zeroWithinSame).not.toBeNull();
    expect(zeroWithinSame!.fStatistic).toBe(0);
    expect(zeroWithinSame!.pValue).toBe(1);
  });

  it('evaluates improved vs improved_decrease pre/post rules and custom period RAG thresholds', async () => {
    const { evaluatePrePostSuccess, derivePeriodEntryStatus } = await import('../utils/datasetAnalytics');
    const { IndicatorDataType } = await import('../types');

    expect(evaluatePrePostSuccess(18, 12, { successRule: 'improved' })).toBe(false);
    expect(evaluatePrePostSuccess(12, 18, { successRule: 'improved' })).toBe(true);
    expect(evaluatePrePostSuccess(18, 12, { successRule: 'improved_decrease' })).toBe(true);
    expect(evaluatePrePostSuccess(12, 18, { successRule: 'improved_decrease' })).toBe(false);
    expect(evaluatePrePostSuccess(20, 12, { successRule: 'dropped_by_pct', successThreshold: 30 })).toBe(true);
    expect(evaluatePrePostSuccess(20, null, { successRule: 'improved_decrease' })).toBe(false);

    const customInd = {
      id: 'ind_custom',
      projectId: 'proj_1',
      name: 'Training Completion',
      description: '',
      unitOfMeasure: '%',
      dataType: IndicatorDataType.Percentage,
      targetValue: 100,
      directionality: 'higher_is_better' as const,
      statusThresholds: { offTrackLessThan: 60, atRiskLessThan: 85 }
    };
    expect(derivePeriodEntryStatus(customInd, 100)).toBe('achieved');
    expect(derivePeriodEntryStatus(customInd, 86)).toBe('on_track');
    expect(derivePeriodEntryStatus(customInd, 80)).toBe('at_risk'); // >= 70 default would wrongly pass, 80 < 85 custom is at_risk

    const lowerInd = {
      ...customInd,
      directionality: 'lower_is_better' as const,
      direction: 'decrease' as const,
      targetValue: 10,
      statusThresholds: { offTrackLessThan: 50, atRiskLessThan: 80 }
    };
    expect(derivePeriodEntryStatus(lowerInd, 9)).toBe('achieved');
    expect(derivePeriodEntryStatus(lowerInd, 11)).toBe('on_track'); // 90% attainment >= 80
    expect(derivePeriodEntryStatus(lowerInd, 15)).toBe('at_risk');  // 50% attainment < 80
  });

  it('parses quoted CSV fields with embedded commas without corrupting columns', async () => {
    const Papa = (await import('papaparse')).default;
    const sample = 'Date,Value,Notes\n2026-01-10,45,"District A, North Ward"\n2026-02-10,55,"District B, South Ward"';
    const parsed = Papa.parse<Record<string, string>>(sample, { header: true, skipEmptyLines: true });
    expect(parsed.data).toHaveLength(2);
    expect(parsed.data[0].Notes).toBe('District A, North Ward');
    expect(parsed.data[1].Value).toBe('55');
  });

  it('validates V3 SQL migration uses conflict-free RLS helpers and TEXT FKs for projects/indicators', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase_migrations_v3_flexible_meal.sql');
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS toc_graph JSONB');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.logframe_items');
    expect(sql).toContain('project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE');
    expect(sql).toContain('indicator_id TEXT NOT NULL REFERENCES public.indicators(id) ON DELETE CASCADE');
    expect(sql).toContain('public.v3_can_access_project');
    expect(sql).toContain('ALTER TABLE public.logframe_items ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.reporting_periods ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.indicator_entries ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.dataset_rows ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.indicator_dataset_mappings ENABLE ROW LEVEL SECURITY');
  });
});
