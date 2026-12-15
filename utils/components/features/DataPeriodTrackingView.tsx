import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dataset,
  DatasetAggregationType,
  DatasetBlankHandling,
  DatasetConditionOperator,
  DatasetRow,
  FeatureViewType,
  Indicator,
  IndicatorDatasetMapping,
  IndicatorDatasetMappingConfig,
  IndicatorEntry,
  IndicatorEntryStatus,
  IndicatorPeriodAnomalyAlert,
  Project,
  ReportingPeriod
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import {
  checkIndicatorEntryPeriodDeviation,
  computeGenericIndicatorValue,
  computePeriodDelta,
  derivePeriodEntryStatus,
  exportRowsToSpreadsheet,
  parseNumericValue
} from '../../utils/datasetAnalytics';
import Button from '../ui/Button';
import { ChartBarIcon, DeleteIcon, DownloadIcon, PlusIcon, TableCellsIcon } from '../../constants';

interface DataPeriodTrackingViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onOpenAddIndicator?: () => void;
  onNavigateView?: (view: FeatureViewType | null) => void;
}

const ENTRY_STATUS_META: Record<
  IndicatorEntryStatus,
  { label: string; className: string }
> = {
  achieved: {
    label: 'Achieved',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  on_track: {
    label: 'On Track',
    className: 'bg-sky-50 text-sky-800 border-sky-200'
  },
  at_risk: {
    label: 'At Risk',
    className: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  pivoted_stopped: {
    label: 'Pivoted / Stopped',
    className: 'bg-slate-100 text-slate-700 border-slate-300'
  }
};

const AGGREGATION_LABELS: Record<DatasetAggregationType, string> = {
  count: 'Count (Non-Blank Rows)',
  sum: 'Sum',
  average: 'Average (Mean)',
  median: 'Median',
  pct_meeting_condition: '% Meeting Condition'
};

function normalizeMappingConfig(raw: any): IndicatorDatasetMappingConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      aggregationType: 'average',
      targetColumn: '',
      periodColumn: '',
      conditionOperator: '>=',
      conditionValue: '',
      blankHandling: 'exclude',
      disaggregationCols: []
    };
  }
  return {
    aggregationType: raw.aggregationType || 'average',
    targetColumn: raw.targetColumn || raw.valueCol || '',
    periodColumn: raw.periodColumn || raw.timepointCol || '',
    conditionOperator: raw.conditionOperator || '>=',
    conditionValue: raw.conditionValue ?? '',
    blankHandling: raw.blankHandling || 'exclude',
    disaggregationCols: Array.isArray(raw.disaggregationCols) ? raw.disaggregationCols : []
  };
}

