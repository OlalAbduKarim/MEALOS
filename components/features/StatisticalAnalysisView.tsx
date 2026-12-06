import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dataset,
  DatasetBlankHandling,
  DatasetConditionOperator,
  DatasetRow,
  FeatureViewType,
  Indicator,
  IndicatorEntry,
  Project,
  ReportingPeriod
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import {
  checkIndicatorEntryPeriodDeviation,
  computeDynamicPivot,
  computePeriodDelta,
  exportRowsToSpreadsheet,
  parseNumericValue,
  resolveDatasetRowsWithFormulas
} from '../../utils/datasetAnalytics';
import {
  computeDescriptiveStats,
  computeIndependentTTest,
  computeOneWayAnova,
  computePairedTTest,
  computePearsonCorrelation
} from '../../utils/statisticsEngine';
import { ChartBarIcon, DownloadIcon, SparklesIcon, CheckIcon } from '../../constants';
import Button from '../ui/Button';
import SafeMarkdownRenderer from '../ui/SafeMarkdownRenderer';
import { aiClient, AiGenerationResult } from '../../services/aiClient';

interface StatisticalAnalysisViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onNavigateView?: (view: FeatureViewType | null) => void;
}

type AnalysisMethodId =
  | 'descriptive'
  | 'paired_t'
  | 'correlation'
  | 'independent_t'
  | 'anova'
  | 'pivot'
  | 'period_trend'
  | 'all';

interface AnalysisMethodOption {
  id: AnalysisMethodId;
  title: string;
  subtitle: string;
  datasetReady: boolean;
  periodsReady: boolean;
}

const METHOD_OPTIONS: AnalysisMethodOption[] = [
  {
    id: 'descriptive',
    title: 'Descriptive & Distribution',
    subtitle: 'Mean, median, SD, quartiles, histogram & spread',
    datasetReady: true,
    periodsReady: true
  },
  {
    id: 'paired_t',
    title: 'Paired Before / After Test',
    subtitle: 'Matched paired t-test between two columns or periods',
    datasetReady: true,
    periodsReady: true
  },
  {
    id: 'correlation',
    title: 'Correlation & Trend Line',
    subtitle: 'Pearson r, R², and scatter plot with regression line',
    datasetReady: true,
    periodsReady: true
  },
  {
    id: 'independent_t',
    title: 'Two-Group Comparison',
    subtitle: 'Welch t-test comparing two groups or two periods',
    datasetReady: true,
    periodsReady: true
  },
  {
    id: 'anova',
    title: 'Multi-Group ANOVA',
    subtitle: 'Compare means across 2+ groups simultaneously (F-test)',
    datasetReady: true,
    periodsReady: false
  },
  {
    id: 'pivot',
    title: 'Pivot & Disaggregation',
    subtitle: 'Slice metrics by group, threshold %, and export Excel',
    datasetReady: true,
    periodsReady: false
  },
  {
    id: 'period_trend',
    title: 'Period Trajectory & Shifts',
    subtitle: 'Track indicator progress over periods with ±50% alerts',
    datasetReady: false,
    periodsReady: true
  },
  {
    id: 'all',
    title: 'Complete Suite Overview',
    subtitle: 'Run all applicable analyses side by side',
    datasetReady: true,
    periodsReady: true
  }
];

function formatPValue(p: number): string {
  if (!Number.isFinite(p)) return '—';
  return p < 0.0001 ? '< 0.0001' : p.toFixed(4);
}

function formatNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString(undefined, { maximumFractionDigits: digits });
}

function describeEffectSizeMagnitude(d: number | null): string {
  if (d === null || !Number.isFinite(d)) return 'undetermined';
  const abs = Math.abs(d);
  if (abs >= 0.8) return 'large';
  if (abs >= 0.5) return 'medium';
  if (abs >= 0.2) return 'small';
  return 'very small';
}

