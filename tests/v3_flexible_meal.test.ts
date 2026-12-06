import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDynamicPivot,
  computeGenericIndicatorValue,
  computePeriodDelta,
  computeSheetColumnSummaries,
  derivePeriodEntryStatus,
  inferDatasetSchema,
  parseClipboardGridText,
  parseNumericValue,
  sanitizeSpreadsheetCell
} from '../utils/datasetAnalytics';
import { evaluateFormulaExpression, resolveRowWithFormulas } from '../utils/formulaEngine';
import {
  computeDescriptiveStats,
  computeIndependentTTest,
  computeOneWayAnova,
  computePairedTTest,
  computePearsonCorrelation
} from '../utils/statisticsEngine';
import { DatasetColumnSchema, DatasetRow, IndicatorDataType } from '../types';

describe('Universal Generic M&E Data Sheets, Formula Engine & Statistics', () => {
  it('parses numbers cleanly and keeps blank/error cells as null', () => {
    expect(parseNumericValue('')).toBeNull();
    expect(parseNumericValue(null)).toBeNull();
    expect(parseNumericValue(undefined)).toBeNull();
    expect(parseNumericValue('NA')).toBeNull();
    expect(parseNumericValue('N/A')).toBeNull();
    expect(parseNumericValue('-')).toBeNull();
    expect(parseNumericValue('#DIV/0!')).toBeNull();
    expect(parseNumericValue('0')).toBe(0);
    expect(parseNumericValue('1,250.5')).toBe(1250.5);
  });

  it('infers column types generically across sectors (agriculture, WASH, finance, etc.)', () => {
    const schema = inferDatasetSchema([
      { Record_ID: 'R001', District: 'North', Yield_Kg: '450', Target_Kg: '400', Date: '2026-01-15' },
      { Record_ID: 'R002', District: 'South', Yield_Kg: '320', Target_Kg: '400', Date: '2026-01-16' },
      { Record_ID: 'R003', District: 'North', Yield_Kg: '', Target_Kg: '400', Date: '2026-01-17' }
    ]);
    const byKey = Object.fromEntries(schema.map((s) => [s.key, s.type]));
    expect(byKey.Yield_Kg).toBe('number');
    expect(byKey.Target_Kg).toBe('number');
    expect(byKey.Date).toBe('date');
    expect(byKey.District).toBe('categorical');
  });

  it('evaluates spreadsheet formula columns safely including arithmetic, IF, SUM, AVG, ROUND, division by zero, and circular refs', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'Site', label: 'Site', type: 'categorical' },
      { key: 'Actual', label: 'Actual', type: 'number' },
      { key: 'Target', label: 'Target', type: 'number' },
      {
        key: 'Attainment_Pct',
        label: 'Attainment_Pct',
        type: 'formula',
        formulaExpression: 'ROUND(({Actual} / {Target}) * 100, 1)'
      },
      {
        key: 'Status_Flag',
        label: 'Status_Flag',
        type: 'formula',
        formulaExpression: 'IF({Attainment_Pct} >= 100, "Met", "Below")'
      }
    ];

    const row1 = resolveRowWithFormulas({ Site: 'Station A', Actual: '85', Target: '100' }, schema);
    expect(row1.Attainment_Pct).toBe(85);
    expect(row1.Status_Flag).toBe('Below');

    const row2 = resolveRowWithFormulas({ Site: 'Station B', Actual: '120', Target: '100' }, schema);
    expect(row2.Attainment_Pct).toBe(120);
    expect(row2.Status_Flag).toBe('Met');

    // Division by zero returns safe error token instead of throwing or NaN
    const divZero = evaluateFormulaExpression('{Actual} / {Target}', (k) => (k === 'Actual' ? 50 : 0));
    expect(divZero.error).toBe('#DIV/0!');

    // Circular formula protection
    const circSchema: DatasetColumnSchema[] = [
      { key: 'A', label: 'A', type: 'formula', formulaExpression: '{B} + 1' },
      { key: 'B', label: 'B', type: 'formula', formulaExpression: '{A} + 1' }
    ];
    const circResolved = resolveRowWithFormulas({}, circSchema);
    expect(circResolved.A).toBe('#CIRC!');
  });

  it('computes Excel-like column footer summaries (valid, blank, sum, average, min, max) including formula columns', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'District', label: 'District', type: 'categorical' },
      { key: 'Liters', label: 'Liters', type: 'number' },
      { key: 'Cost', label: 'Cost', type: 'number' },
      { key: 'Unit_Cost', label: 'Unit_Cost', type: 'formula', formulaExpression: 'ROUND({Cost} / {Liters}, 2)' }
    ];
    const rows: DatasetRow[] = [
      { id: '1', datasetId: 'ds1', rowData: { District: 'East', Liters: '100', Cost: '250' } },
      { id: '2', datasetId: 'ds1', rowData: { District: 'East', Liters: '200', Cost: '400' } },
      { id: '3', datasetId: 'ds1', rowData: { District: 'West', Liters: '', Cost: '150' } }
    ];

    const summaries = computeSheetColumnSummaries(rows, schema);
    const litersSum = summaries.find((s) => s.key === 'Liters')!;
    expect(litersSum.validCount).toBe(2);
    expect(litersSum.blankCount).toBe(1);
    expect(litersSum.sum).toBe(300);
    expect(litersSum.average).toBe(150);
    expect(litersSum.min).toBe(100);
    expect(litersSum.max).toBe(200);

    const unitSum = summaries.find((s) => s.key === 'Unit_Cost')!;
    expect(unitSum.validCount).toBe(2);
    expect(unitSum.sum).toBeCloseTo(4.5, 2); // 2.5 + 2.0
    expect(unitSum.average).toBeCloseTo(2.25, 2);
  });

  it('computes generic indicator aggregations (count, sum, average, median, % meeting condition) and blank handling', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'Period', label: 'Period', type: 'categorical' },
      { key: 'Ward', label: 'Ward', type: 'categorical' },
      { key: 'Score', label: 'Score', type: 'number' }
    ];
    const rows: DatasetRow[] = [
      { id: '1', datasetId: 'ds1', rowData: { Period: 'Q1', Ward: 'A', Score: '80' } },
      { id: '2', datasetId: 'ds1', rowData: { Period: 'Q1', Ward: 'A', Score: '60' } },
      { id: '3', datasetId: 'ds1', rowData: { Period: 'Q1', Ward: 'B', Score: '' } },
      { id: '4', datasetId: 'ds1', rowData: { Period: 'Q1', Ward: 'B', Score: '40' } },
      { id: '5', datasetId: 'ds1', rowData: { Period: 'Q2', Ward: 'A', Score: '90' } }
    ];

    const q1Sum = computeGenericIndicatorValue(
      rows,
      schema,
      { aggregationType: 'sum', targetColumn: 'Score', periodColumn: 'Period', disaggregationCols: [] },
      { periodName: 'Q1' }
    );
    expect(q1Sum.value).toBe(180);
    expect(q1Sum.nonBlankCount).toBe(3);
    expect(q1Sum.blankCount).toBe(1);

    const q1AvgExclude = computeGenericIndicatorValue(
      rows,
      schema,
      {
        aggregationType: 'average',
        targetColumn: 'Score',
        periodColumn: 'Period',
        blankHandling: 'exclude',
        disaggregationCols: []
      },
      { periodName: 'Q1' }
    );
    expect(q1AvgExclude.value).toBeCloseTo(60, 2);

    const q1AvgIncludeBlanks = computeGenericIndicatorValue(
      rows,
      schema,
      {
        aggregationType: 'average',
        targetColumn: 'Score',
        periodColumn: 'Period',
        blankHandling: 'include_in_denominator',
        disaggregationCols: []
      },
      { periodName: 'Q1' }
    );
    expect(q1AvgIncludeBlanks.value).toBeCloseTo(45, 2); // 180 / 4 rows

    const pctExclude = computeGenericIndicatorValue(
      rows,
      schema,
      {
        aggregationType: 'pct_meeting_condition',
        targetColumn: 'Score',
        periodColumn: 'Period',
        conditionOperator: '>=',
        conditionValue: 60,
        blankHandling: 'exclude',
        disaggregationCols: []
      },
      { periodName: 'Q1' }
    );
    expect(pctExclude.value).toBeCloseTo(66.6667, 2); // 2 of 3 non-blank

    const pctIncludeBlanks = computeGenericIndicatorValue(
      rows,
      schema,
      {
        aggregationType: 'pct_meeting_condition',
        targetColumn: 'Score',
        periodColumn: 'Period',
        conditionOperator: '>=',
        conditionValue: 60,
        blankHandling: 'include_in_denominator',
        disaggregationCols: []
      },
      { periodName: 'Q1' }
    );
    expect(pctIncludeBlanks.value).toBeCloseTo(50, 2); // 2 of 4 total rows
  });

  it('computes dynamic pivot breakdowns across any category column', () => {
    const schema: DatasetColumnSchema[] = [
      { key: 'Sector', label: 'Sector', type: 'categorical' },
      { key: 'Output_Qty', label: 'Output_Qty', type: 'number' }
    ];
    const rows: DatasetRow[] = [
      { id: '1', datasetId: 'ds1', rowData: { Sector: 'Water', Output_Qty: '10' } },
      { id: '2', datasetId: 'ds1', rowData: { Sector: 'Water', Output_Qty: '20' } },
      { id: '3', datasetId: 'ds1', rowData: { Sector: 'Agriculture', Output_Qty: '40' } },
      { id: '4', datasetId: 'ds1', rowData: { Sector: 'Agriculture', Output_Qty: '' } }
    ];

    const pivot = computeDynamicPivot(rows, schema, 'Sector', 'Output_Qty', {
      operator: '>=',
      value: 20,
      blankHandling: 'exclude'
    });
    expect(pivot).toHaveLength(2);
    expect(pivot[0].groupValue).toBe('Agriculture');
    expect(pivot[0].rowCount).toBe(2);
    expect(pivot[0].validCount).toBe(1);
    expect(pivot[0].blankCount).toBe(1);
    expect(pivot[0].average).toBe(40);
    expect(pivot[0].conditionMatchedPct).toBe(100);

    expect(pivot[1].groupValue).toBe('Water');
    expect(pivot[1].sum).toBe(30);
    expect(pivot[1].average).toBe(15);
    expect(pivot[1].conditionMatchedPct).toBe(50);
  });

  it('parses clipboard TSV/CSV grid text from Excel/Google Sheets accurately', () => {
    const grid = parseClipboardGridText('Station A\t120\t95\r\nStation B\t140\t110\r\n');
    expect(grid).toEqual([
      ['Station A', '120', '95'],
      ['Station B', '140', '110']
    ]);
  });

  it('computes period deltas safely including null/zero denominators', () => {
    expect(computePeriodDelta(50, 75)).toEqual({ absoluteDelta: 25, percentDelta: 50 });
    expect(computePeriodDelta(0, 20)).toEqual({ absoluteDelta: 20, percentDelta: null });
    expect(computePeriodDelta(null, 20)).toEqual({ absoluteDelta: null, percentDelta: null });
  });

  it('neutralizes spreadsheet formula injection prefixes on export', () => {
    expect(sanitizeSpreadsheetCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeSpreadsheetCell('+1234')).toBe("'+1234");
    expect(sanitizeSpreadsheetCell('Normal text')).toBe('Normal text');
    expect(sanitizeSpreadsheetCell(42)).toBe(42);
  });

  it('computes descriptive stats, paired t-test, Pearson correlation, Welch t-test, and One-Way ANOVA', () => {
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

    const corr = computePearsonCorrelation(
      [
        { x: 1, y: 2 },
        { x: 2, y: 4.1 },
        { x: 3, y: 5.9 },
        { x: 4, y: 8.2 },
        { x: 5, y: 10 }
      ],
      'Rainfall',
      'Crop_Yield'
    );
    expect(corr).not.toBeNull();
    expect(corr!.r).toBeGreaterThan(0.99);
    expect(corr!.significantAt05).toBe(true);
    expect(corr!.pValue).toBeLessThan(0.001);

    const indTest = computeIndependentTTest([20, 21, 19, 22], [10, 11, 9, 12], 'Zone A', 'Zone B');
    expect(indTest).not.toBeNull();
    expect(indTest!.significantAt05).toBe(true);
    expect(indTest!.pValue).toBeLessThan(0.01);

    const anova = computeOneWayAnova([
      { label: 'Site A', values: [22, 24, 23, 25] },
      { label: 'Site B', values: [15, 14, 16, 15] },
      { label: 'Site C', values: [8, 9, 7, 10] }
    ]);
    expect(anova).not.toBeNull();
    expect(anova!.dfBetween).toBe(2);
    expect(anova!.dfWithin).toBe(9);
    expect(anova!.significantAt05).toBe(true);
    expect(anova!.fStatistic).toBeGreaterThan(50);
    expect(anova!.pValue).toBeLessThan(0.001);
  });

  it('derives period RAG status using persisted custom thresholds', () => {
    const customInd = {
      id: 'ind_custom',
      projectId: 'proj_1',
      name: 'Delivery Coverage',
      description: '',
      unitOfMeasure: '%',
      dataType: IndicatorDataType.Percentage,
      targetValue: 100,
      directionality: 'higher_is_better' as const,
      statusThresholds: { offTrackLessThan: 60, atRiskLessThan: 85 }
    };
    expect(derivePeriodEntryStatus(customInd, 100)).toBe('achieved');
    expect(derivePeriodEntryStatus(customInd, 86)).toBe('on_track');
    expect(derivePeriodEntryStatus(customInd, 80)).toBe('at_risk');
  });

  it('validates V3 SQL migration uses conflict-free RLS helpers and TEXT FKs for projects/indicators', () => {
    const sqlPath = path.resolve(process.cwd(), 'supabase_migrations_v3_flexible_meal.sql');
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    expect(sql).toContain('ADD COLUMN IF NOT EXISTS toc_graph JSONB');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.logframe_items');
    expect(sql).toContain('project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE');
    expect(sql).toContain('indicator_id TEXT NOT NULL REFERENCES public.indicators(id) ON DELETE CASCADE');
    expect(sql).toContain('public.v3_can_access_project');
    expect(sql).toContain('ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.dataset_rows ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('ALTER TABLE public.indicator_dataset_mappings ENABLE ROW LEVEL SECURITY');
  });
});