const DataPeriodTrackingView: React.FC<DataPeriodTrackingViewProps> = ({
  activeProject,
  projectIndicators,
  onOpenAddIndicator,
  onNavigateView
}) => {
  const [subTab, setSubTab] = useState<'grid' | 'comparison'>('grid');
  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [entries, setEntries] = useState<IndicatorEntry[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [mappings, setMappings] = useState<IndicatorDatasetMapping[]>([]);
  const [rowsByDataset, setRowsByDataset] = useState<Record<string, DatasetRow[]>>({});

  const [loading, setLoading] = useState(false);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Add Period Bar
  const [showAddPeriod, setShowAddPeriod] = useState(false);
  const [newPeriodName, setNewPeriodName] = useState('');
  const [newPeriodStart, setNewPeriodStart] = useState('');
  const [newPeriodEnd, setNewPeriodEnd] = useState('');
  const [savingPeriod, setSavingPeriod] = useState(false);

  // Comparison selection
  const [periodAId, setPeriodAId] = useState<string>('');
  const [periodBId, setPeriodBId] = useState<string>('');

  // Inline note drawer
  const [editingNoteTarget, setEditingNoteTarget] = useState<{
    indicatorId: string;
    indicatorName: string;
    periodId: string;
    periodName: string;
    note: string;
  } | null>(null);

  // Data Sheet Linker modal for an indicator
  const [linkingTarget, setLinkingTarget] = useState<{
    indicator: Indicator;
    existingMappingId?: string;
    datasetId: string;
    config: IndicatorDatasetMappingConfig;
  } | null>(null);
  const [savingLink, setSavingLink] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [savingCellKey, setSavingCellKey] = useState<string | null>(null);
  const [periodAnomalyAlerts, setPeriodAnomalyAlerts] = useState<IndicatorPeriodAnomalyAlert[]>([]);
  const entriesRef = React.useRef<IndicatorEntry[]>(entries);
  entriesRef.current = entries;

  const canWrite = !accessControl.isReadOnly();
  const canManagePeriods = accessControl.canMutateIndicator() || accessControl.getCurrentRole() === 'analyst';

  const loadData = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    setErrorMsg(null);
    const indIds = projectIndicators.map((i) => i.id);

    const [periodsRes, entriesRes, datasetsRes, ...mappingResponses] = await Promise.all([
      mealApiClient.getReportingPeriods(activeProject.id),
      mealApiClient.getIndicatorEntries(indIds),
      mealApiClient.getDatasets(activeProject.id),
      ...indIds.map((indId) => mealApiClient.getIndicatorDatasetMappings({ indicatorId: indId }))
    ]);

    if (!periodsRes.success) {
      setErrorMsg(periodsRes.error || 'Failed to load reporting periods.');
      setPeriods([]);
    } else {
      const loadedPeriods = periodsRes.data || [];
      setPeriods(loadedPeriods);
      if (loadedPeriods.length >= 2) {
        setPeriodAId((prev) => (prev && loadedPeriods.some((p) => p.id === prev) ? prev : loadedPeriods[0].id));
        setPeriodBId((prev) =>
          prev && loadedPeriods.some((p) => p.id === prev)
            ? prev
            : loadedPeriods[loadedPeriods.length - 1].id
        );
      } else if (loadedPeriods.length === 1) {
        setPeriodAId(loadedPeriods[0].id);
        setPeriodBId(loadedPeriods[0].id);
      } else {
        setPeriodAId('');
        setPeriodBId('');
      }
    }

    if (!entriesRes.success && entriesRes.error && periodsRes.success) {
      setErrorMsg(entriesRes.error);
    } else {
      setEntries(entriesRes.data || []);
    }

    if (datasetsRes.success) {
      setDatasets(datasetsRes.data || []);
    }

    const collectedMappings: IndicatorDatasetMapping[] = [];
    mappingResponses.forEach((mr) => {
      if (mr.success && mr.data) collectedMappings.push(...mr.data);
    });
    setMappings(collectedMappings);

    // Fetch rows for all mapped datasets
    const uniqueMappedDatasetIds = Array.from(new Set(collectedMappings.map((m) => m.datasetId)));
    if (uniqueMappedDatasetIds.length > 0) {
      const rowEntries = await Promise.all(
        uniqueMappedDatasetIds.map(async (dsId) => {
          const r = await mealApiClient.getDatasetRows(dsId);
          return [dsId, r.success && r.data ? r.data : []] as const;
        })
      );
      setRowsByDataset(Object.fromEntries(rowEntries));
    } else {
      setRowsByDataset({});
    }

    setLoading(false);
  }, [activeProject, projectIndicators]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const entryMap = useMemo(() => {
    const map = new Map<string, IndicatorEntry>();
    for (const e of entries) {
      map.set(`${e.indicatorId}__${e.reportingPeriodId}`, e);
    }
    return map;
  }, [entries]);

  const mappingByIndicator = useMemo(() => {
    const map = new Map<string, IndicatorDatasetMapping>();
    for (const m of mappings) {
      map.set(m.indicatorId, m);
    }
    return map;
  }, [mappings]);

  const datasetById = useMemo(() => {
    const map = new Map<string, Dataset>();
    for (const d of datasets) map.set(d.id, d);
    return map;
  }, [datasets]);

  // Precompute live values for linked indicators per period
  const computedValuesMap = useMemo(() => {
    const map = new Map<
      string,
      { value: number | null; matchedCount: number; nonBlankCount: number; denominator: number; blankCount: number }
    >();
    for (const ind of projectIndicators) {
      const mapping = mappingByIndicator.get(ind.id);
      if (!mapping) continue;
      const ds = datasetById.get(mapping.datasetId);
      const dsRows = rowsByDataset[mapping.datasetId] || [];
      if (!ds) continue;
      const cfg = normalizeMappingConfig(mapping.config);
      for (const p of periods) {
        const res = computeGenericIndicatorValue(dsRows, ds.columnsSchema, cfg, {
          periodId: p.id,
          periodName: p.name
        });
        map.set(`${ind.id}__${p.id}`, {
          value: res.value,
          matchedCount: res.matchedCount,
          nonBlankCount: res.nonBlankCount,
          denominator: res.denominator,
          blankCount: res.blankCount
        });
      }
    }
    return map;
  }, [projectIndicators, mappingByIndicator, datasetById, rowsByDataset, periods]);

  const filteredIndicators = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projectIndicators;
    return projectIndicators.filter(
      (i) => i.name.toLowerCase().includes(q) || (i.code || '').toLowerCase().includes(q)
    );
  }, [projectIndicators, searchQuery]);

  const getEffectiveCellValue = useCallback(
    (indId: string, periodId: string): number | null => {
      const computed = computedValuesMap.get(`${indId}__${periodId}`);
      if (computed !== undefined) return computed.value;
      return entryMap.get(`${indId}__${periodId}`)?.actualValue ?? null;
    },
    [computedValuesMap, entryMap]
  );

  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newPeriodName.trim() || savingPeriod) return;
    setSavingPeriod(true);
    setErrorMsg(null);
    const res = await mealApiClient.saveReportingPeriod({
      projectId: activeProject.id,
      name: newPeriodName.trim(),
      startDate: newPeriodStart || null,
      endDate: newPeriodEnd || null,
      sortOrder: periods.length
    });
    setSavingPeriod(false);
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to add reporting period.');
      return;
    }
    const created = res.data;
    setPeriods((prev) => {
      const next = [...prev, created];
      if (next.length === 1) {
        setPeriodAId(created.id);
        setPeriodBId(created.id);
      } else if (next.length >= 2) {
        if (!periodAId) setPeriodAId(next[0].id);
        setPeriodBId(created.id);
      }
      return next;
    });
    setNewPeriodName('');
    setNewPeriodStart('');
    setNewPeriodEnd('');
    setShowAddPeriod(false);
    setStatusFeedback(`Added period "${created.name}".`);
  };

  const handleDeletePeriod = async (period: ReportingPeriod) => {
    setErrorMsg(null);
    const res = await mealApiClient.deleteReportingPeriod(period.id);
    if (!res.success) {
      setErrorMsg(res.error || 'Could not remove reporting period.');
      return;
    }
    setPeriods((prev) => prev.filter((p) => p.id !== period.id));
    setEntries((prev) => prev.filter((e) => e.reportingPeriodId !== period.id));
    setStatusFeedback(`Removed period "${period.name}".`);
  };

  const upsertCell = async (
    indicator: Indicator,
    periodId: string,
    patch: { actualValue?: number | null; status?: IndicatorEntryStatus; qualitativeNote?: string }
  ) => {
    const key = `${indicator.id}__${periodId}`;
    const existing = entryMap.get(key);
    const nextValue = patch.actualValue !== undefined ? patch.actualValue : existing?.actualValue ?? null;

    let nextStatus: IndicatorEntryStatus = patch.status ?? existing?.status ?? 'on_track';
    if (patch.actualValue !== undefined && patch.status === undefined && existing?.status !== 'pivoted_stopped') {
      nextStatus = derivePeriodEntryStatus(indicator, nextValue);
    }

    const nextNote = patch.qualitativeNote !== undefined ? patch.qualitativeNote : existing?.qualitativeNote ?? '';

    setSavingCellKey(key);
    setErrorMsg(null);
    const res = await mealApiClient.upsertIndicatorEntry({
      id: existing?.id,
      indicatorId: indicator.id,
      reportingPeriodId: periodId,
      actualValue: nextValue,
      status: nextStatus,
      qualitativeNote: nextNote
    });
    setSavingCellKey(null);

    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to save entry.');
      return;
    }
    const savedEntry = res.data;
    const baseEntries = entriesRef.current;
    const idx = baseEntries.findIndex(
      (x) => x.indicatorId === indicator.id && x.reportingPeriodId === periodId
    );
    const nextEntries =
      idx >= 0
        ? baseEntries.map((item, i) => (i === idx ? savedEntry : item))
        : [...baseEntries, savedEntry];
    entriesRef.current = nextEntries;
    setEntries(nextEntries);
    setStatusFeedback('Saved.');

    if (nextValue !== null && Number.isFinite(nextValue)) {
      const targetPeriod = periods.find((p) => p.id === periodId);
      const rpcCheck = await mealApiClient.checkIndicatorPeriodAnomaly(
        indicator.id,
        periodId,
        nextValue
      );
      let nextAlert: IndicatorPeriodAnomalyAlert | null = null;
      if (rpcCheck.flagged && rpcCheck.previousValue !== undefined && rpcCheck.percentChange !== undefined) {
        nextAlert = {
          indicatorId: indicator.id,
          indicatorName: indicator.name,
          reportingPeriodId: periodId,
          reportingPeriodName: targetPeriod?.name || 'Current Period',
          previousPeriodName: rpcCheck.previousPeriodName || 'Previous Period',
          previousValue: rpcCheck.previousValue,
          currentValue: nextValue,
          percentChange: rpcCheck.percentChange,
          message:
            rpcCheck.message ||
            `${targetPeriod?.name || 'Period'} value (${nextValue}) shifts by ${rpcCheck.percentChange > 0 ? '+' : ''}${rpcCheck.percentChange.toFixed(1)}% vs ${rpcCheck.previousPeriodName || 'previous period'} (${rpcCheck.previousValue}).`
        };
      } else if (targetPeriod) {
        nextAlert = checkIndicatorEntryPeriodDeviation(
          indicator,
          targetPeriod,
          nextValue,
          periods,
          nextEntries
        );
      }

      setPeriodAnomalyAlerts((prev) => {
        const filtered = prev.filter(
          (a) => !(a.indicatorId === indicator.id && a.reportingPeriodId === periodId)
        );
        return nextAlert ? [nextAlert, ...filtered] : filtered;
      });
    } else {
      setPeriodAnomalyAlerts((prev) =>
        prev.filter((a) => !(a.indicatorId === indicator.id && a.reportingPeriodId === periodId))
      );
    }
  };

  const handleSyncAllLinkedIndicators = async () => {
    if (mappings.length === 0 || periods.length === 0 || !canWrite) return;
    setSyncingSheets(true);
    setErrorMsg(null);
    let syncedCount = 0;

    for (const mapping of mappings) {
      const ind = projectIndicators.find((i) => i.id === mapping.indicatorId);
      const ds = datasetById.get(mapping.datasetId);
      if (!ind || !ds) continue;
      let dsRows = rowsByDataset[ds.id];
      if (!dsRows) {
        const rRes = await mealApiClient.getDatasetRows(ds.id);
        dsRows = rRes.success && rRes.data ? rRes.data : [];
      }
      const cfg = normalizeMappingConfig(mapping.config);
      for (const p of periods) {
        const computed = computeGenericIndicatorValue(dsRows, ds.columnsSchema, cfg, {
          periodId: p.id,
          periodName: p.name
        });
        if (computed.value !== null) {
          const rounded = Number(computed.value.toFixed(4));
          await upsertCell(ind, p.id, { actualValue: rounded });
          syncedCount++;
        }
      }
    }

    setSyncingSheets(false);
    setStatusFeedback(`Synced ${syncedCount} computed period value(s) from linked Data Sheets.`);
  };

  const handleOpenLinkModal = async (indicator: Indicator) => {
    const existing = mappingByIndicator.get(indicator.id);
    const defaultDsId = existing?.datasetId || datasets[0]?.id || '';
    const defaultDs = datasetById.get(defaultDsId);
    const firstNumCol =
      defaultDs?.columnsSchema.find((c) => c.type === 'number' || c.type === 'formula')?.key ||
      defaultDs?.columnsSchema[0]?.key ||
      '';

    if (defaultDsId && !rowsByDataset[defaultDsId]) {
      const rRes = await mealApiClient.getDatasetRows(defaultDsId);
      if (rRes.success && rRes.data) {
        setRowsByDataset((prev) => ({ ...prev, [defaultDsId]: rRes.data! }));
      }
    }

    setLinkingTarget({
      indicator,
      existingMappingId: existing?.id,
      datasetId: defaultDsId,
      config: existing
        ? normalizeMappingConfig(existing.config)
        : {
            aggregationType: 'average',
            targetColumn: firstNumCol,
            periodColumn: '',
            conditionOperator: '>=',
            conditionValue: '',
            blankHandling: 'exclude',
            disaggregationCols: []
          }
    });
  };

  const handleSaveIndicatorLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkingTarget || !linkingTarget.datasetId || savingLink) return;
    setSavingLink(true);
    setErrorMsg(null);

    const res = await mealApiClient.saveIndicatorDatasetMapping({
      id: linkingTarget.existingMappingId,
      indicatorId: linkingTarget.indicator.id,
      datasetId: linkingTarget.datasetId,
      config: linkingTarget.config
    });

    if (!res.success || !res.data) {
      setSavingLink(false);
      setErrorMsg(res.error || 'Failed to save Data Sheet link.');
      return;
    }

    const savedMapping = res.data;
    setMappings((prev) => {
      const idx = prev.findIndex((m) => m.indicatorId === linkingTarget.indicator.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = savedMapping;
        return copy;
      }
      return [...prev, savedMapping];
    });

    // Ensure rows are cached and sync period entries right away
    let dsRows = rowsByDataset[savedMapping.datasetId];
    if (!dsRows) {
      const rRes = await mealApiClient.getDatasetRows(savedMapping.datasetId);
      dsRows = rRes.success && rRes.data ? rRes.data : [];
      setRowsByDataset((prev) => ({ ...prev, [savedMapping.datasetId]: dsRows }));
    }

    const ds = datasetById.get(savedMapping.datasetId);
    if (ds) {
      for (const p of periods) {
        const computed = computeGenericIndicatorValue(dsRows, ds.columnsSchema, linkingTarget.config, {
          periodId: p.id,
          periodName: p.name
        });
        if (computed.value !== null) {
          await upsertCell(linkingTarget.indicator, p.id, {
            actualValue: Number(computed.value.toFixed(4))
          });
        }
      }
    }

    setSavingLink(false);
    setLinkingTarget(null);
    setStatusFeedback(`Linked "${linkingTarget.indicator.name}" to Data Sheet.`);
  };

  const handleUnlinkIndicator = async () => {
    if (!linkingTarget?.existingMappingId || savingLink) return;
    setSavingLink(true);
    const res = await mealApiClient.deleteIndicatorDatasetMapping(linkingTarget.existingMappingId);
    setSavingLink(false);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to unlink Data Sheet.');
      return;
    }
    setMappings((prev) => prev.filter((m) => m.id !== linkingTarget.existingMappingId));
    setLinkingTarget(null);
    setStatusFeedback('Indicator switched back to manual entry.');
  };

  const handleExportGrid = (format: 'xlsx' | 'csv') => {
    const periodA = periods.find((p) => p.id === periodAId);
    const periodB = periods.find((p) => p.id === periodBId);

    const rows = filteredIndicators.map((ind) => {
      const mapping = mappingByIndicator.get(ind.id);
      const row: Record<string, unknown> = {
        Indicator: ind.name,
        Source: mapping ? `Sheet: ${datasetById.get(mapping.datasetId)?.name || 'Linked'}` : 'Manual',
        Unit: ind.unit || ind.unitOfMeasure,
        Direction: ind.direction || (ind.directionality === 'lower_is_better' ? 'decrease' : 'increase'),
        Baseline: ind.baselineValue ?? '',
        Target: ind.targetValue ?? ''
      };

      for (const p of periods) {
        const entry = entryMap.get(`${ind.id}__${p.id}`);
        const val = getEffectiveCellValue(ind.id, p.id);
        row[`${p.name} Value`] = val !== null ? Number(val.toFixed(2)) : '';
        row[`${p.name} Status`] = entry
          ? ENTRY_STATUS_META[entry.status]?.label
          : val !== null
          ? ENTRY_STATUS_META[derivePeriodEntryStatus(ind, val)].label
          : '';
        row[`${p.name} Notes`] = entry?.qualitativeNote ?? '';
      }

      if (periodA && periodB && periodA.id !== periodB.id) {
        const valA = getEffectiveCellValue(ind.id, periodA.id);
        const valB = getEffectiveCellValue(ind.id, periodB.id);
        const delta = computePeriodDelta(valA, valB);
        row[`Delta (${periodA.name} -> ${periodB.name})`] =
          delta.absoluteDelta !== null ? Number(delta.absoluteDelta.toFixed(2)) : '';
        row[`% Change (${periodA.name} -> ${periodB.name})`] =
          delta.percentDelta !== null ? `${delta.percentDelta.toFixed(1)}%` : '';
      }
      return row;
    });

    exportRowsToSpreadsheet(
      `${(activeProject?.name || 'project').replace(/[^a-z0-9]/gi, '_')}_period_tracking`,
      rows,
      format,
      'Period Tracking'
    );
  };

  const periodA = useMemo(() => periods.find((p) => p.id === periodAId) || null, [periods, periodAId]);
  const periodB = useMemo(() => periods.find((p) => p.id === periodBId) || null, [periods, periodBId]);

  const comparisonSummary = useMemo(() => {
    let achievedCount = 0;
    let onTrackCount = 0;
    let atRiskCount = 0;
    let pivotedCount = 0;

    for (const ind of filteredIndicators) {
      if (!periodB) continue;
      const targetEntry = entryMap.get(`${ind.id}__${periodB.id}`);
      const effVal = getEffectiveCellValue(ind.id, periodB.id);
      const status =
        targetEntry?.status || (effVal !== null ? derivePeriodEntryStatus(ind, effVal) : undefined);
      if (!status) continue;
      if (status === 'achieved') achievedCount++;
      else if (status === 'on_track') onTrackCount++;
      else if (status === 'at_risk') atRiskCount++;
      else if (status === 'pivoted_stopped') pivotedCount++;
    }
    return { achievedCount, onTrackCount, atRiskCount, pivotedCount };
  }, [filteredIndicators, periodB, entryMap, getEffectiveCellValue]);

  const modalDataset = linkingTarget ? datasetById.get(linkingTarget.datasetId) || null : null;

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select an active project to open Period Tracker.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header & Sub-Navigation */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Period Tracker &amp; Logframe Reporting</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Enter manual values across custom reporting periods or auto-compute indicators directly from linked Data Sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('grid')}
              className={`px-3 py-1.5 text-xs font-medium rounded inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                subTab === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <TableCellsIcon className="w-3.5 h-3.5" />
              Period Grid
            </button>
            <button
              type="button"
              onClick={() => setSubTab('comparison')}
              className={`px-3 py-1.5 text-xs font-medium rounded inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                subTab === 'comparison' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ChartBarIcon className="w-3.5 h-3.5" />
              Comparison Dashboard
            </button>
          </div>

          <Button
            size="sm"
            variant="secondary"
            leftIcon={<DownloadIcon className="w-3.5 h-3.5" />}
            onClick={() => handleExportGrid('xlsx')}
            className="whitespace-nowrap shrink-0"
          >
            Export .xlsx
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleExportGrid('csv')}
            className="whitespace-nowrap shrink-0"
          >
            Export .csv
          </Button>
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
                onClick={() => onNavigateView('analysis_stats')}
                className="whitespace-nowrap shrink-0"
              >
                Statistical Analysis
              </Button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {periodAnomalyAlerts.length > 0 && (
        <div
          role="status"
          aria-label="Period-over-period anomaly alerts"
          className="bg-amber-50 border border-amber-300 rounded-md px-4 py-3 text-xs text-amber-950 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">
              Period-over-Period Shift Alert (&gt;50% deviation vs previous reporting period)
            </span>
            <button
              type="button"
              onClick={() => setPeriodAnomalyAlerts([])}
              className="text-[11px] font-medium text-amber-900 underline cursor-pointer whitespace-nowrap"
            >
              Dismiss All
            </button>
          </div>
          <div className="space-y-1.5">
            {periodAnomalyAlerts.map((alert) => (
              <div
                key={`${alert.indicatorId}__${alert.reportingPeriodId}`}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 bg-white/80 border border-amber-200 rounded px-2.5 py-1.5 tabular-nums"
              >
                <div>
                  <span className="font-semibold text-slate-900">{alert.indicatorName}:</span>{' '}
                  <span className="text-slate-800">{alert.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setPeriodAnomalyAlerts((prev) =>
                      prev.filter(
                        (x) =>
                          !(
                            x.indicatorId === alert.indicatorId &&
                            x.reportingPeriodId === alert.reportingPeriodId
                          )
                      )
                    )
                  }
                  className="text-[11px] text-amber-800 hover:underline cursor-pointer shrink-0 self-end sm:self-center"
                >
                  Dismiss
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter & Period Management Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter indicators..."
            className="border border-slate-300 rounded px-3 py-1.5 text-xs text-slate-900 w-56"
          />

          {periods.length >= 2 && (
            <div className="flex items-center gap-1.5 text-xs text-slate-600">
              <span>Compare:</span>
              <select
                value={periodAId}
                onChange={(e) => setPeriodAId(e.target.value)}
                className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <span>vs</span>
              <select
                value={periodBId}
                onChange={(e) => setPeriodBId(e.target.value)}
                className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
              >
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {statusFeedback && (
            <span className="text-xs text-emerald-700 font-medium">{statusFeedback}</span>
          )}
          {mappings.length > 0 && periods.length > 0 && canWrite && (
            <Button
              size="sm"
              variant="secondary"
              disabled={syncingSheets}
              onClick={handleSyncAllLinkedIndicators}
              className="whitespace-nowrap shrink-0"
            >
              {syncingSheets ? 'Syncing...' : 'Sync Linked Sheets'}
            </Button>
          )}
          {canManagePeriods && (
            <Button
              size="sm"
              variant="primary"
              leftIcon={<PlusIcon className="w-3.5 h-3.5" />}
              onClick={() => setShowAddPeriod((v) => !v)}
              className="whitespace-nowrap shrink-0"
            >
              Add Period
            </Button>
          )}
        </div>
      </div>

      {/* Add Period Form */}
      {showAddPeriod && canManagePeriods && (
        <form
          onSubmit={handleCreatePeriod}
          className="bg-white border border-slate-300 rounded-lg p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs font-medium text-slate-700 mb-1">Period Name *</label>
            <input
              type="text"
              required
              value={newPeriodName}
              onChange={(e) => setNewPeriodName(e.target.value)}
              placeholder="e.g., Q1 2026, Baseline, March"
              className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
            <input
              type="date"
              value={newPeriodStart}
              onChange={(e) => setNewPeriodStart(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
            <input
              type="date"
              value={newPeriodEnd}
              onChange={(e) => setNewPeriodEnd(e.target.value)}
              className="border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
            />
          </div>
          <Button type="submit" size="sm" variant="primary" disabled={savingPeriod}>
            {savingPeriod ? 'Adding...' : 'Save Period'}
          </Button>
        </form>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : projectIndicators.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-800">No indicators defined for this project yet</p>
          <p className="text-xs text-slate-500">Create indicators in Project Space or Logframe to start logging period results.</p>
          {onOpenAddIndicator && canManagePeriods && (
            <div className="pt-2">
              <Button size="sm" variant="primary" onClick={onOpenAddIndicator}>
                Add First Indicator
              </Button>
            </div>
          )}
        </div>
      ) : periods.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-800">No reporting periods created yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Add custom reporting periods such as Q1, Q2, Jan/Feb/Mar, or Baseline/Endline to enter values or link Data Sheets.
          </p>
          {canManagePeriods && (
            <div className="pt-2">
              <Button size="sm" variant="primary" onClick={() => setShowAddPeriod(true)}>
                Create First Reporting Period
              </Button>
            </div>
          )}
        </div>
      ) : subTab === 'grid' ? (
        /* PERIOD TRACKER SPREADSHEET GRID */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-slate-700 sticky left-0 bg-slate-50 z-10 min-w-[260px]">
                    Indicator &amp; Data Source
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap">Baseline</th>
                  <th className="px-3 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap">Target</th>
                  {periods.map((p) => (
                    <th key={p.id} className="px-3 py-2.5 text-left font-semibold text-slate-700 min-w-[220px]">
                      <div className="flex items-center justify-between gap-2">
                        <span>{p.name}</span>
                        {canManagePeriods && (
                          <button
                            type="button"
                            onClick={() => handleDeletePeriod(p)}
                            title={`Delete ${p.name}`}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <DeleteIcon className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </th>
                  ))}
                  {periodA && periodB && periodA.id !== periodB.id && (
                    <th className="px-3 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap min-w-[140px]">
                      Delta ({periodA.name} → {periodB.name})
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredIndicators.map((ind) => {
                  const mapping = mappingByIndicator.get(ind.id);
                  const linkedDataset = mapping ? datasetById.get(mapping.datasetId) : undefined;
                  const valA = periodA ? getEffectiveCellValue(ind.id, periodA.id) : null;
                  const valB = periodB ? getEffectiveCellValue(ind.id, periodB.id) : null;
                  const delta = computePeriodDelta(valA, valB);
                  const isLowerBetter =
                    ind.direction === 'decrease' || ind.directionality === 'lower_is_better';

                  const isFavorableDelta =
                    delta.absoluteDelta === null || delta.absoluteDelta === 0
                      ? null
                      : isLowerBetter
                      ? delta.absoluteDelta < 0
                      : delta.absoluteDelta > 0;

                  return (
                    <tr key={ind.id} className="hover:bg-slate-50/70 align-top">
                      <td className="px-4 py-2.5 sticky left-0 bg-white z-10 border-r border-slate-100 space-y-1">
                        <div className="font-medium text-slate-900">{ind.name}</div>
                        <div className="text-[11px] text-slate-500">
                          Unit: {ind.unit || ind.unitOfMeasure} · Goal:{' '}
                          {isLowerBetter ? 'Decrease' : ind.direction === 'maintain' ? 'Maintain' : 'Increase'}
                        </div>
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="text-slate-600">
                            {linkedDataset
                              ? `Auto: ${linkedDataset.name} (${AGGREGATION_LABELS[normalizeMappingConfig(mapping!.config).aggregationType]})`
                              : 'Manual Entry'}
                          </span>
                          {canWrite && datasets.length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleOpenLinkModal(ind)}
                              className="text-slate-800 underline hover:text-slate-950 font-medium cursor-pointer"
                            >
                              {linkedDataset ? 'Edit Sheet Link' : 'Link Data Sheet'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {ind.baselineValue !== undefined && ind.baselineValue !== '' ? ind.baselineValue : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {ind.targetValue}
                      </td>

                      {periods.map((p) => {
                        const cellKey = `${ind.id}__${p.id}`;
                        const entry = entryMap.get(cellKey);
                        const computed = computedValuesMap.get(cellKey);
                        const isLinked = Boolean(mapping && linkedDataset);
                        const effectiveVal = isLinked ? computed?.value ?? null : entry?.actualValue ?? null;
                        const effectiveStatus: IndicatorEntryStatus =
                          entry?.status ||
                          (effectiveVal !== null ? derivePeriodEntryStatus(ind, effectiveVal) : 'on_track');
                        const statusMeta = ENTRY_STATUS_META[effectiveStatus];
                        const hasNote = Boolean(entry?.qualitativeNote?.trim());

                        const cellAlert = periodAnomalyAlerts.find(
                          (a) => a.indicatorId === ind.id && a.reportingPeriodId === p.id
                        );

                        return (
                          <td
                            key={p.id}
                            className={`px-3 py-2 space-y-1.5 border-l border-slate-100 ${
                              cellAlert ? 'bg-amber-50/40' : ''
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              {isLinked ? (
                                <div
                                  className="w-24 bg-slate-50 border border-slate-200 rounded px-2 py-1 text-xs text-right font-mono tabular-nums font-semibold text-slate-900"
                                  title="Auto-computed from linked Data Sheet"
                                >
                                  {effectiveVal !== null ? Number(effectiveVal.toFixed(2)) : '—'}
                                </div>
                              ) : (
                                <input
                                  type="number"
                                  step="any"
                                  disabled={!canWrite}
                                  defaultValue={entry?.actualValue ?? ''}
                                  key={`${cellKey}_${entry?.actualValue ?? 'empty'}`}
                                  onBlur={(e) => {
                                    const raw = e.target.value;
                                    const parsed = raw.trim() === '' ? null : Number(raw);
                                    if (parsed !== (entry?.actualValue ?? null)) {
                                      upsertCell(ind, p.id, { actualValue: parsed });
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      (e.currentTarget as HTMLInputElement).blur();
                                    }
                                  }}
                                  placeholder="Value"
                                  className={`w-24 border rounded px-2 py-1 text-xs text-right font-mono tabular-nums text-slate-900 focus:outline-none focus:border-slate-500 ${
                                    cellAlert ? 'border-amber-400 bg-white' : 'border-slate-300'
                                  }`}
                                />
                              )}
                              <select
                                disabled={!canWrite}
                                value={effectiveStatus}
                                onChange={(e) =>
                                  upsertCell(ind, p.id, {
                                    actualValue: effectiveVal,
                                    status: e.target.value as IndicatorEntryStatus
                                  })
                                }
                                className={`border rounded px-1.5 py-1 text-[11px] font-medium ${statusMeta.className}`}
                              >
                                <option value="achieved">Achieved</option>
                                <option value="on_track">On Track</option>
                                <option value="at_risk">At Risk</option>
                                <option value="pivoted_stopped">Pivoted / Stopped</option>
                              </select>
                            </div>

                            {cellAlert && (
                              <div
                                title={cellAlert.message}
                                className="text-[10px] font-medium text-amber-800 tabular-nums"
                              >
                                Shift: {cellAlert.percentChange > 0 ? '+' : ''}
                                {cellAlert.percentChange.toFixed(1)}% vs {cellAlert.previousPeriodName}
                              </div>
                            )}

                            {isLinked && computed && (
                              <div className="text-[10px] text-slate-500 tabular-nums">
                                Sheet n={computed.nonBlankCount} · Blank: {computed.blankCount}
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingNoteTarget({
                                    indicatorId: ind.id,
                                    indicatorName: ind.name,
                                    periodId: p.id,
                                    periodName: p.name,
                                    note: entry?.qualitativeNote || ''
                                  })
                                }
                                className={`text-[11px] text-left truncate max-w-[185px] cursor-pointer ${
                                  hasNote ? 'text-slate-700 font-medium underline' : 'text-slate-400 hover:text-slate-700'
                                }`}
                                title={entry?.qualitativeNote || 'Add qualitative context or pivot note'}
                              >
                                {hasNote ? `Note: ${entry!.qualitativeNote}` : '+ Add note'}
                              </button>
                              {savingCellKey === cellKey && (
                                <span className="text-[10px] text-slate-400">Saving...</span>
                              )}
                            </div>
                          </td>
                        );
                      })}

                      {periodA && periodB && periodA.id !== periodB.id && (
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap border-l border-slate-100">
                          {delta.absoluteDelta === null ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <div>
                              <span
                                className={`font-semibold ${
                                  isFavorableDelta === true
                                    ? 'text-emerald-700'
                                    : isFavorableDelta === false
                                    ? 'text-rose-700'
                                    : 'text-slate-700'
                                }`}
                              >
                                {delta.absoluteDelta > 0
                                  ? `+${delta.absoluteDelta.toFixed(1)}`
                                  : delta.absoluteDelta.toFixed(1)}
                              </span>
                              {delta.percentDelta !== null && (
                                <div className="text-[11px] text-slate-500">
                                  ({delta.percentDelta > 0 ? `+${delta.percentDelta.toFixed(1)}%` : `${delta.percentDelta.toFixed(1)}%`})
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* PERIOD COMPARISON DASHBOARD */
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Achieved ({periodB?.name || 'Latest'})</div>
              <div className="text-2xl font-semibold text-emerald-700 mt-1">{comparisonSummary.achievedCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">On Track</div>
              <div className="text-2xl font-semibold text-sky-700 mt-1">{comparisonSummary.onTrackCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">At Risk</div>
              <div className="text-2xl font-semibold text-amber-700 mt-1">{comparisonSummary.atRiskCount}</div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-xs text-slate-500">Pivoted / Stopped</div>
              <div className="text-2xl font-semibold text-slate-700 mt-1">{comparisonSummary.pivotedCount}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredIndicators.map((ind) => {
              const eA = periodA ? entryMap.get(`${ind.id}__${periodA.id}`) : undefined;
              const eB = periodB ? entryMap.get(`${ind.id}__${periodB.id}`) : undefined;
              const valA = periodA ? getEffectiveCellValue(ind.id, periodA.id) : null;
              const valB = periodB ? getEffectiveCellValue(ind.id, periodB.id) : null;
              const delta = computePeriodDelta(valA, valB);
              const targetNum = parseNumericValue(ind.targetValue);
              const isLowerBetter =
                ind.direction === 'decrease' || ind.directionality === 'lower_is_better';

              const attainmentPct =
                valB !== null && targetNum !== null && targetNum > 0
                  ? Math.min(100, Math.max(0, isLowerBetter ? (targetNum / Math.max(valB, 0.0001)) * 100 : (valB / targetNum) * 100))
                  : 0;

              const effectiveStatusB =
                eB?.status || (valB !== null ? derivePeriodEntryStatus(ind, valB) : 'on_track');
              const statusMetaB = ENTRY_STATUS_META[effectiveStatusB];

              return (
                <div key={ind.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">{ind.name}</h4>
                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        Baseline: {ind.baselineValue ?? '—'} · Target: {ind.targetValue} {ind.unit || ind.unitOfMeasure}
                      </div>
                    </div>
                    {(eB || valB !== null) && (
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded border shrink-0 ${statusMetaB.className}`}>
                        {statusMetaB.label}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded p-2.5 tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">{periodA?.name || 'Period A'}</div>
                      <div className="text-base font-semibold text-slate-800">
                        {valA !== null ? Number(valA.toFixed(2)) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">{periodB?.name || 'Period B'}</div>
                      <div className="text-base font-semibold text-slate-900">
                        {valB !== null ? Number(valB.toFixed(2)) : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Change</div>
                      <div className="text-base font-semibold text-slate-900">
                        {delta.absoluteDelta !== null
                          ? `${delta.absoluteDelta > 0 ? '+' : ''}${delta.absoluteDelta.toFixed(1)}`
                          : '—'}
                        {delta.percentDelta !== null && (
                          <span className="text-[11px] font-normal text-slate-500 ml-1">
                            ({delta.percentDelta > 0 ? '+' : ''}{delta.percentDelta.toFixed(0)}%)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {eB?.status !== 'pivoted_stopped' && (
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 mb-1 tabular-nums">
                        <span>Target Attainment ({periodB?.name})</span>
                        <span>{attainmentPct.toFixed(0)}%</span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded overflow-hidden">
                        <div
                          className={`h-full ${
                            effectiveStatusB === 'achieved'
                              ? 'bg-emerald-600'
                              : effectiveStatusB === 'at_risk'
                              ? 'bg-amber-500'
                              : 'bg-sky-600'
                          }`}
                          style={{ width: `${attainmentPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {(eA?.qualitativeNote || eB?.qualitativeNote) && (
                    <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-2.5 space-y-1">
                      {eA?.qualitativeNote && (
                        <div>
                          <span className="font-semibold">{periodA?.name}:</span> {eA.qualitativeNote}
                        </div>
                      )}
                      {eB?.qualitativeNote && (
                        <div>
                          <span className="font-semibold">{periodB?.name}:</span> {eB.qualitativeNote}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Link Data Sheet Modal */}
      {linkingTarget && (
        <div className="fixed inset-0 bg-slate-900/45 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveIndicatorLink}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Link Indicator to Data Sheet</h3>
                <p className="text-xs text-slate-500 mt-0.5">{linkingTarget.indicator.name}</p>
              </div>
              {linkingTarget.existingMappingId && (
                <button
                  type="button"
                  onClick={handleUnlinkIndicator}
                  className="text-xs text-rose-600 hover:underline cursor-pointer"
                >
                  Switch to Manual Entry
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Data Sheet *</label>
                <select
                  required
                  value={linkingTarget.datasetId}
                  onChange={async (e) => {
                    const dsId = e.target.value;
                    const ds = datasetById.get(dsId);
                    if (dsId && !rowsByDataset[dsId]) {
                      const rRes = await mealApiClient.getDatasetRows(dsId);
                      if (rRes.success && rRes.data) {
                        setRowsByDataset((prev) => ({ ...prev, [dsId]: rRes.data! }));
                      }
                    }
                    setLinkingTarget((prev) =>
                      prev
                        ? {
                            ...prev,
                            datasetId: dsId,
                            config: {
                              ...prev.config,
                              targetColumn:
                                ds?.columnsSchema.find((c) => c.type === 'number' || c.type === 'formula')?.key ||
                                ds?.columnsSchema[0]?.key ||
                                '',
                              periodColumn: ''
                            }
                          }
                        : null
                    );
                  }}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Period Column (Optional)</label>
                <select
                  value={linkingTarget.config.periodColumn || ''}
                  onChange={(e) =>
                    setLinkingTarget((p) =>
                      p ? { ...p, config: { ...p.config, periodColumn: e.target.value } } : null
                    )
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">Use Sheet Row Period Tag</option>
                  {(modalDataset?.columnsSchema || []).map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Aggregation Type</label>
                <select
                  value={linkingTarget.config.aggregationType}
                  onChange={(e) =>
                    setLinkingTarget((p) =>
                      p
                        ? {
                            ...p,
                            config: {
                              ...p.config,
                              aggregationType: e.target.value as DatasetAggregationType
                            }
                          }
                        : null
                    )
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {Object.entries(AGGREGATION_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Column {linkingTarget.config.aggregationType === 'count' ? '(Optional)' : '*'}
                </label>
                <select
                  value={linkingTarget.config.targetColumn || ''}
                  onChange={(e) =>
                    setLinkingTarget((p) =>
                      p ? { ...p, config: { ...p.config, targetColumn: e.target.value } } : null
                    )
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">
                    {linkingTarget.config.aggregationType === 'count' ? 'All Rows' : 'Select column...'}
                  </option>
                  {(modalDataset?.columnsSchema || []).map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              {linkingTarget.config.aggregationType === 'pct_meeting_condition' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Condition Operator</label>
                    <select
                      value={linkingTarget.config.conditionOperator || '>='}
                      onChange={(e) =>
                        setLinkingTarget((p) =>
                          p
                            ? {
                                ...p,
                                config: {
                                  ...p.config,
                                  conditionOperator: e.target.value as DatasetConditionOperator
                                }
                              }
                            : null
                        )
                      }
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      <option value=">=">&ge;</option>
                      <option value=">">&gt;</option>
                      <option value="<=">&le;</option>
                      <option value="<">&lt;</option>
                      <option value="=">=</option>
                      <option value="!=">&ne;</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Condition Value *</label>
                    <input
                      type="text"
                      required
                      value={linkingTarget.config.conditionValue ?? ''}
                      onChange={(e) =>
                        setLinkingTarget((p) =>
                          p ? { ...p, config: { ...p.config, conditionValue: e.target.value } } : null
                        )
                      }
                      placeholder="e.g., 5 or Yes"
                      className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Blank / Null Handling</label>
                <select
                  value={linkingTarget.config.blankHandling || 'exclude'}
                  onChange={(e) =>
                    setLinkingTarget((p) =>
                      p
                        ? {
                            ...p,
                            config: {
                              ...p.config,
                              blankHandling: e.target.value as DatasetBlankHandling
                            }
                          }
                        : null
                    )
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="exclude">Exclude blank cells from denominator</option>
                  <option value="include_in_denominator">Include blank cells in denominator</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setLinkingTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={savingLink}>
                {savingLink ? 'Linking...' : 'Save & Compute Values'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Qualitative Note Modal Drawer */}
      {editingNoteTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-3 shadow-xl">
            <h3 className="text-sm font-semibold text-slate-900">
              Qualitative Context &amp; Pivot Note — {editingNoteTarget.periodName}
            </h3>
            <p className="text-xs text-slate-600">{editingNoteTarget.indicatorName}</p>
            <textarea
              rows={4}
              disabled={!canWrite}
              value={editingNoteTarget.note}
              onChange={(e) =>
                setEditingNoteTarget((prev) => (prev ? { ...prev, note: e.target.value } : null))
              }
              placeholder="Explain seasonal shifts, contextual drivers, or why an activity pivoted/stopped..."
              className="w-full border border-slate-300 rounded px-3 py-2 text-xs text-slate-900"
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setEditingNoteTarget(null)}>
                Cancel
              </Button>
              {canWrite && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={async () => {
                    const ind = projectIndicators.find((i) => i.id === editingNoteTarget.indicatorId);
                    if (ind) {
                      await upsertCell(ind, editingNoteTarget.periodId, {
                        qualitativeNote: editingNoteTarget.note
                      });
                    }
                    setEditingNoteTarget(null);
                  }}
                >
                  Save Note
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DataPeriodTrackingView;