const StatisticalAnalysisView: React.FC<StatisticalAnalysisViewProps> = ({
  activeProject,
  projectIndicators,
  onNavigateView
}) => {
  const [sourceMode, setSourceMode] = useState<'dataset' | 'periods'>('dataset');
  const [selectedMethod, setSelectedMethod] = useState<AnalysisMethodId>('descriptive');

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [rawRows, setRawRows] = useState<DatasetRow[]>([]);

  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [entries, setEntries] = useState<IndicatorEntry[]>([]);
  const [periodAId, setPeriodAId] = useState<string>('');
  const [periodBId, setPeriodBId] = useState<string>('');
  const [descPeriodId, setDescPeriodId] = useState<string>('');
  const [trendIndicatorId, setTrendIndicatorId] = useState<string>('');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Selected columns for dataset analyses (100% generic)
  const [descCol, setDescCol] = useState<string>('');
  const [colA, setColA] = useState<string>('');
  const [colB, setColB] = useState<string>('');
  const [groupByCol, setGroupByCol] = useState<string>('');
  const [groupMetricCol, setGroupMetricCol] = useState<string>('');
  const [groupAName, setGroupAName] = useState<string>('');
  const [groupBName, setGroupBName] = useState<string>('');

  // Optional pivot condition
  const [pivotUseCondition, setPivotUseCondition] = useState(false);
  const [pivotCondOp, setPivotCondOp] = useState<DatasetConditionOperator>('>=');
  const [pivotCondVal, setPivotCondVal] = useState<string>('');
  const [pivotBlankHandling, setPivotBlankHandling] = useState<DatasetBlankHandling>('exclude');

  // AI Explanation state for current statistical results
  const [aiExplanation, setAiExplanation] = useState<AiGenerationResult | null>(null);
  const [aiExplaining, setAiExplaining] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiCopied, setAiCopied] = useState(false);

  const loadSources = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    setErrorMsg(null);
    const indIds = projectIndicators.map((i) => i.id);
    const [dsRes, perRes, entRes] = await Promise.all([
      mealApiClient.getDatasets(activeProject.id),
      mealApiClient.getReportingPeriods(activeProject.id),
      mealApiClient.getIndicatorEntries(indIds)
    ]);

    if (dsRes.success) {
      const dsList = dsRes.data || [];
      setDatasets(dsList);
      setSelectedDatasetId((prev) =>
        prev && dsList.some((d) => d.id === prev) ? prev : dsList[0]?.id || ''
      );
      if (dsList.length === 0 && indIds.length > 0) {
        setSourceMode('periods');
      }
    } else if (dsRes.error) {
      setErrorMsg(dsRes.error);
    }

    if (perRes.success) {
      const perList = [...(perRes.data || [])].sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return (a.startDate || '').localeCompare(b.startDate || '');
      });
      setPeriods(perList);
      if (perList.length >= 2) {
        const firstId = perList[0].id;
        const lastId = perList[perList.length - 1].id;
        setPeriodAId((prev) => (prev && perList.some((p) => p.id === prev) ? prev : firstId));
        setPeriodBId((prev) => (prev && perList.some((p) => p.id === prev) ? prev : lastId));
        setDescPeriodId((prev) =>
          prev && (prev === 'all' || perList.some((p) => p.id === prev)) ? prev : lastId
        );
      } else if (perList.length === 1) {
        const onlyId = perList[0].id;
        setPeriodAId(onlyId);
        setPeriodBId(onlyId);
        setDescPeriodId((prev) => (prev === 'all' || prev === onlyId ? prev : onlyId));
      } else {
        setPeriodAId('');
        setPeriodBId('');
        setDescPeriodId('');
      }
    }

    if (entRes.success) {
      setEntries(entRes.data || []);
    }

    if (projectIndicators.length > 0) {
      setTrendIndicatorId((prev) =>
        prev && projectIndicators.some((i) => i.id === prev) ? prev : projectIndicators[0].id
      );
    } else {
      setTrendIndicatorId('');
    }

    setLoading(false);
  }, [activeProject, projectIndicators]);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || null,
    [datasets, selectedDatasetId]
  );

  useEffect(() => {
    if (!selectedDatasetId) {
      setRawRows([]);
      return;
    }
    let mounted = true;
    mealApiClient.getDatasetRows(selectedDatasetId).then((res) => {
      if (!mounted) return;
      if (res.success) setRawRows(res.data || []);
    });
    return () => {
      mounted = false;
    };
  }, [selectedDatasetId]);

  const rows = useMemo(() => {
    if (!selectedDataset) return rawRows;
    return resolveDatasetRowsWithFormulas(rawRows, selectedDataset.columnsSchema);
  }, [rawRows, selectedDataset]);

  const numericColumns = useMemo(() => {
    if (!selectedDataset) return [];
    return selectedDataset.columnsSchema.filter((col) => {
      if (col.type === 'number') return true;
      const sample = rows
        .slice(0, 50)
        .map((r) => parseNumericValue(r.rowData?.[col.key]))
        .filter((v) => v !== null);
      if (col.type === 'formula') {
        const nonBlankCount = rows
          .slice(0, 50)
          .filter((r) => String(r.rowData?.[col.key] ?? '').trim() !== '').length;
        return nonBlankCount === 0 || sample.length > 0;
      }
      return sample.length >= 2;
    });
  }, [selectedDataset, rows]);

  const groupingColumns = useMemo(() => {
    if (!selectedDataset) return [];
    return selectedDataset.columnsSchema.filter((col) => col.type !== 'number');
  }, [selectedDataset]);

  useEffect(() => {
    if (numericColumns.length > 0) {
      setDescCol((prev) => (numericColumns.some((c) => c.key === prev) ? prev : numericColumns[0].key));
      setGroupMetricCol((prev) =>
        numericColumns.some((c) => c.key === prev)
          ? prev
          : numericColumns[numericColumns.length - 1].key
      );
      setColA((prev) => (numericColumns.some((c) => c.key === prev) ? prev : numericColumns[0].key));
      setColB((prev) =>
        numericColumns.some((c) => c.key === prev)
          ? prev
          : numericColumns[Math.min(1, numericColumns.length - 1)].key
      );
    } else {
      setDescCol('');
      setGroupMetricCol('');
      setColA('');
      setColB('');
    }
    if (groupingColumns.length > 0) {
      setGroupByCol((prev) =>
        groupingColumns.some((c) => c.key === prev) ? prev : groupingColumns[0].key
      );
    } else {
      setGroupByCol('');
    }
  }, [numericColumns, groupingColumns]);

  const getColLabel = useCallback(
    (key: string) => selectedDataset?.columnsSchema.find((c) => c.key === key)?.label || key,
    [selectedDataset]
  );

  // Switch cleanly when sourceMode toggles to a method unsupported in the new source
  const handleChangeSourceMode = (nextMode: 'dataset' | 'periods') => {
    setSourceMode(nextMode);
    const meta = METHOD_OPTIONS.find((m) => m.id === selectedMethod);
    if (meta) {
      if (nextMode === 'dataset' && !meta.datasetReady) setSelectedMethod('descriptive');
      if (nextMode === 'periods' && !meta.periodsReady) setSelectedMethod('period_trend');
    }
  };

  // 1. Descriptive Stats + Raw Numeric Series for Histogram
  const { descriptiveResult, descriptiveValues, descriptiveLabel } = useMemo(() => {
    if (sourceMode === 'periods') {
      if (periods.length === 0) {
        return { descriptiveResult: null, descriptiveValues: [] as number[], descriptiveLabel: '' };
      }
      const targetPeriodId = descPeriodId === 'all' ? '' : descPeriodId || periodBId || periodAId;
      const periodName =
        targetPeriodId === ''
          ? 'All Periods Combined'
          : periods.find((p) => p.id === targetPeriodId)?.name || 'Selected Period';
      const rawVals = entries
        .filter((e) => !targetPeriodId || e.reportingPeriodId === targetPeriodId)
        .map((e) => e.actualValue);
      const validVals = rawVals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      return {
        descriptiveResult: computeDescriptiveStats(
          rawVals,
          targetPeriodId ? projectIndicators.length : undefined
        ),
        descriptiveValues: validVals,
        descriptiveLabel: periodName
      };
    }
    if (!descCol || rows.length === 0) {
      return { descriptiveResult: null, descriptiveValues: [] as number[], descriptiveLabel: '' };
    }
    const rawVals = rows.map((r) => parseNumericValue(r.rowData?.[descCol]));
    const validVals = rawVals.filter((v): v is number => v !== null && Number.isFinite(v));
    return {
      descriptiveResult: computeDescriptiveStats(rawVals, rows.length),
      descriptiveValues: validVals,
      descriptiveLabel: getColLabel(descCol)
    };
  }, [
    sourceMode,
    periods,
    entries,
    descPeriodId,
    periodAId,
    periodBId,
    projectIndicators.length,
    descCol,
    rows,
    getColLabel
  ]);

  const descriptiveHistogram = useMemo(() => {
    if (descriptiveValues.length === 0 || !descriptiveResult || descriptiveResult.min === null || descriptiveResult.max === null) {
      return [];
    }
    const min = descriptiveResult.min;
    const max = descriptiveResult.max;
    const binCount = max === min ? 1 : Math.min(8, Math.max(4, Math.ceil(Math.sqrt(descriptiveValues.length))));
    const counts = new Array(binCount).fill(0);
    if (binCount === 1) {
      counts[0] = descriptiveValues.length;
    } else {
      const width = (max - min) / binCount;
      for (const v of descriptiveValues) {
        const idx = Math.min(binCount - 1, Math.max(0, Math.floor((v - min) / width)));
        counts[idx]++;
      }
    }
    const width = binCount === 1 ? 0 : (max - min) / binCount;
    return counts.map((count, i) => {
      const lo = min + i * width;
      const hi = lo + width;
      return {
        label: binCount === 1 ? formatNum(min) : `${lo.toFixed(1)}–${hi.toFixed(1)}`,
        shortLabel: binCount === 1 ? formatNum(min) : `${lo.toFixed(1)}`,
        count
      };
    });
  }, [descriptiveValues, descriptiveResult]);

  // 2. Two-Column / Two-Period Paired t-Test, Independent Welch t-Test & Pearson Correlation
  const { pairedTTest, twoPeriodIndependentTTest, pearsonCorr, scatterPairs, seriesALabel, seriesBLabel } =
    useMemo(() => {
      if (sourceMode === 'periods') {
        if (!periodAId || !periodBId || periodAId === periodBId) {
          return {
            pairedTTest: null,
            twoPeriodIndependentTTest: null,
            pearsonCorr: null,
            scatterPairs: [] as Array<{ x: number; y: number; name?: string }>,
            seriesALabel: '',
            seriesBLabel: ''
          };
        }
        const pairs: Array<{ before: number; after: number }> = [];
        const scatter: Array<{ x: number; y: number; name?: string }> = [];
        const valsA: number[] = [];
        const valsB: number[] = [];
        for (const ind of projectIndicators) {
          const a = entries.find(
            (e) => e.indicatorId === ind.id && e.reportingPeriodId === periodAId
          )?.actualValue;
          const b = entries.find(
            (e) => e.indicatorId === ind.id && e.reportingPeriodId === periodBId
          )?.actualValue;
          if (typeof a === 'number') valsA.push(a);
          if (typeof b === 'number') valsB.push(b);
          if (typeof a === 'number' && typeof b === 'number') {
            pairs.push({ before: a, after: b });
            scatter.push({ x: a, y: b, name: ind.name });
          }
        }
        const labelA = periods.find((p) => p.id === periodAId)?.name || 'Period A';
        const labelB = periods.find((p) => p.id === periodBId)?.name || 'Period B';
        return {
          pairedTTest: computePairedTTest(pairs, labelA, labelB),
          twoPeriodIndependentTTest: computeIndependentTTest(valsA, valsB, labelA, labelB),
          pearsonCorr: computePearsonCorrelation(
            pairs.map((p) => ({ x: p.before, y: p.after })),
            labelA,
            labelB
          ),
          scatterPairs: scatter,
          seriesALabel: labelA,
          seriesBLabel: labelB
        };
      }

      if (!colA || !colB || colA === colB || rows.length === 0) {
        return {
          pairedTTest: null,
          twoPeriodIndependentTTest: null,
          pearsonCorr: null,
          scatterPairs: [] as Array<{ x: number; y: number; name?: string }>,
          seriesALabel: '',
          seriesBLabel: ''
        };
      }
      const labelA = getColLabel(colA);
      const labelB = getColLabel(colB);
      const pairs: Array<{ before: number; after: number }> = [];
      const scatter: Array<{ x: number; y: number }> = [];
      for (const r of rows) {
        const a = parseNumericValue(r.rowData?.[colA]);
        const b = parseNumericValue(r.rowData?.[colB]);
        if (a !== null && b !== null) {
          pairs.push({ before: a, after: b });
          scatter.push({ x: a, y: b });
        }
      }
      return {
        pairedTTest: computePairedTTest(pairs, labelA, labelB),
        twoPeriodIndependentTTest: null,
        pearsonCorr: computePearsonCorrelation(
          pairs.map((p) => ({ x: p.before, y: p.after })),
          labelA,
          labelB
        ),
        scatterPairs: scatter,
        seriesALabel: labelA,
        seriesBLabel: labelB
      };
    }, [sourceMode, periodAId, periodBId, projectIndicators, entries, periods, colA, colB, rows, getColLabel]);

  // 3. Dynamic Pivot Breakdown
  const pivotBreakdown = useMemo(() => {
    if (sourceMode !== 'dataset' || !selectedDataset || !groupByCol) return [];
    return computeDynamicPivot(
      rows,
      selectedDataset.columnsSchema,
      groupByCol,
      groupMetricCol || undefined,
      pivotUseCondition && groupMetricCol
        ? { operator: pivotCondOp, value: pivotCondVal, blankHandling: pivotBlankHandling }
        : undefined
    );
  }, [
    sourceMode,
    selectedDataset,
    rows,
    groupByCol,
    groupMetricCol,
    pivotUseCondition,
    pivotCondOp,
    pivotCondVal,
    pivotBlankHandling
  ]);

  // 4. Grouped Numeric Values for Welch Independent t-Test & One-Way ANOVA
  const groupedNumericValues = useMemo(() => {
    if (sourceMode !== 'dataset' || !groupByCol || !groupMetricCol) return [];
    const map = new Map<string, number[]>();
    for (const r of rows) {
      const val = parseNumericValue(r.rowData?.[groupMetricCol]);
      if (val === null) continue;
      const rawGroup = r.rowData?.[groupByCol];
      const groupLabel =
        rawGroup === null || rawGroup === undefined || String(rawGroup).trim() === ''
          ? '(Blank)'
          : String(rawGroup).trim();
      const list = map.get(groupLabel) || [];
      list.push(val);
      map.set(groupLabel, list);
    }
    return Array.from(map.entries())
      .map(([label, values]) => ({ label, values }))
      .filter((g) => g.values.length >= 2)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [sourceMode, groupByCol, groupMetricCol, rows]);

  useEffect(() => {
    if (groupedNumericValues.length >= 2) {
      setGroupAName((prev) =>
        groupedNumericValues.some((g) => g.label === prev) ? prev : groupedNumericValues[0].label
      );
      setGroupBName((prev) =>
        groupedNumericValues.some((g) => g.label === prev && prev !== groupedNumericValues[0].label)
          ? prev
          : groupedNumericValues[1].label
      );
    } else {
      setGroupAName('');
      setGroupBName('');
    }
  }, [groupedNumericValues]);

  const independentTTest = useMemo(() => {
    if (sourceMode === 'periods') return twoPeriodIndependentTTest;
    if (!groupAName || !groupBName || groupAName === groupBName) return null;
    const gA = groupedNumericValues.find((g) => g.label === groupAName);
    const gB = groupedNumericValues.find((g) => g.label === groupBName);
    if (!gA || !gB) return null;
    return computeIndependentTTest(gA.values, gB.values, gA.label, gB.label);
  }, [sourceMode, twoPeriodIndependentTTest, groupAName, groupBName, groupedNumericValues]);

  const anovaResult = useMemo(() => {
    if (groupedNumericValues.length < 2) return null;
    return computeOneWayAnova(groupedNumericValues);
  }, [groupedNumericValues]);

  // 5. Multi-Period Trajectory & Shift Check
  const selectedTrendIndicator = useMemo(
    () => projectIndicators.find((i) => i.id === trendIndicatorId) || projectIndicators[0] || null,
    [projectIndicators, trendIndicatorId]
  );

  const periodTrajectoryRows = useMemo(() => {
    if (!selectedTrendIndicator || periods.length === 0) return [];
    let prevVal: number | null = null;
    return periods.map((p) => {
      const entry = entries.find(
        (e) => e.indicatorId === selectedTrendIndicator.id && e.reportingPeriodId === p.id
      );
      const val = entry?.actualValue ?? null;
      const delta = computePeriodDelta(prevVal, val);
      const shiftAlert =
        val !== null
          ? checkIndicatorEntryPeriodDeviation(
              selectedTrendIndicator,
              p,
              val,
              periods,
              entries
            )
          : null;
      if (val !== null) prevVal = val;
      return {
        periodId: p.id,
        periodName: p.name,
        actualValue: val,
        absoluteDelta: delta.absoluteDelta,
        percentDelta: delta.percentDelta,
        status: entry?.status || null,
        shiftAlert
      };
    });
  }, [selectedTrendIndicator, periods, entries]);

  const handleExportPivot = (format: 'xlsx' | 'csv') => {
    if (!selectedDataset || pivotBreakdown.length === 0) return;
    const out = pivotBreakdown.map((g) => ({
      [groupByCol]: g.groupValue,
      Rows: g.rowCount,
      Valid: g.validCount,
      Blank: g.blankCount,
      Sum: g.sum !== null ? Number(g.sum.toFixed(2)) : '',
      Average: g.average !== null ? Number(g.average.toFixed(2)) : '',
      Min: g.min !== null ? Number(g.min.toFixed(2)) : '',
      Max: g.max !== null ? Number(g.max.toFixed(2)) : '',
      ...(pivotUseCondition && groupMetricCol
        ? {
            Met_Condition_Count: g.conditionMatchedCount ?? '',
            Met_Condition_Pct:
              g.conditionMatchedPct !== null && g.conditionMatchedPct !== undefined
                ? Number(g.conditionMatchedPct.toFixed(1))
                : ''
          }
        : {})
    }));
    exportRowsToSpreadsheet(
      `${selectedDataset.name.replace(/[^a-z0-9]/gi, '_')}_breakdown`,
      out,
      format,
      'Breakdown'
    );
  };

  // Clear stale AI explanations whenever selected parameters change
  useEffect(() => {
    setAiExplanation(null);
    setAiError(null);
  }, [
    activeProject?.id,
    sourceMode,
    selectedMethod,
    selectedDatasetId,
    descCol,
    colA,
    colB,
    groupByCol,
    groupMetricCol,
    groupAName,
    groupBName,
    periodAId,
    periodBId,
    descPeriodId,
    trendIndicatorId
  ]);

  const handleExplainCurrentResults = async () => {
    if (!activeProject) return;
    const statsPayload: Record<string, unknown> = {};

    const includeMethod = (id: AnalysisMethodId) => selectedMethod === 'all' || selectedMethod === id;

    if (includeMethod('descriptive') && descriptiveResult && descriptiveResult.n > 0) {
      statsPayload.descriptiveStatistics = {
        variable: descriptiveLabel,
        ...descriptiveResult
      };
    }
    if (includeMethod('paired_t') && pairedTTest) {
      statsPayload.pairedTTest = {
        seriesA: seriesALabel,
        seriesB: seriesBLabel,
        ...pairedTTest
      };
    }
    if (includeMethod('correlation') && pearsonCorr) {
      statsPayload.pearsonCorrelation = {
        seriesX: seriesALabel,
        seriesY: seriesBLabel,
        ...pearsonCorr
      };
    }
    if (includeMethod('independent_t') && independentTTest) {
      statsPayload.independentTTest = independentTTest;
    }
    if (includeMethod('anova') && sourceMode === 'dataset' && anovaResult) {
      statsPayload.oneWayAnova = {
        groupBy: getColLabel(groupByCol),
        metric: getColLabel(groupMetricCol),
        ...anovaResult
      };
    }
    if (includeMethod('pivot') && sourceMode === 'dataset' && pivotBreakdown.length > 0) {
      statsPayload.pivotBreakdown = {
        groupBy: getColLabel(groupByCol),
        metric: groupMetricCol ? getColLabel(groupMetricCol) : null,
        groups: pivotBreakdown.slice(0, 25)
      };
    }
    if (includeMethod('period_trend') && sourceMode === 'periods' && periodTrajectoryRows.length > 0) {
      statsPayload.periodTrajectory = {
        indicator: selectedTrendIndicator?.name || 'Indicator',
        periods: periodTrajectoryRows
      };
    }

    if (Object.keys(statsPayload).length === 0) {
      setAiError('No valid computed statistical results are currently displayed to explain. Select columns or periods with sufficient numeric data first.');
      return;
    }

    setAiExplaining(true);
    setAiError(null);

    const methodTitle = METHOD_OPTIONS.find((m) => m.id === selectedMethod)?.title || selectedMethod;
    const sourceLabel =
      sourceMode === 'dataset'
        ? `Data Sheet: ${selectedDataset?.name || 'Dataset'} (${rows.length} rows)`
        : `Reporting Periods (${periods.length} periods)`;

    const res = await aiClient.explainAnalysis({
      organisationId: activeProject.organisationId,
      projectName: activeProject.name,
      sourceLabel,
      selectedMethod: methodTitle,
      analysisScope: methodTitle,
      statsPayload
    });

    setAiExplaining(false);
    if (!res.success || !res.data) {
      setAiError(res.error || 'Failed to generate AI explanation for these results.');
      return;
    }
    setAiExplanation(res.data);
  };

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select an active project to run statistical analyses.</p>
      </div>
    );
  }

  // Reusable visual & insight renderers
  const renderDescriptiveSection = () => {
    const d = descriptiveResult;
    const skewInsight =
      d && d.mean !== null && d.median !== null && d.stdDev !== null && d.stdDev > 0
        ? Math.abs(d.mean - d.median) / d.stdDev < 0.2
          ? 'Mean and median are closely aligned, indicating a roughly symmetric distribution.'
          : d.mean > d.median
          ? 'The mean exceeds the median, suggesting high-end values are pulling the distribution upward.'
          : 'The mean is lower than the median, suggesting low-end values are pulling the distribution downward.'
        : null;

    const missingRate =
      d && d.n + d.missingCount > 0 ? (d.missingCount / (d.n + d.missingCount)) * 100 : 0;

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Descriptive Summary &amp; Distribution{' '}
              {descriptiveLabel ? `— ${descriptiveLabel}` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Central tendency, dispersion, quartiles, and value distribution across valid observations.
            </p>
          </div>
          {d && d.n > 0 && (
            <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
              n = {d.n} valid · {d.missingCount} blank
            </span>
          )}
        </div>

        {!d || d.n === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No numeric observations available for the selected variable or period.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 tabular-nums">
              {[
                { label: 'Valid n', value: String(d.n) },
                { label: 'Missing / Blank', value: String(d.missingCount) },
                { label: 'Mean', value: formatNum(d.mean) },
                { label: 'Median', value: formatNum(d.median) },
                { label: 'Std Dev', value: formatNum(d.stdDev) },
                { label: 'Min', value: formatNum(d.min) },
                { label: 'Max', value: formatNum(d.max) },
                { label: 'IQR (Q3 − Q1)', value: formatNum(d.iqr) }
              ].map((stat) => (
                <div key={stat.label} className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">{stat.label}</div>
                  <div className="text-base font-semibold text-slate-900 mt-0.5">{stat.value}</div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* SVG Distribution Histogram */}
              <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
                <div className="text-xs font-semibold text-slate-800 mb-2">
                  Value Distribution Histogram
                </div>
                {descriptiveHistogram.length > 0 && (
                  <svg viewBox="0 0 460 185" className="w-full h-44" role="img" aria-label="Distribution histogram">
                    {(() => {
                      const maxCount = Math.max(1, ...descriptiveHistogram.map((b) => b.count));
                      const padL = 32;
                      const padR = 12;
                      const padT = 16;
                      const padB = 34;
                      const plotW = 460 - padL - padR;
                      const plotH = 185 - padT - padB;
                      const step = plotW / descriptiveHistogram.length;
                      const barW = Math.max(12, step * 0.72);
                      return (
                        <>
                          {[0, 0.5, 1].map((t) => {
                            const y = padT + plotH * (1 - t);
                            const tickVal = Math.round(maxCount * t);
                            return (
                              <g key={t}>
                                <line x1={padL} y1={y} x2={460 - padR} y2={y} stroke="#e2e8f0" strokeWidth={1} />
                                <text x={padL - 5} y={y + 3} textAnchor="end" fontSize={9} fill="#64748b">
                                  {tickVal}
                                </text>
                              </g>
                            );
                          })}
                          {descriptiveHistogram.map((bin, i) => {
                            const bh = (bin.count / maxCount) * plotH;
                            const bx = padL + i * step + (step - barW) / 2;
                            const by = padT + plotH - bh;
                            return (
                              <g key={bin.label}>
                                <rect x={bx} y={by} width={barW} height={Math.max(2, bh)} rx={2} fill="#0f172a" />
                                <text
                                  x={bx + barW / 2}
                                  y={Math.max(11, by - 4)}
                                  textAnchor="middle"
                                  fontSize={9}
                                  fill="#334155"
                                >
                                  {bin.count}
                                </text>
                                <text
                                  x={bx + barW / 2}
                                  y={padT + plotH + 14}
                                  textAnchor="middle"
                                  fontSize={8.5}
                                  fill="#475569"
                                >
                                  {bin.shortLabel}
                                </text>
                              </g>
                            );
                          })}
                        </>
                      );
                    })()}
                  </svg>
                )}
              </div>

              {/* Quartile Box Strip + Plain-Language Insights */}
              <div className="border border-slate-200 rounded-md p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                  Five-Number Summary &amp; Key Insights
                </div>

                {d.min !== null && d.max !== null && d.q1 !== null && d.q3 !== null && d.median !== null && (
                  <svg viewBox="0 0 420 74" className="w-full h-18" role="img" aria-label="Quartile box strip">
                    {(() => {
                      const span = Math.max(0.0001, d.max - d.min);
                      const toX = (v: number) => 24 + ((v - d.min!) / span) * 372;
                      const xMin = toX(d.min);
                      const xQ1 = toX(d.q1);
                      const xMed = toX(d.median);
                      const xQ3 = toX(d.q3);
                      const xMax = toX(d.max);
                      const xMean = d.mean !== null ? toX(d.mean) : null;
                      return (
                        <>
                          <line x1={xMin} y1={32} x2={xMax} y2={32} stroke="#94a3b8" strokeWidth={2} />
                          <line x1={xMin} y1={22} x2={xMin} y2={42} stroke="#475569" strokeWidth={2} />
                          <line x1={xMax} y1={22} x2={xMax} y2={42} stroke="#475569" strokeWidth={2} />
                          <rect
                            x={xQ1}
                            y={18}
                            width={Math.max(4, xQ3 - xQ1)}
                            height={28}
                            rx={3}
                            fill="#e0f2fe"
                            stroke="#0284c7"
                            strokeWidth={1.5}
                          />
                          <line x1={xMed} y1={16} x2={xMed} y2={48} stroke="#0f172a" strokeWidth={2.5} />
                          {xMean !== null && (
                            <circle cx={xMean} cy={32} r={4} fill="#059669" />
                          )}
                          <text x={xMin} y={62} textAnchor="start" fontSize={9} fill="#64748b">
                            Min {formatNum(d.min)}
                          </text>
                          <text x={xMed} y={11} textAnchor="middle" fontSize={9} fill="#0f172a" fontWeight={600}>
                            Med {formatNum(d.median)}
                          </text>
                          <text x={xMax} y={62} textAnchor="end" fontSize={9} fill="#64748b">
                            Max {formatNum(d.max)}
                          </text>
                        </>
                      );
                    })()}
                  </svg>
                )}

                <ul className="list-disc pl-4 text-xs text-slate-700 space-y-1">
                  <li>
                    Middle 50% of values (Q1 to Q3) fall between{' '}
                    <strong>{formatNum(d.q1)}</strong> and <strong>{formatNum(d.q3)}</strong> (IQR{' '}
                    {formatNum(d.iqr)}).
                  </li>
                  {skewInsight && <li>{skewInsight}</li>}
                  <li>
                    {missingRate > 15
                      ? `Missingness is elevated at ${missingRate.toFixed(1)}% (${d.missingCount} blank entries); consider reviewing Data Cleaning before reporting averages.`
                      : `Completeness is high (${(100 - missingRate).toFixed(1)}% populated across ${d.n + d.missingCount} rows).`}
                  </li>
                </ul>
              </div>
            </div>
          </>
        )}
      </div>
    );
  };

  const renderPairedTTestSection = () => {
    const res = pairedTTest;
    const pctChange =
      res && res.meanBefore !== 0 ? (res.meanDifference / Math.abs(res.meanBefore)) * 100 : null;

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Paired Samples t-Test {seriesALabel && seriesBLabel ? `(${seriesALabel} vs ${seriesBLabel})` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Tests whether matched observations changed significantly between Series A and Series B.
            </p>
          </div>
          {res && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                res.significantAt05
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              {res.significantAt05 ? 'Statistically Significant (p < 0.05)' : 'Not Significant (p ≥ 0.05)'}
            </span>
          )}
        </div>

        {!res ? (
          <p className="text-xs text-slate-500 py-4">
            Select two distinct numeric columns (or two reporting periods) with at least 2 matched pairs.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* SVG Before -> After Comparison */}
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Mean Comparison ({seriesALabel} → {seriesBLabel})
              </div>
              <svg viewBox="0 0 420 180" className="w-full h-44" role="img" aria-label="Paired mean comparison">
                {(() => {
                  const vals = [res.meanBefore, res.meanAfter, 0];
                  const minV = Math.min(...vals);
                  const maxV = Math.max(...vals);
                  const span = Math.max(0.001, maxV - minV);
                  const padT = 20;
                  const padB = 34;
                  const plotH = 180 - padT - padB;
                  const toY = (v: number) => padT + ((maxV - v) / span) * plotH;
                  const yZero = toY(0);
                  const yA = toY(res.meanBefore);
                  const yB = toY(res.meanAfter);

                  return (
                    <>
                      <line x1={36} y1={yZero} x2={395} y2={yZero} stroke="#cbd5e1" strokeWidth={1.5} />
                      {/* Bar A */}
                      <rect
                        x={95}
                        y={Math.min(yA, yZero)}
                        width={76}
                        height={Math.max(4, Math.abs(yZero - yA))}
                        rx={3}
                        fill="#475569"
                      />
                      <text x={133} y={Math.min(yA, yZero) - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#0f172a">
                        {res.meanBefore.toFixed(2)}
                      </text>
                      <text x={133} y={166} textAnchor="middle" fontSize={10} fill="#334155">
                        {seriesALabel.slice(0, 18)}
                      </text>

                      {/* Bar B */}
                      <rect
                        x={245}
                        y={Math.min(yB, yZero)}
                        width={76}
                        height={Math.max(4, Math.abs(yZero - yB))}
                        rx={3}
                        fill={res.significantAt05 ? '#059669' : '#0284c7'}
                      />
                      <text x={283} y={Math.min(yB, yZero) - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#0f172a">
                        {res.meanAfter.toFixed(2)}
                      </text>
                      <text x={283} y={166} textAnchor="middle" fontSize={10} fill="#334155">
                        {seriesBLabel.slice(0, 18)}
                      </text>

                      {/* Connecting arrow */}
                      <line
                        x1={176}
                        y1={yA}
                        x2={240}
                        y2={yB}
                        stroke="#0f172a"
                        strokeDasharray="4 3"
                        strokeWidth={1.5}
                      />
                    </>
                  );
                })()}
              </svg>
            </div>

            {/* Metrics & Insights */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Matched Pairs (n)</div>
                  <div className="text-base font-semibold text-slate-900">{res.nPairs}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Mean Difference</div>
                  <div className="text-base font-semibold text-slate-900">
                    {res.meanDifference > 0 ? '+' : ''}
                    {res.meanDifference.toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Relative Change</div>
                  <div className="text-base font-semibold text-slate-900">
                    {pctChange !== null ? `${pctChange > 0 ? '+' : ''}${pctChange.toFixed(1)}%` : '—'}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">t-statistic (df={res.df})</div>
                  <div className="text-base font-semibold text-slate-900">
                    {Number.isFinite(res.tStatistic) ? res.tStatistic.toFixed(3) : '∞'}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">p-value</div>
                  <div className="text-base font-semibold text-slate-900">{formatPValue(res.pValue)}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Cohen&apos;s dz</div>
                  <div className="text-base font-semibold text-slate-900">
                    {res.cohensDz !== null ? res.cohensDz.toFixed(2) : '—'}
                  </div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-800 space-y-1">
                <div className="font-semibold text-slate-900">Key Insights</div>
                <p>{res.interpretation}</p>
                {res.cohensDz !== null && (
                  <p className="text-slate-600">
                    Practical effect magnitude is <strong>{describeEffectSizeMagnitude(res.cohensDz)}</strong> (Cohen&apos;s dz ={' '}
                    {res.cohensDz.toFixed(2)}).
                    {res.nPairs < 10 && ' Note: small sample size (n < 10) reduces statistical power.'}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderCorrelationSection = () => {
    const res = pearsonCorr;
    const pts = scatterPairs.slice(0, 250);

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Pearson Linear Correlation &amp; Regression{' '}
              {seriesALabel && seriesBLabel ? `(${seriesALabel} vs ${seriesBLabel})` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Measures linear association strength (r), variance explained (R²), and plots the best-fit trend line.
            </p>
          </div>
          {res && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                res.significantAt05
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              {res.significantAt05 ? 'Significant Correlation (p < 0.05)' : 'Not Significant (p ≥ 0.05)'}
            </span>
          )}
        </div>

        {!res ? (
          <p className="text-xs text-slate-500 py-4">
            At least 3 matched records with non-zero variation in both series are needed for Pearson correlation.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* SVG Scatter Plot with Least-Squares Regression Line */}
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Scatter Plot &amp; Linear Trend Line
              </div>
              <svg viewBox="0 0 440 220" className="w-full h-52" role="img" aria-label="Correlation scatter plot">
                {(() => {
                  const xs = pts.map((p) => p.x);
                  const ys = pts.map((p) => p.y);
                  const minX = Math.min(...xs);
                  const maxX = Math.max(...xs);
                  const minY = Math.min(...ys);
                  const maxY = Math.max(...ys);
                  const spanX = Math.max(0.0001, maxX - minX);
                  const spanY = Math.max(0.0001, maxY - minY);
                  const padL = 44;
                  const padR = 16;
                  const padT = 16;
                  const padB = 34;
                  const plotW = 440 - padL - padR;
                  const plotH = 220 - padT - padB;
                  const toSvgX = (x: number) => padL + ((x - minX) / spanX) * plotW;
                  const toSvgY = (y: number) => padT + ((maxY - y) / spanY) * plotH;

                  const lineY1 = res.slope * minX + res.intercept;
                  const lineY2 = res.slope * maxX + res.intercept;

                  return (
                    <>
                      <rect x={padL} y={padT} width={plotW} height={plotH} fill="#ffffff" stroke="#e2e8f0" />
                      {[0, 0.5, 1].map((t) => {
                        const y = padT + plotH * (1 - t);
                        const valY = minY + spanY * t;
                        return (
                          <g key={t}>
                            <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="#f1f5f9" />
                            <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={8.5} fill="#64748b">
                              {valY.toFixed(1)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Regression Line */}
                      <line
                        x1={toSvgX(minX)}
                        y1={Math.min(padT + plotH, Math.max(padT, toSvgY(lineY1)))}
                        x2={toSvgX(maxX)}
                        y2={Math.min(padT + plotH, Math.max(padT, toSvgY(lineY2)))}
                        stroke="#059669"
                        strokeWidth={2}
                      />

                      {/* Points */}
                      {pts.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={toSvgX(pt.x)}
                          cy={toSvgY(pt.y)}
                          r={3.5}
                          fill="#0f172a"
                          fillOpacity={0.75}
                        >
                          <title>{`${pt.name ? `${pt.name}: ` : ''}(${pt.x}, ${pt.y})`}</title>
                        </circle>
                      ))}

                      <text x={padL} y={210} textAnchor="start" fontSize={9} fill="#64748b">
                        {minX.toFixed(1)}
                      </text>
                      <text x={padL + plotW / 2} y={210} textAnchor="middle" fontSize={9} fill="#334155" fontWeight={600}>
                        {seriesALabel.slice(0, 26)}
                      </text>
                      <text x={padL + plotW} y={210} textAnchor="end" fontSize={9} fill="#64748b">
                        {maxX.toFixed(1)}
                      </text>
                    </>
                  );
                })()}
              </svg>
            </div>

            {/* Stats & Insights */}
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Pearson r</div>
                  <div className="text-base font-semibold text-slate-900">{res.r.toFixed(3)}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Variance Explained (R²)</div>
                  <div className="text-base font-semibold text-slate-900">
                    {(res.rSquared * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">p-value</div>
                  <div className="text-base font-semibold text-slate-900">{formatPValue(res.pValue)}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Strength</div>
                  <div className="text-base font-semibold text-slate-900 capitalize">{res.strengthLabel}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Trend Slope</div>
                  <div className="text-base font-semibold text-slate-900">{res.slope.toFixed(3)}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Matched n</div>
                  <div className="text-base font-semibold text-slate-900">{res.nPairs}</div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-800 space-y-1">
                <div className="font-semibold text-slate-900">Key Insights</div>
                <p>{res.interpretation}</p>
                <p className="text-slate-600">
                  For each +1 unit increase in {seriesALabel}, {seriesBLabel} changes by{' '}
                  <strong>{res.slope >= 0 ? '+' : ''}{res.slope.toFixed(2)}</strong> units on average.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderIndependentTTestSection = () => {
    const res = independentTTest;
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Welch Two-Sample Independent t-Test
            </h3>
            <p className="text-xs text-slate-500">
              Compares average values across two independent groups without assuming equal group variance.
            </p>
          </div>
          {res && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap ${
                res.significantAt05
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              {res.significantAt05 ? 'Significant Difference (p < 0.05)' : 'Not Significant (p ≥ 0.05)'}
            </span>
          )}
        </div>

        {!res ? (
          <p className="text-xs text-slate-500 py-4">
            {sourceMode === 'dataset'
              ? 'Select a grouping column and two distinct groups with ≥ 2 numeric values each.'
              : 'Select two distinct reporting periods with ≥ 2 numeric entries each.'}
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* SVG Group Mean +/- 1 SD Comparison */}
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Group Means &amp; Spread (± 1 SD)
              </div>
              <svg viewBox="0 0 420 180" className="w-full h-44" role="img" aria-label="Two-group mean comparison">
                {(() => {
                  const lo = Math.min(res.meanA - res.stdDevA, res.meanB - res.stdDevB, 0);
                  const hi = Math.max(res.meanA + res.stdDevA, res.meanB + res.stdDevB);
                  const span = Math.max(0.001, hi - lo);
                  const padT = 20;
                  const padB = 34;
                  const plotH = 180 - padT - padB;
                  const toY = (v: number) => padT + ((hi - v) / span) * plotH;
                  const yZero = toY(0);

                  const groups = [
                    { label: res.groupALabel, mean: res.meanA, sd: res.stdDevA, x: 120, color: '#334155' },
                    { label: res.groupBLabel, mean: res.meanB, sd: res.stdDevB, x: 280, color: '#0284c7' }
                  ];

                  return (
                    <>
                      <line x1={30} y1={yZero} x2={395} y2={yZero} stroke="#cbd5e1" strokeWidth={1.5} />
                      {groups.map((g) => {
                        const yMean = toY(g.mean);
                        const yHi = toY(g.mean + g.sd);
                        const yLo = toY(g.mean - g.sd);
                        return (
                          <g key={g.label}>
                            <rect
                              x={g.x - 32}
                              y={Math.min(yMean, yZero)}
                              width={64}
                              height={Math.max(4, Math.abs(yZero - yMean))}
                              rx={3}
                              fill={g.color}
                              fillOpacity={0.85}
                            />
                            <line x1={g.x} y1={yHi} x2={g.x} y2={yLo} stroke="#0f172a" strokeWidth={1.5} />
                            <line x1={g.x - 8} y1={yHi} x2={g.x + 8} y2={yHi} stroke="#0f172a" strokeWidth={1.5} />
                            <line x1={g.x - 8} y1={yLo} x2={g.x + 8} y2={yLo} stroke="#0f172a" strokeWidth={1.5} />
                            <text x={g.x} y={yHi - 5} textAnchor="middle" fontSize={10} fontWeight={600} fill="#0f172a">
                              {g.mean.toFixed(2)}
                            </text>
                            <text x={g.x} y={166} textAnchor="middle" fontSize={10} fill="#334155">
                              {g.label.slice(0, 18)}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">{res.groupALabel} (n={res.nA})</div>
                  <div className="text-base font-semibold text-slate-900">
                    {res.meanA.toFixed(2)} ± {res.stdDevA.toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">{res.groupBLabel} (n={res.nB})</div>
                  <div className="text-base font-semibold text-slate-900">
                    {res.meanB.toFixed(2)} ± {res.stdDevB.toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Mean Gap</div>
                  <div className="text-base font-semibold text-slate-900">
                    {res.meanDifference > 0 ? '+' : ''}
                    {res.meanDifference.toFixed(2)}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">t-statistic</div>
                  <div className="text-base font-semibold text-slate-900">
                    {Number.isFinite(res.tStatistic) ? res.tStatistic.toFixed(3) : '∞'}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">Welch df</div>
                  <div className="text-base font-semibold text-slate-900">{res.df.toFixed(1)}</div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <div className="text-[11px] text-slate-500">p-value</div>
                  <div className="text-base font-semibold text-slate-900">{formatPValue(res.pValue)}</div>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-800 space-y-1">
                <div className="font-semibold text-slate-900">Key Insights</div>
                <p>{res.interpretation}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderAnovaSection = () => {
    const res = anovaResult;
    const sortedGroups = res ? [...res.groups].sort((a, b) => b.mean - a.mean) : [];
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              One-Way ANOVA Across Groups{' '}
              {groupMetricCol && groupByCol ? `(${getColLabel(groupMetricCol)} by ${getColLabel(groupByCol)})` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Tests whether mean values differ significantly across all selected groups at once.
            </p>
          </div>
          {res && (
            <span
              className={`text-xs font-semibold px-2.5 py-1 rounded border whitespace-nowrap tabular-nums ${
                res.significantAt05
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              F = {Number.isFinite(res.fStatistic) ? res.fStatistic.toFixed(3) : '∞'} · p ={' '}
              {formatPValue(res.pValue)}
            </span>
          )}
        </div>

        {!res ? (
          <p className="text-xs text-slate-500 py-4">
            At least 2 groups with ≥ 2 numeric observations each are required for One-Way ANOVA.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Multi-Group SVG Bar & Whisker Visual */}
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Group Means &amp; Variation (± 1 SD)
              </div>
              <svg viewBox="0 0 460 195" className="w-full h-48" role="img" aria-label="One-way ANOVA group comparison">
                {(() => {
                  const shown = res.groups.slice(0, 10);
                  const maxVal = Math.max(1, ...shown.map((g) => g.mean + g.stdDev));
                  const minVal = Math.min(0, ...shown.map((g) => g.mean - g.stdDev));
                  const span = Math.max(0.001, maxVal - minVal);
                  const padL = 36;
                  const padR = 14;
                  const padT = 18;
                  const padB = 34;
                  const plotW = 460 - padL - padR;
                  const plotH = 195 - padT - padB;
                  const toY = (v: number) => padT + ((maxVal - v) / span) * plotH;
                  const yZero = toY(0);
                  const step = plotW / shown.length;
                  const barW = Math.max(16, Math.min(48, step * 0.62));

                  return (
                    <>
                      <line x1={padL} y1={yZero} x2={460 - padR} y2={yZero} stroke="#cbd5e1" strokeWidth={1.5} />
                      {shown.map((g, i) => {
                        const cx = padL + i * step + step / 2;
                        const yM = toY(g.mean);
                        const yHi = toY(g.mean + g.stdDev);
                        const yLo = toY(g.mean - g.stdDev);
                        return (
                          <g key={g.label}>
                            <rect
                              x={cx - barW / 2}
                              y={Math.min(yM, yZero)}
                              width={barW}
                              height={Math.max(3, Math.abs(yZero - yM))}
                              rx={2}
                              fill="#0f172a"
                              fillOpacity={0.85}
                            />
                            <line x1={cx} y1={yHi} x2={cx} y2={yLo} stroke="#0284c7" strokeWidth={1.5} />
                            <text x={cx} y={Math.max(11, yHi - 4)} textAnchor="middle" fontSize={9} fill="#0f172a">
                              {g.mean.toFixed(1)}
                            </text>
                            <text x={cx} y={180} textAnchor="middle" fontSize={8.5} fill="#475569">
                              {g.label.slice(0, 10)}
                            </text>
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
            </div>

            <div className="space-y-3">
              <div className="overflow-x-auto border border-slate-200 rounded">
                <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-2.5 py-2 text-left font-semibold text-slate-700">Group</th>
                      <th className="px-2.5 py-2 text-right font-semibold text-slate-700">n</th>
                      <th className="px-2.5 py-2 text-right font-semibold text-slate-700">Mean</th>
                      <th className="px-2.5 py-2 text-right font-semibold text-slate-700">Std Dev</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {res.groups.map((g) => (
                      <tr key={g.label}>
                        <td className="px-2.5 py-1.5 font-medium text-slate-900">{g.label}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-700">{g.n}</td>
                        <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">{g.mean.toFixed(2)}</td>
                        <td className="px-2.5 py-1.5 text-right text-slate-600">{g.stdDev.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-800 space-y-1">
                <div className="font-semibold text-slate-900">Key Insights</div>
                <p>{res.interpretation}</p>
                {sortedGroups.length >= 2 && (
                  <p className="text-slate-600">
                    Highest group mean: <strong>{sortedGroups[0].label}</strong> ({sortedGroups[0].mean.toFixed(2)}) ·
                    Lowest group mean: <strong>{sortedGroups[sortedGroups.length - 1].label}</strong> (
                    {sortedGroups[sortedGroups.length - 1].mean.toFixed(2)}).
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderPivotSection = () => {
    const maxPivotAvg = Math.max(
      1,
      ...pivotBreakdown.map((g) => (g.average !== null ? Math.abs(g.average) : g.rowCount))
    );
    const rankedByAvg = [...pivotBreakdown]
      .filter((g) => g.average !== null)
      .sort((a, b) => (b.average ?? 0) - (a.average ?? 0));

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Pivot &amp; Disaggregation Breakdown{' '}
              {groupByCol ? `(by ${getColLabel(groupByCol)})` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Aggregate rows, sums, averages, and optional % meeting a threshold across any category column.
            </p>
          </div>
          {pivotBreakdown.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<DownloadIcon className="w-3.5 h-3.5" />}
                onClick={() => handleExportPivot('xlsx')}
                className="whitespace-nowrap shrink-0"
              >
                Export .xlsx
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleExportPivot('csv')}
                className="whitespace-nowrap shrink-0"
              >
                Export .csv
              </Button>
            </div>
          )}
        </div>

        {/* Optional Threshold Condition Builder */}
        {groupMetricCol && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs bg-slate-50 border border-slate-200 rounded p-2.5">
            <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={pivotUseCondition}
                onChange={(e) => setPivotUseCondition(e.target.checked)}
              />
              Calculate % meeting condition:
            </label>
            {pivotUseCondition && (
              <>
                <span className="font-mono text-slate-800">{getColLabel(groupMetricCol)}</span>
                <select
                  value={pivotCondOp}
                  onChange={(e) => setPivotCondOp(e.target.value as DatasetConditionOperator)}
                  className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                >
                  <option value=">=">&ge;</option>
                  <option value=">">&gt;</option>
                  <option value="<=">&le;</option>
                  <option value="<">&lt;</option>
                  <option value="=">=</option>
                  <option value="!=">&ne;</option>
                </select>
                <input
                  type="text"
                  value={pivotCondVal}
                  onChange={(e) => setPivotCondVal(e.target.value)}
                  placeholder="Target value"
                  className="border border-slate-300 rounded px-2 py-1 text-xs w-28 bg-white"
                />
                <select
                  value={pivotBlankHandling}
                  onChange={(e) => setPivotBlankHandling(e.target.value as DatasetBlankHandling)}
                  className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                >
                  <option value="exclude">Exclude blanks</option>
                  <option value="include_in_denominator">Include blanks in denominator</option>
                </select>
              </>
            )}
          </div>
        )}

        {pivotBreakdown.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            Select a grouping column and Data Sheet above to view disaggregation results.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold text-slate-700">{getColLabel(groupByCol)}</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Rows</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Valid</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Blank</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Sum</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Average</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Min – Max</th>
                    {pivotUseCondition && groupMetricCol && (
                      <th className="px-3 py-2 text-right font-semibold text-slate-700">Met Condition</th>
                    )}
                    <th className="px-3 py-2 text-left font-semibold text-slate-700 w-44">Visual Bar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {pivotBreakdown.map((g) => {
                    const basis = g.average !== null ? Math.abs(g.average) : g.rowCount;
                    const pct = Math.min(100, Math.round((basis / maxPivotAvg) * 100));
                    return (
                      <tr key={g.groupValue} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-900">{g.groupValue}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{g.rowCount}</td>
                        <td className="px-3 py-2 text-right text-slate-700">{g.validCount}</td>
                        <td className="px-3 py-2 text-right text-slate-500">{g.blankCount}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-800">
                          {g.sum !== null ? formatNum(g.sum) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                          {g.average !== null ? g.average.toFixed(2) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-600">
                          {g.min !== null && g.max !== null ? `${g.min.toFixed(1)} – ${g.max.toFixed(1)}` : '—'}
                        </td>
                        {pivotUseCondition && groupMetricCol && (
                          <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                            {g.conditionMatchedPct !== null && g.conditionMatchedPct !== undefined
                              ? `${g.conditionMatchedPct.toFixed(1)}% (${g.conditionMatchedCount})`
                              : '—'}
                          </td>
                        )}
                        <td className="px-3 py-2">
                          <div className="w-full h-2.5 bg-slate-100 rounded overflow-hidden">
                            <div className="h-full bg-slate-800 rounded" style={{ width: `${pct}%` }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {rankedByAvg.length >= 2 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700">
                <strong className="text-slate-900">Disaggregation Insight:</strong> Across{' '}
                {pivotBreakdown.length} groups, <strong>{rankedByAvg[0].groupValue}</strong> recorded the
                highest average ({rankedByAvg[0].average!.toFixed(2)}), while{' '}
                <strong>{rankedByAvg[rankedByAvg.length - 1].groupValue}</strong> recorded the lowest (
                {rankedByAvg[rankedByAvg.length - 1].average!.toFixed(2)}).
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderPeriodTrendSection = () => {
    const validPts = periodTrajectoryRows.filter((r) => r.actualValue !== null);
    const targetNum = selectedTrendIndicator ? parseNumericValue(selectedTrendIndicator.targetValue) : null;
    const shiftCount = periodTrajectoryRows.filter((r) => r.shiftAlert !== null).length;

    return (
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Multi-Period Trajectory &amp; Shift Detection{' '}
              {selectedTrendIndicator ? `— ${selectedTrendIndicator.name}` : ''}
            </h3>
            <p className="text-xs text-slate-500">
              Visualizes indicator movement across reporting periods, tracks target progress, and flags &gt; ±50% swings.
            </p>
          </div>
          {shiftCount > 0 && (
            <span className="text-xs font-semibold px-2.5 py-1 rounded border bg-amber-50 text-amber-800 border-amber-300 tabular-nums">
              {shiftCount} Period Shift Alert(s)
            </span>
          )}
        </div>

        {!selectedTrendIndicator || periods.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            Create reporting periods and indicator entries in Period Tracker to analyze multi-period trajectories.
          </p>
        ) : validPts.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No numeric values recorded yet for &ldquo;{selectedTrendIndicator.name}&rdquo;.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* SVG Line Trajectory Chart */}
            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/40">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Period-by-Period Trend {targetNum !== null ? `(Target: ${targetNum})` : ''}
              </div>
              <svg viewBox="0 0 440 200" className="w-full h-48" role="img" aria-label="Period trajectory chart">
                {(() => {
                  const numSeries = periodTrajectoryRows
                    .map((r) => r.actualValue)
                    .filter((v): v is number => v !== null);
                  if (targetNum !== null) numSeries.push(targetNum);
                  const minV = Math.min(...numSeries);
                  const maxV = Math.max(...numSeries);
                  const span = Math.max(0.001, maxV - minV);
                  const padL = 44;
                  const padR = 18;
                  const padT = 18;
                  const padB = 34;
                  const plotW = 440 - padL - padR;
                  const plotH = 200 - padT - padB;
                  const toX = (i: number) =>
                    periodTrajectoryRows.length === 1
                      ? padL + plotW / 2
                      : padL + (i / (periodTrajectoryRows.length - 1)) * plotW;
                  const toY = (v: number) => padT + ((maxV - v) / span) * plotH;

                  const polylinePts = periodTrajectoryRows
                    .map((r, i) => (r.actualValue !== null ? `${toX(i)},${toY(r.actualValue)}` : null))
                    .filter((s): s is string => s !== null)
                    .join(' ');

                  return (
                    <>
                      <rect x={padL} y={padT} width={plotW} height={plotH} fill="#ffffff" stroke="#e2e8f0" />
                      {targetNum !== null && (
                        <>
                          <line
                            x1={padL}
                            y1={toY(targetNum)}
                            x2={padL + plotW}
                            y2={toY(targetNum)}
                            stroke="#059669"
                            strokeDasharray="5 3"
                            strokeWidth={1.5}
                          />
                          <text x={padL + plotW - 4} y={toY(targetNum) - 4} textAnchor="end" fontSize={9} fill="#059669">
                            Target ({targetNum})
                          </text>
                        </>
                      )}
                      {polylinePts && (
                        <polyline fill="none" stroke="#0f172a" strokeWidth={2.2} points={polylinePts} />
                      )}
                      {periodTrajectoryRows.map((r, i) => {
                        const x = toX(i);
                        return (
                          <g key={r.periodId}>
                            <text x={x} y={188} textAnchor="middle" fontSize={8.5} fill="#475569">
                              {r.periodName.slice(0, 10)}
                            </text>
                            {r.actualValue !== null && (
                              <>
                                <circle
                                  cx={x}
                                  cy={toY(r.actualValue)}
                                  r={4}
                                  fill={r.shiftAlert ? '#d97706' : '#0f172a'}
                                />
                                <text
                                  x={x}
                                  y={toY(r.actualValue) - 8}
                                  textAnchor="middle"
                                  fontSize={9}
                                  fontWeight={600}
                                  fill="#0f172a"
                                >
                                  {formatNum(r.actualValue)}
                                </text>
                              </>
                            )}
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
            </div>

            {/* Period Breakdown Table */}
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-3 py-2 text-left font-semibold text-slate-700">Period</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Actual</th>
                    <th className="px-3 py-2 text-right font-semibold text-slate-700">Change</th>
                    <th className="px-3 py-2 text-left font-semibold text-slate-700">Shift Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {periodTrajectoryRows.map((r) => (
                    <tr key={r.periodId}>
                      <td className="px-3 py-2 font-medium text-slate-900">{r.periodName}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {r.actualValue !== null ? formatNum(r.actualValue) : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {r.absoluteDelta !== null
                          ? `${r.absoluteDelta > 0 ? '+' : ''}${r.absoluteDelta.toFixed(2)}${
                              r.percentDelta !== null ? ` (${r.percentDelta > 0 ? '+' : ''}${r.percentDelta.toFixed(1)}%)` : ''
                            }`
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        {r.shiftAlert ? (
                          <span className="text-amber-800 font-semibold">Large shift (&gt;50%)</span>
                        ) : r.actualValue !== null ? (
                          <span className="text-slate-500">Normal</span>
                        ) : (
                          <span className="text-slate-400">No entry</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ChartBarIcon className="w-5 h-5 text-slate-800" />
            <h2 className="text-lg font-semibold text-slate-900">Statistical Analysis Workbench</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Choose the statistical test or breakdown you want to run, pick your columns or reporting periods, and inspect visual results and insights.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNavigateView && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onNavigateView('datasets_workspace')}
                className="whitespace-nowrap shrink-0"
              >
                Data Sheets
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onNavigateView('data_cleaning_tools')}
                className="whitespace-nowrap shrink-0"
              >
                Data Cleaning
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onNavigateView('data_period_tracking')}
                className="whitespace-nowrap shrink-0"
              >
                Period Tracker
              </Button>
            </>
          )}
          <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => handleChangeSourceMode('dataset')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                sourceMode === 'dataset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Sheet
            </button>
            <button
              type="button"
              onClick={() => handleChangeSourceMode('periods')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                sourceMode === 'periods' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Reporting Periods
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : sourceMode === 'dataset' && datasets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">No Data Sheets available to analyze</p>
          <p className="text-xs text-slate-500">
            Create a Data Sheet or upload a CSV/Excel file first, or switch to Reporting Periods above.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {onNavigateView && (
              <Button size="sm" variant="primary" onClick={() => onNavigateView('datasets_workspace')}>
                Go to Data Sheets
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => handleChangeSourceMode('periods')}>
              Analyze Reporting Periods
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* STEP 1: INTERACTIVE METHOD SELECTOR */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                1. Choose What Analysis To Run
              </div>
              <span className="text-[11px] text-slate-500">
                Source: {sourceMode === 'dataset' ? selectedDataset?.name || 'Data Sheet' : 'Reporting Periods'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {METHOD_OPTIONS.map((opt) => {
                const available = sourceMode === 'dataset' ? opt.datasetReady : opt.periodsReady;
                const isSelected = selectedMethod === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!available}
                    onClick={() => setSelectedMethod(opt.id)}
                    className={`text-left p-3 rounded-md border transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-white border-slate-200 text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.title}</div>
                    <div
                      className={`text-[11px] mt-0.5 leading-snug ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {opt.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* STEP 2: CONTEXTUAL PARAMETERS FOR THE CHOSEN METHOD */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              2. Select Columns / Periods
            </div>

            {sourceMode === 'dataset' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Data Sheet</label>
                  <select
                    value={selectedDatasetId}
                    onChange={(e) => setSelectedDatasetId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                {(selectedMethod === 'descriptive' || selectedMethod === 'all') && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Numeric Column (Descriptive)
                    </label>
                    <select
                      value={descCol}
                      onChange={(e) => setDescCol(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      {numericColumns.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(selectedMethod === 'paired_t' ||
                  selectedMethod === 'correlation' ||
                  selectedMethod === 'all') && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Column A (X / Baseline)
                      </label>
                      <select
                        value={colA}
                        onChange={(e) => setColA(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {numericColumns.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Column B (Y / Follow-up)
                      </label>
                      <select
                        value={colB}
                        onChange={(e) => setColB(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {numericColumns.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {(selectedMethod === 'independent_t' ||
                  selectedMethod === 'anova' ||
                  selectedMethod === 'pivot' ||
                  selectedMethod === 'all') && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Group By Column
                      </label>
                      <select
                        value={groupByCol}
                        onChange={(e) => setGroupByCol(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {groupingColumns.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Metric Column
                      </label>
                      <select
                        value={groupMetricCol}
                        onChange={(e) => setGroupMetricCol(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {numericColumns.map((c) => (
                          <option key={c.key} value={c.key}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {(selectedMethod === 'independent_t' || selectedMethod === 'all') &&
                  groupedNumericValues.length >= 2 && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Compare Group A
                        </label>
                        <select
                          value={groupAName}
                          onChange={(e) => setGroupAName(e.target.value)}
                          className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                        >
                          {groupedNumericValues.map((g) => (
                            <option key={g.label} value={g.label}>
                              {g.label} (n={g.values.length})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Compare Group B
                        </label>
                        <select
                          value={groupBName}
                          onChange={(e) => setGroupBName(e.target.value)}
                          className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                        >
                          {groupedNumericValues.map((g) => (
                            <option key={g.label} value={g.label}>
                              {g.label} (n={g.values.length})
                            </option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(selectedMethod === 'descriptive' || selectedMethod === 'all') && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Summary Period
                    </label>
                    <select
                      value={descPeriodId || periodBId || periodAId || 'all'}
                      onChange={(e) => setDescPeriodId(e.target.value)}
                      disabled={periods.length === 0}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      {periods.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                      {periods.length > 1 && <option value="all">All Periods Combined</option>}
                    </select>
                  </div>
                )}

                {(selectedMethod === 'paired_t' ||
                  selectedMethod === 'correlation' ||
                  selectedMethod === 'independent_t' ||
                  selectedMethod === 'all') && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Period A</label>
                      <select
                        value={periodAId}
                        onChange={(e) => setPeriodAId(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {periods.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Period B</label>
                      <select
                        value={periodBId}
                        onChange={(e) => setPeriodBId(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        {periods.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {(selectedMethod === 'period_trend' || selectedMethod === 'all') && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Indicator (Trajectory)
                    </label>
                    <select
                      value={trendIndicatorId}
                      onChange={(e) => setTrendIndicatorId(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      {projectIndicators.map((ind) => (
                        <option key={ind.id} value={ind.id}>
                          {ind.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* STEP 3: CLEAN VISUAL RESULTS WORKSPACE */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <SparklesIcon className="w-4 h-4 text-secondary" />
                  <span>AI Statistical Interpretation</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Have Gemini explain the currently selected test outputs, significance levels, effect sizes, and caveats in plain programmatic language.
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={handleExplainCurrentResults}
                disabled={aiExplaining}
                leftIcon={<SparklesIcon className="w-4 h-4" />}
                className="whitespace-nowrap shrink-0"
              >
                {aiExplaining ? 'Explaining Results...' : 'Explain Results with AI'}
              </Button>
            </div>

            {aiError && (
              <div className="p-3 rounded border border-rose-200 bg-rose-50 text-xs text-rose-800">
                {aiError}
              </div>
            )}

            {aiExplaining && (
              <div className="p-4 rounded border border-slate-200 bg-slate-50 flex items-center gap-3 text-xs text-slate-600">
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary shrink-0" />
                <span>Interpreting active statistical output...</span>
              </div>
            )}

            {aiExplanation && !aiExplaining && (
              <div className="border border-slate-200 rounded-md bg-slate-50/40 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <span className="text-xs font-semibold text-slate-800">
                    AI Explanation ({METHOD_OPTIONS.find((m) => m.id === selectedMethod)?.title || 'Analysis'})
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(aiExplanation.content);
                        setAiCopied(true);
                        setTimeout(() => setAiCopied(false), 2000);
                      } catch {
                        // ignore clipboard errors
                      }
                    }}
                    leftIcon={aiCopied ? <CheckIcon className="w-3.5 h-3.5" /> : undefined}
                  >
                    {aiCopied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <SafeMarkdownRenderer markdown={aiExplanation.content} />
              </div>
            )}
          </div>

          {selectedMethod === 'descriptive' && renderDescriptiveSection()}
          {selectedMethod === 'paired_t' && renderPairedTTestSection()}
          {selectedMethod === 'correlation' && renderCorrelationSection()}
          {selectedMethod === 'independent_t' && renderIndependentTTestSection()}
          {selectedMethod === 'anova' && sourceMode === 'dataset' && renderAnovaSection()}
          {selectedMethod === 'pivot' && sourceMode === 'dataset' && renderPivotSection()}
          {selectedMethod === 'period_trend' && sourceMode === 'periods' && renderPeriodTrendSection()}

          {selectedMethod === 'all' && (
            <div className="space-y-4">
              {renderDescriptiveSection()}
              {renderPairedTTestSection()}
              {renderCorrelationSection()}
              {renderIndependentTTestSection()}
              {sourceMode === 'dataset' && renderPivotSection()}
              {sourceMode === 'dataset' && renderAnovaSection()}
              {sourceMode === 'periods' && renderPeriodTrendSection()}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default StatisticalAnalysisView;
