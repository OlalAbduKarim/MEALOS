import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Dataset, DatasetRow, FeatureViewType, Indicator, IndicatorEntry, Project, ReportingPeriod } from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { parseNumericValue } from '../../utils/datasetAnalytics';
import {
  computeDescriptiveStats,
  computeIndependentTTest,
  computeOneWayAnova,
  computePairedTTest
} from '../../utils/statisticsEngine';
import { ChartBarIcon } from '../../constants';
import Button from '../ui/Button';

interface StatisticalAnalysisViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onNavigateView?: (view: FeatureViewType | null) => void;
}

const StatisticalAnalysisView: React.FC<StatisticalAnalysisViewProps> = ({
  activeProject,
  projectIndicators,
  onNavigateView
}) => {
  const [sourceMode, setSourceMode] = useState<'dataset' | 'periods'>('dataset');
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [rows, setRows] = useState<DatasetRow[]>([]);

  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [entries, setEntries] = useState<IndicatorEntry[]>([]);
  const [periodAId, setPeriodAId] = useState<string>('');
  const [periodBId, setPeriodBId] = useState<string>('');
  const [descPeriodId, setDescPeriodId] = useState<string>('');

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Selected columns for analysis
  const [descCol, setDescCol] = useState<string>('');
  const [preCol, setPreCol] = useState<string>('');
  const [postCol, setPostCol] = useState<string>('');
  const [groupByCol, setGroupByCol] = useState<string>('');
  const [anovaValueCol, setAnovaValueCol] = useState<string>('');

  // Independent two-group comparison state
  const [groupAName, setGroupAName] = useState<string>('');
  const [groupBName, setGroupBName] = useState<string>('');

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
      setSelectedDatasetId((prev) => (prev && dsList.some((d) => d.id === prev) ? prev : dsList[0]?.id || ''));
    } else if (dsRes.error) {
      setErrorMsg(dsRes.error);
    }

    if (perRes.success) {
      const perList = perRes.data || [];
      setPeriods(perList);
      if (perList.length >= 2) {
        const firstId = perList[0].id;
        const lastId = perList[perList.length - 1].id;
        setPeriodAId((prev) => (prev && perList.some((p) => p.id === prev) ? prev : firstId));
        setPeriodBId((prev) => (prev && perList.some((p) => p.id === prev) ? prev : lastId));
        setDescPeriodId((prev) => (prev && (prev === 'all' || perList.some((p) => p.id === prev)) ? prev : lastId));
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
      setRows([]);
      return;
    }
    let mounted = true;
    mealApiClient.getDatasetRows(selectedDatasetId).then((res) => {
      if (!mounted) return;
      if (res.success) setRows(res.data || []);
    });
    return () => {
      mounted = false;
    };
  }, [selectedDatasetId]);

  const numericColumns = useMemo(() => {
    if (!selectedDataset) return [];
    return selectedDataset.columnsSchema.filter((col) => {
      if (col.type === 'number') return true;
      const sample = rows.slice(0, 50).map((r) => parseNumericValue(r.rowData?.[col.key])).filter((v) => v !== null);
      return sample.length >= 2;
    });
  }, [selectedDataset, rows]);

  const categoricalColumns = useMemo(() => {
    if (!selectedDataset) return [];
    return selectedDataset.columnsSchema.filter((col) => col.type !== 'number');
  }, [selectedDataset]);

  useEffect(() => {
    if (numericColumns.length > 0) {
      setDescCol((prev) => (numericColumns.some((c) => c.key === prev) ? prev : numericColumns[0].key));
      setAnovaValueCol((prev) =>
        numericColumns.some((c) => c.key === prev)
          ? prev
          : numericColumns[numericColumns.length - 1].key
      );
      const guessedPre = numericColumns.find((c) => /intake|pre|baseline/i.test(c.key))?.key || numericColumns[0].key;
      const guessedPost =
        numericColumns.find((c) => /exit|post|endline/i.test(c.key))?.key ||
        numericColumns[Math.min(1, numericColumns.length - 1)].key;
      setPreCol((prev) => (numericColumns.some((c) => c.key === prev) ? prev : guessedPre));
      setPostCol((prev) => (numericColumns.some((c) => c.key === prev) ? prev : guessedPost));
    }
    if (categoricalColumns.length > 0) {
      const guessedGroup =
        categoricalColumns.find((c) => /gender|school|group|district|cohort/i.test(c.key))?.key ||
        categoricalColumns[0].key;
      setGroupByCol((prev) => (categoricalColumns.some((c) => c.key === prev) ? prev : guessedGroup));
    }
  }, [numericColumns, categoricalColumns]);

  // Descriptive Stats
  const descriptiveResult = useMemo(() => {
    if (sourceMode === 'periods') {
      if (periods.length === 0) return null;
      const targetPeriodId = descPeriodId === 'all' ? '' : (descPeriodId || periodBId || periodAId);
      const vals = entries
        .filter((e) => !targetPeriodId || e.reportingPeriodId === targetPeriodId)
        .map((e) => e.actualValue);
      return computeDescriptiveStats(vals, targetPeriodId ? projectIndicators.length : undefined);
    }
    if (!descCol || rows.length === 0) return null;
    const vals = rows.map((r) => parseNumericValue(r.rowData?.[descCol]));
    return computeDescriptiveStats(vals, rows.length);
  }, [sourceMode, periods.length, entries, descPeriodId, periodAId, periodBId, projectIndicators.length, descCol, rows]);

  // Paired t-test
  const pairedTTest = useMemo(() => {
    if (sourceMode === 'periods') {
      if (!periodAId || !periodBId || periodAId === periodBId) return null;
      const pairs: Array<{ before: number; after: number }> = [];
      for (const ind of projectIndicators) {
        const a = entries.find((e) => e.indicatorId === ind.id && e.reportingPeriodId === periodAId)?.actualValue;
        const b = entries.find((e) => e.indicatorId === ind.id && e.reportingPeriodId === periodBId)?.actualValue;
        if (typeof a === 'number' && typeof b === 'number') {
          pairs.push({ before: a, after: b });
        }
      }
      const labelA = periods.find((p) => p.id === periodAId)?.name || 'Period A';
      const labelB = periods.find((p) => p.id === periodBId)?.name || 'Period B';
      return computePairedTTest(pairs, labelA, labelB);
    }

    if (!preCol || !postCol || preCol === postCol || rows.length === 0) return null;
    const pairs: Array<{ before: number; after: number }> = [];
    for (const r of rows) {
      const before = parseNumericValue(r.rowData?.[preCol]);
      const after = parseNumericValue(r.rowData?.[postCol]);
      if (before !== null && after !== null) {
        pairs.push({ before, after });
      }
    }
    return computePairedTTest(pairs, preCol, postCol);
  }, [sourceMode, periodAId, periodBId, projectIndicators, entries, periods, preCol, postCol, rows]);

  // Group breakdown for Independent t-Test and ANOVA
  const groupedNumericValues = useMemo(() => {
    if (sourceMode !== 'dataset' || !groupByCol || !anovaValueCol) return [];
    const map = new Map<string, number[]>();
    for (const r of rows) {
      const val = parseNumericValue(r.rowData?.[anovaValueCol]);
      if (val === null) continue;
      const rawGroup = r.rowData?.[groupByCol];
      const groupLabel =
        rawGroup === null || rawGroup === undefined || String(rawGroup).trim() === ''
          ? '(Unspecified)'
          : String(rawGroup).trim();
      const list = map.get(groupLabel) || [];
      list.push(val);
      map.set(groupLabel, list);
    }
    return Array.from(map.entries())
      .map(([label, values]) => ({ label, values }))
      .filter((g) => g.values.length >= 2)
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [sourceMode, groupByCol, anovaValueCol, rows]);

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
    if (!groupAName || !groupBName || groupAName === groupBName) return null;
    const gA = groupedNumericValues.find((g) => g.label === groupAName);
    const gB = groupedNumericValues.find((g) => g.label === groupBName);
    if (!gA || !gB) return null;
    return computeIndependentTTest(gA.values, gB.values, gA.label, gB.label);
  }, [groupAName, groupBName, groupedNumericValues]);

  const anovaResult = useMemo(() => {
    if (groupedNumericValues.length < 2) return null;
    return computeOneWayAnova(groupedNumericValues);
  }, [groupedNumericValues]);

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select an active project to run statistical analyses.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ChartBarIcon className="w-5 h-5 text-slate-700" />
            <h2 className="text-lg font-semibold text-slate-900">In-Browser Statistical Analysis</h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Run descriptive statistics, paired/independent t-tests, and one-way ANOVA directly in the browser—no external spreadsheets or scripts required.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNavigateView && (
            <>
              <Button size="sm" variant="secondary" onClick={() => onNavigateView('datasets_workspace')}>
                Open Datasets
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onNavigateView('data_period_tracking')}>
                Open Period Tracking
              </Button>
            </>
          )}
          <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setSourceMode('dataset')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                sourceMode === 'dataset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Row-Level Dataset
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('periods')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                sourceMode === 'periods' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Period Entries (Q1 vs Q2)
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
          <p className="text-sm font-semibold text-slate-800">No datasets available to analyze</p>
          <p className="text-xs text-slate-500">
            Upload a CSV/Excel file or enter participant rows in Datasets, or switch to Period Entries above.
          </p>
          {onNavigateView && (
            <div className="flex justify-center gap-2 pt-1">
              <Button size="sm" variant="primary" onClick={() => onNavigateView('datasets_workspace')}>
                Go to Datasets &amp; CSV Upload
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setSourceMode('periods')}>
                Analyze Period Entries
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Source Selector Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            {sourceMode === 'dataset' ? (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Dataset</label>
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
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Variable (Descriptive)</label>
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
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Paired Pre Column</label>
                  <select
                    value={preCol}
                    onChange={(e) => setPreCol(e.target.value)}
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
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Paired Post Column</label>
                  <select
                    value={postCol}
                    onChange={(e) => setPostCol(e.target.value)}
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
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Baseline / Period A</label>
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
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Comparison / Period B</label>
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
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Descriptive Summary Period</label>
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
              </>
            )}
          </div>

          {/* 1. DESCRIPTIVE STATISTICS */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              1. Descriptive Summary{' '}
              {sourceMode === 'dataset' && descCol
                ? `— ${descCol}`
                : sourceMode === 'periods' && periods.length > 0
                ? `— ${
                    (descPeriodId || periodBId || periodAId) === 'all'
                      ? 'All Periods Combined'
                      : periods.find((p) => p.id === (descPeriodId || periodBId || periodAId))?.name || ''
                  }`
                : ''}
            </h3>
            {descriptiveResult && descriptiveResult.n > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 tabular-nums">
                {[
                  { label: 'Valid n', value: String(descriptiveResult.n) },
                  { label: 'Missing (NULL)', value: String(descriptiveResult.missingCount) },
                  { label: 'Mean', value: descriptiveResult.mean?.toFixed(2) ?? '—' },
                  { label: 'Median', value: descriptiveResult.median?.toFixed(2) ?? '—' },
                  { label: 'Std Dev', value: descriptiveResult.stdDev?.toFixed(2) ?? '—' },
                  { label: 'Min', value: descriptiveResult.min?.toFixed(2) ?? '—' },
                  { label: 'Max', value: descriptiveResult.max?.toFixed(2) ?? '—' },
                  { label: 'IQR (Q3-Q1)', value: descriptiveResult.iqr?.toFixed(2) ?? '—' }
                ].map((stat) => (
                  <div key={stat.label} className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">{stat.label}</div>
                    <div className="text-base font-semibold text-slate-900 mt-0.5">{stat.value}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">No numeric values available for descriptive statistics.</p>
            )}
          </div>

          {/* 2. PAIRED T-TEST */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                2. Paired Samples t-Test ({sourceMode === 'dataset' ? `${preCol || 'Pre'} vs. ${postCol || 'Post'}` : 'Period A vs. Period B'})
              </h3>
              {pairedTTest && (
                <span
                  className={`text-[11px] font-semibold px-2.5 py-0.5 rounded border ${
                    pairedTTest.significantAt05
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  {pairedTTest.significantAt05 ? 'Statistically Significant (p < 0.05)' : 'Not Significant (p ≥ 0.05)'}
                </span>
              )}
            </div>

            {pairedTTest ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 tabular-nums">
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">Paired n</div>
                    <div className="text-base font-semibold text-slate-900">{pairedTTest.nPairs}</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">Mean Pre</div>
                    <div className="text-base font-semibold text-slate-900">{pairedTTest.meanBefore.toFixed(2)}</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">Mean Post</div>
                    <div className="text-base font-semibold text-slate-900">{pairedTTest.meanAfter.toFixed(2)}</div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">Mean Shift</div>
                    <div className="text-base font-semibold text-slate-900">
                      {pairedTTest.meanDifference > 0 ? '+' : ''}
                      {pairedTTest.meanDifference.toFixed(2)}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">t-statistic (df={pairedTTest.df})</div>
                    <div className="text-base font-semibold text-slate-900">
                      {Number.isFinite(pairedTTest.tStatistic) ? pairedTTest.tStatistic.toFixed(3) : '∞'}
                    </div>
                  </div>
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                    <div className="text-[11px] text-slate-500">p-value (two-tailed)</div>
                    <div className="text-base font-semibold text-slate-900">
                      {pairedTTest.pValue < 0.0001 ? '< 0.0001' : pairedTTest.pValue.toFixed(4)}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
                  {pairedTTest.interpretation}
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Select two distinct numeric columns (or two reporting periods) with at least 2 paired observations to run a paired t-test.
              </p>
            )}
          </div>

          {/* 3. GROUP COMPARISON: INDEPENDENT T-TEST & ONE-WAY ANOVA */}
          {sourceMode === 'dataset' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    3. Sub-Group Equity Tests (Independent t-Test & One-Way ANOVA)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Test whether outcomes differ significantly across demographic groups, schools, or sites.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={anovaValueCol}
                    onChange={(e) => setAnovaValueCol(e.target.value)}
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    {numericColumns.map((c) => (
                      <option key={c.key} value={c.key}>
                        Outcome: {c.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={groupByCol}
                    onChange={(e) => setGroupByCol(e.target.value)}
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    {categoricalColumns.map((c) => (
                      <option key={c.key} value={c.key}>
                        Group By: {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {groupedNumericValues.length < 2 ? (
                <p className="text-xs text-slate-500">
                  At least 2 groups with ≥ 2 numeric observations each are required for t-test / ANOVA comparison.
                </p>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Welch Independent t-Test */}
                  <div className="border border-slate-200 rounded-md p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">Welch Two-Sample t-Test</span>
                      {independentTTest && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                            independentTTest.significantAt05
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-700 border-slate-300'
                          }`}
                        >
                          p = {independentTTest.pValue < 0.0001 ? '< 0.0001' : independentTTest.pValue.toFixed(4)}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={groupAName}
                        onChange={(e) => setGroupAName(e.target.value)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
                      >
                        {groupedNumericValues.map((g) => (
                          <option key={g.label} value={g.label}>
                            {g.label} (n={g.values.length})
                          </option>
                        ))}
                      </select>
                      <select
                        value={groupBName}
                        onChange={(e) => setGroupBName(e.target.value)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
                      >
                        {groupedNumericValues.map((g) => (
                          <option key={g.label} value={g.label}>
                            {g.label} (n={g.values.length})
                          </option>
                        ))}
                      </select>
                    </div>

                    {independentTTest ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                            <div className="text-[11px] text-slate-500">{independentTTest.groupALabel}</div>
                            <div className="font-semibold text-slate-900">{independentTTest.meanA.toFixed(2)}</div>
                          </div>
                          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                            <div className="text-[11px] text-slate-500">{independentTTest.groupBLabel}</div>
                            <div className="font-semibold text-slate-900">{independentTTest.meanB.toFixed(2)}</div>
                          </div>
                          <div className="p-2 bg-slate-50 border border-slate-200 rounded">
                            <div className="text-[11px] text-slate-500">t-stat</div>
                            <div className="font-semibold text-slate-900">
                              {Number.isFinite(independentTTest.tStatistic) ? independentTTest.tStatistic.toFixed(3) : '∞'}
                            </div>
                          </div>
                        </div>
                        <p className="text-xs text-slate-700">{independentTTest.interpretation}</p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Select two distinct groups to compare.</p>
                    )}
                  </div>

                  {/* One-Way ANOVA */}
                  <div className="border border-slate-200 rounded-md p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        One-Way ANOVA Across All {groupedNumericValues.length} Groups
                      </span>
                      {anovaResult && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                            anovaResult.significantAt05
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-700 border-slate-300'
                          }`}
                        >
                          F = {Number.isFinite(anovaResult.fStatistic) ? anovaResult.fStatistic.toFixed(3) : '∞'} · p ={' '}
                          {anovaResult.pValue < 0.0001 ? '< 0.0001' : anovaResult.pValue.toFixed(4)}
                        </span>
                      )}
                    </div>

                    {anovaResult && (
                      <>
                        <div className="overflow-x-auto border border-slate-200 rounded">
                          <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                            <thead className="bg-slate-50">
                              <tr>
                                <th className="px-2.5 py-1.5 text-left font-semibold text-slate-700">Group</th>
                                <th className="px-2.5 py-1.5 text-right font-semibold text-slate-700">n</th>
                                <th className="px-2.5 py-1.5 text-right font-semibold text-slate-700">Mean</th>
                                <th className="px-2.5 py-1.5 text-right font-semibold text-slate-700">Std Dev</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 bg-white">
                              {anovaResult.groups.map((g) => (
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
                        <p className="text-xs text-slate-700">{anovaResult.interpretation}</p>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default StatisticalAnalysisView;
