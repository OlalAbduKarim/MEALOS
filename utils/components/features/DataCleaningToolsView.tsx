import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DataPoint,
  DataQualityIssue,
  Dataset,
  DatasetAnomaly,
  DatasetRow,
  FeatureViewType,
  Indicator,
  IndicatorEntry,
  IndicatorPeriodAnomalyAlert,
  Project,
  ReportingPeriod
} from '../../types';
import Button from '../ui/Button';
import { ShieldCheckIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import {
  AnomalySuggestedFix,
  MissingCellFinding,
  buildAnomalyGuidance,
  checkIndicatorEntryPeriodDeviation,
  computeDatasetAnomalies,
  computeDatasetSidePanelStats,
  findMissingCellsInPopulatedRows,
  isBlankCell
} from '../../utils/datasetAnalytics';

interface DataCleaningToolsViewProps {
  activeProject: Project | null;
  projectIndicators?: Indicator[];
  allDataPoints?: DataPoint[];
  onUpdateDataPoint?: (dataPoint: DataPoint) => Promise<void> | void;
  onNavigateView?: (view: FeatureViewType | null) => void;
}

type CleaningSourceTab = 'sheets' | 'entries';
type SheetIssueCategoryFilter = 'all' | 'missing' | 'outlier' | 'mismatch' | 'duplicate';

interface UnifiedSheetCleaningItem {
  id: string;
  sourceKind: 'anomaly' | 'missing_cell';
  category: Exclude<SheetIssueCategoryFilter, 'all'>;
  severity: 'info' | 'warning' | 'critical';
  categoryLabel: string;
  locationLabel: string;
  rowId: string | null;
  rowIndex: number | null;
  columnKey: string;
  currentValueDisplay: string;
  whatDetected: string;
  recommendations: string[];
  suggestedFix?: AnomalySuggestedFix;
  rawAnomaly?: DatasetAnomaly;
  rawMissing?: MissingCellFinding;
}

export const DataCleaningToolsView: React.FC<DataCleaningToolsViewProps> = ({
  activeProject,
  projectIndicators = [],
  allDataPoints = [],
  onUpdateDataPoint,
  onNavigateView
}) => {
  const [sourceTab, setSourceTab] = useState<CleaningSourceTab>('sheets');
  const [categoryFilter, setCategoryFilter] = useState<SheetIssueCategoryFilter>('all');

  // Data Sheets state
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [anomalies, setAnomalies] = useState<DatasetAnomaly[]>([]);
  const [dismissedMissingIds, setDismissedMissingIds] = useState<string[]>([]);

  // Reporting Periods & Indicator Entries state
  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [entries, setEntries] = useState<IndicatorEntry[]>([]);

  // UI / Loading / Mutation state
  const [loadingDatasets, setLoadingDatasets] = useState(false);
  const [loadingSheetContent, setLoadingSheetContent] = useState(false);
  const [scanningSheet, setScanningSheet] = useState(false);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [bulkBusyAction, setBulkBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Sheet cell inline edit modal
  const [editingSheetItem, setEditingSheetItem] = useState<UnifiedSheetCleaningItem | null>(null);
  const [sheetEditVal, setSheetEditVal] = useState<string>('');
  const [savingSheetEdit, setSavingSheetEdit] = useState(false);

  // Legacy data_points Review & Clean modal state
  const [selectedIssue, setSelectedIssue] = useState<DataQualityIssue | null>(null);
  const [correctedVal, setCorrectedVal] = useState<string>('');
  const [correctionJustification, setCorrectionJustification] = useState<string>('');
  const [dismissedIssueIds, setDismissedIssueIds] = useState<string[]>([]);
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const canWrite = !accessControl.isReadOnly();

  const loadProjectSources = useCallback(async () => {
    if (!activeProject) return;
    setLoadingDatasets(true);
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
      if (dsList.length === 0 && (indIds.length > 0 || allDataPoints.length > 0)) {
        setSourceTab('entries');
      }
    } else if (dsRes.error) {
      setErrorMsg(dsRes.error);
    }

    if (perRes.success) setPeriods(perRes.data || []);
    if (entRes.success) setEntries(entRes.data || []);

    setLoadingDatasets(false);
  }, [activeProject, projectIndicators, allDataPoints.length]);

  useEffect(() => {
    loadProjectSources();
  }, [loadProjectSources]);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || null,
    [datasets, selectedDatasetId]
  );

  const loadSelectedSheetData = useCallback(
    async (datasetId: string, datasetObj?: Dataset | null) => {
      if (!datasetId) {
        setRows([]);
        setAnomalies([]);
        return;
      }
      setLoadingSheetContent(true);
      setErrorMsg(null);
      setDismissedMissingIds([]);

      const [rowsRes, anomRes] = await Promise.all([
        mealApiClient.getDatasetRows(datasetId),
        mealApiClient.getDatasetAnomalies(datasetId, 'open')
      ]);

      const loadedRows = rowsRes.success ? rowsRes.data || [] : [];
      if (rowsRes.success) {
        setRows(loadedRows);
      } else {
        setErrorMsg(rowsRes.error || 'Failed to load rows for this Data Sheet.');
      }

      if (anomRes.success) {
        const fetchedAnoms = anomRes.data || [];
        // If no persisted anomalies yet and sheet has rows, run a quick health scan or local check
        if (fetchedAnoms.length === 0 && loadedRows.length > 0 && datasetObj) {
          const checkRes = await mealApiClient.runDatasetHealthCheck(
            datasetId,
            loadedRows,
            datasetObj.columnsSchema
          );
          if (checkRes.success) {
            setAnomalies(checkRes.data || []);
          } else {
            const transient = computeDatasetAnomalies(
              datasetId,
              loadedRows,
              datasetObj.columnsSchema
            ).map((a, idx) => ({
              ...a,
              id: `local_anom_${idx}_${a.rowId || 'col'}_${a.columnKey}_${a.anomalyType}`
            }));
            setAnomalies(transient);
          }
        } else {
          setAnomalies(fetchedAnoms);
        }
      } else if (datasetObj && loadedRows.length > 0) {
        const transient = computeDatasetAnomalies(
          datasetId,
          loadedRows,
          datasetObj.columnsSchema
        ).map((a, idx) => ({
          ...a,
          id: `local_anom_${idx}_${a.rowId || 'col'}_${a.columnKey}_${a.anomalyType}`
        }));
        setAnomalies(transient);
      } else {
        setAnomalies([]);
      }

      setLoadingSheetContent(false);
    },
    []
  );

  useEffect(() => {
    if (!selectedDatasetId) {
      setRows([]);
      setAnomalies([]);
      return;
    }
    const dsObj = datasets.find((d) => d.id === selectedDatasetId) || null;
    loadSelectedSheetData(selectedDatasetId, dsObj);
  }, [selectedDatasetId, datasets, loadSelectedSheetData]);

  const handleRunSheetScan = async (silent = false, nextRowsOverride?: DatasetRow[]) => {
    if (!selectedDataset) return;
    setScanningSheet(true);
    if (!silent) {
      setErrorMsg(null);
      setNoticeMsg(null);
    }
    const targetRows = nextRowsOverride ?? rows;
    const res = await mealApiClient.runDatasetHealthCheck(
      selectedDataset.id,
      targetRows,
      selectedDataset.columnsSchema
    );
    setScanningSheet(false);
    if (res.success) {
      const nextAnoms = res.data || [];
      setAnomalies(nextAnoms);
      if (!silent) {
        setNoticeMsg(
          nextAnoms.length === 0
            ? `Quality scan complete on "${selectedDataset.name}": no statistical outliers, type mismatches, or duplicates found.`
            : `Quality scan complete: found ${nextAnoms.length} open anomaly flag(s) in "${selectedDataset.name}".`
        );
      }
    } else if (!silent) {
      setErrorMsg(res.error || 'Quality scan failed.');
    }
  };

  const openAnomalies = useMemo(
    () => anomalies.filter((a) => a.status === 'open'),
    [anomalies]
  );

  const missingCellFindings = useMemo(() => {
    if (!selectedDataset) return [];
    return findMissingCellsInPopulatedRows(
      selectedDataset.id,
      rows,
      selectedDataset.columnsSchema
    ).filter((f) => !dismissedMissingIds.includes(f.id));
  }, [selectedDataset, rows, dismissedMissingIds]);

  const sheetStats = useMemo(() => {
    if (!selectedDataset) return null;
    return computeDatasetSidePanelStats(rows, selectedDataset.columnsSchema, openAnomalies);
  }, [selectedDataset, rows, openAnomalies]);

  const rowIndexLookup = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((r, idx) => map.set(r.id, idx));
    return map;
  }, [rows]);

  // Unified Data Sheet cleaning queue
  const unifiedSheetItems = useMemo((): UnifiedSheetCleaningItem[] => {
    if (!selectedDataset) return [];
    const items: UnifiedSheetCleaningItem[] = [];

    for (const anom of openAnomalies) {
      const guidance = buildAnomalyGuidance(anom, rows, selectedDataset.columnsSchema);
      const rIdx = anom.rowId ? rowIndexLookup.get(anom.rowId) ?? null : null;
      const targetRow = anom.rowId ? rows.find((r) => r.id === anom.rowId) : undefined;
      const col = selectedDataset.columnsSchema.find((c) => c.key === anom.columnKey);

      const category: Exclude<SheetIssueCategoryFilter, 'all'> =
        anom.anomalyType === 'missing_spike'
          ? 'missing'
          : anom.anomalyType === 'outlier_mild' || anom.anomalyType === 'outlier_extreme'
          ? 'outlier'
          : anom.anomalyType === 'type_mismatch'
          ? 'mismatch'
          : 'duplicate';

      const currentVal =
        targetRow && anom.columnKey
          ? isBlankCell(targetRow.rowData?.[anom.columnKey])
            ? '(blank)'
            : String(targetRow.rowData?.[anom.columnKey])
          : anom.anomalyType === 'duplicate_row'
          ? 'Exact duplicate row'
          : 'Column-wide missingness';

      const locationLabel =
        rIdx !== null && anom.columnKey
          ? `Row ${rIdx + 1} · ${col?.label || anom.columnKey}`
          : rIdx !== null
          ? `Row ${rIdx + 1}`
          : `Column: ${col?.label || anom.columnKey}`;

      items.push({
        id: anom.id,
        sourceKind: 'anomaly',
        category,
        severity: anom.severity,
        categoryLabel: guidance.categoryLabel,
        locationLabel,
        rowId: anom.rowId,
        rowIndex: rIdx,
        columnKey: anom.columnKey,
        currentValueDisplay: currentVal,
        whatDetected: guidance.whatDetected,
        recommendations: guidance.recommendations,
        suggestedFix: guidance.suggestedFix,
        rawAnomaly: anom
      });
    }

    for (const mf of missingCellFindings) {
      items.push({
        id: mf.id,
        sourceKind: 'missing_cell',
        category: 'missing',
        severity: 'info',
        categoryLabel: 'Missing Value (Blank Cell)',
        locationLabel: `Row ${mf.rowIndex + 1} · ${mf.columnLabel}`,
        rowId: mf.rowId,
        rowIndex: mf.rowIndex,
        columnKey: mf.columnKey,
        currentValueDisplay: '(blank)',
        whatDetected: mf.message,
        recommendations: mf.recommendations,
        suggestedFix: mf.suggestedFix,
        rawMissing: mf
      });
    }

    // Sort critical -> warning -> info, then by row index
    const sevWeight: Record<'critical' | 'warning' | 'info', number> = {
      critical: 0,
      warning: 1,
      info: 2
    };
    return items.sort((a, b) => {
      const sDiff = sevWeight[a.severity] - sevWeight[b.severity];
      if (sDiff !== 0) return sDiff;
      return (a.rowIndex ?? -1) - (b.rowIndex ?? -1);
    });
  }, [selectedDataset, openAnomalies, missingCellFindings, rows, rowIndexLookup]);

  const filteredSheetItems = useMemo(() => {
    if (categoryFilter === 'all') return unifiedSheetItems;
    return unifiedSheetItems.filter((item) => item.category === categoryFilter);
  }, [unifiedSheetItems, categoryFilter]);

  const categoryCounts = useMemo(() => {
    return {
      all: unifiedSheetItems.length,
      missing: unifiedSheetItems.filter((i) => i.category === 'missing').length,
      outlier: unifiedSheetItems.filter((i) => i.category === 'outlier').length,
      mismatch: unifiedSheetItems.filter((i) => i.category === 'mismatch').length,
      duplicate: unifiedSheetItems.filter((i) => i.category === 'duplicate').length
    };
  }, [unifiedSheetItems]);

  // Execute one-click fix on a sheet cleaning item
  const handleApplySheetFix = async (item: UnifiedSheetCleaningItem) => {
    if (!selectedDataset || !canWrite || !item.suggestedFix || busyItemId) return;
    setBusyItemId(item.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    const fix = item.suggestedFix;

    try {
      if (fix.kind === 'delete_row' && item.rowId) {
        const res = await mealApiClient.deleteDatasetRow(item.rowId);
        if (!res.success) {
          setErrorMsg(res.error || 'Failed to delete duplicate row.');
          return;
        }
        const nextRows = rows.filter((r) => r.id !== item.rowId);
        setRows(nextRows);
        setNoticeMsg(`Deleted ${item.locationLabel}.`);
        await handleRunSheetScan(true, nextRows);
        return;
      }

      if ((fix.kind === 'replace_value' || fix.kind === 'clear_blank') && item.rowId && item.columnKey) {
        const targetRow = rows.find((r) => r.id === item.rowId);
        if (!targetRow) return;
        const nextRowData = { ...targetRow.rowData, [item.columnKey]: fix.value ?? '' };
        const res = await mealApiClient.saveDatasetRow({
          id: targetRow.id,
          datasetId: targetRow.datasetId,
          reportingPeriodId: targetRow.reportingPeriodId,
          rowData: nextRowData
        });
        if (!res.success) {
          setErrorMsg(res.error || 'Failed to save cleaned value.');
          return;
        }
        const nextRows = rows.map((r) =>
          r.id === targetRow.id ? { ...r, rowData: nextRowData } : r
        );
        setRows(nextRows);
        setNoticeMsg(
          fix.kind === 'clear_blank'
            ? `Cleared invalid entry at ${item.locationLabel}.`
            : `Updated ${item.locationLabel} to "${fix.value}".`
        );
        await handleRunSheetScan(true, nextRows);
        return;
      }

      if (fix.kind === 'fill_column_blanks' && item.columnKey && fix.value !== undefined) {
        const blankRows = rows.filter((r) => isBlankCell(r.rowData?.[item.columnKey]));
        const updatedMap = new Map<string, Record<string, any>>();
        for (const r of blankRows) {
          const nextData = { ...r.rowData, [item.columnKey]: fix.value };
          const res = await mealApiClient.saveDatasetRow({
            id: r.id,
            datasetId: r.datasetId,
            reportingPeriodId: r.reportingPeriodId,
            rowData: nextData
          });
          if (!res.success) {
            setErrorMsg(res.error || 'Failed while filling missing values.');
            return;
          }
          updatedMap.set(r.id, nextData);
        }
        const nextRows = rows.map((r) =>
          updatedMap.has(r.id) ? { ...r, rowData: updatedMap.get(r.id)! } : r
        );
        setRows(nextRows);
        setNoticeMsg(
          `Filled ${blankRows.length} blank cell(s) in "${item.columnKey}" with "${fix.value}".`
        );
        await handleRunSheetScan(true, nextRows);
      }
    } finally {
      setBusyItemId(null);
    }
  };

  const handleIgnoreOrDismissSheetItem = async (item: UnifiedSheetCleaningItem) => {
    if (busyItemId) return;
    if (item.sourceKind === 'missing_cell') {
      setDismissedMissingIds((prev) => [...prev, item.id]);
      setNoticeMsg(`Kept ${item.locationLabel} as intentionally blank for this review.`);
      return;
    }
    if (!item.rawAnomaly) return;
    setBusyItemId(item.id);
    const res = await mealApiClient.updateDatasetAnomalyStatus(
      item.rawAnomaly.id,
      'verified_ignored'
    );
    setBusyItemId(null);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to mark anomaly as verified.');
      return;
    }
    setAnomalies((prev) => prev.filter((a) => a.id !== item.rawAnomaly!.id));
    setNoticeMsg(`Marked ${item.locationLabel} as valid and ignored.`);
  };

  const handleSaveSheetEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDataset || !editingSheetItem || !editingSheetItem.rowId || !editingSheetItem.columnKey) {
      return;
    }
    const targetRow = rows.find((r) => r.id === editingSheetItem.rowId);
    if (!targetRow) return;

    setSavingSheetEdit(true);
    setErrorMsg(null);
    const nextRowData = { ...targetRow.rowData, [editingSheetItem.columnKey]: sheetEditVal };
    const res = await mealApiClient.saveDatasetRow({
      id: targetRow.id,
      datasetId: targetRow.datasetId,
      reportingPeriodId: targetRow.reportingPeriodId,
      rowData: nextRowData
    });
    setSavingSheetEdit(false);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to save corrected cell value.');
      return;
    }
    const nextRows = rows.map((r) =>
      r.id === targetRow.id ? { ...r, rowData: nextRowData } : r
    );
    setRows(nextRows);
    const savedLoc = editingSheetItem.locationLabel;
    setEditingSheetItem(null);
    setNoticeMsg(`Updated ${savedLoc} to "${sheetEditVal || '(blank)'}".`);
    await handleRunSheetScan(true, nextRows);
  };

  // Bulk cleaning actions
  const duplicateRowIds = useMemo(
    () =>
      Array.from(
        new Set(
          openAnomalies
            .filter((a) => a.anomalyType === 'duplicate_row' && a.rowId)
            .map((a) => a.rowId!)
        )
      ),
    [openAnomalies]
  );

  const mismatchCells = useMemo(
    () =>
      openAnomalies.filter(
        (a) => a.anomalyType === 'type_mismatch' && a.rowId && a.columnKey
      ),
    [openAnomalies]
  );

  const fillableMissingCells = useMemo(
    () => missingCellFindings.filter((f) => Boolean(f.suggestedFix?.value)),
    [missingCellFindings]
  );

  const handleBulkDeleteDuplicates = async () => {
    if (!selectedDataset || !canWrite || duplicateRowIds.length === 0 || bulkBusyAction) return;
    setBulkBusyAction('duplicates');
    setErrorMsg(null);
    const deletedIds = new Set<string>();
    for (const rid of duplicateRowIds) {
      const res = await mealApiClient.deleteDatasetRow(rid);
      if (!res.success) {
        setErrorMsg(res.error || 'Failed while removing duplicate rows.');
        setBulkBusyAction(null);
        return;
      }
      deletedIds.add(rid);
    }
    const nextRows = rows.filter((r) => !deletedIds.has(r.id));
    setRows(nextRows);
    setNoticeMsg(`Removed ${deletedIds.size} exact duplicate row(s).`);
    setBulkBusyAction(null);
    await handleRunSheetScan(true, nextRows);
  };

  const handleBulkClearMismatches = async () => {
    if (!selectedDataset || !canWrite || mismatchCells.length === 0 || bulkBusyAction) return;
    setBulkBusyAction('mismatches');
    setErrorMsg(null);

    const patchesByRow = new Map<string, Record<string, any>>();
    for (const a of mismatchCells) {
      const baseRow = patchesByRow.get(a.rowId!) || rows.find((r) => r.id === a.rowId!)?.rowData;
      if (!baseRow) continue;
      patchesByRow.set(a.rowId!, { ...baseRow, [a.columnKey]: '' });
    }

    for (const [rid, nextData] of patchesByRow.entries()) {
      const orig = rows.find((r) => r.id === rid);
      if (!orig) continue;
      const res = await mealApiClient.saveDatasetRow({
        id: orig.id,
        datasetId: orig.datasetId,
        reportingPeriodId: orig.reportingPeriodId,
        rowData: nextData
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Failed while clearing invalid cell types.');
        setBulkBusyAction(null);
        return;
      }
    }

    const nextRows = rows.map((r) =>
      patchesByRow.has(r.id) ? { ...r, rowData: patchesByRow.get(r.id)! } : r
    );
    setRows(nextRows);
    setNoticeMsg(`Cleared ${mismatchCells.length} invalid type cell(s) to blank.`);
    setBulkBusyAction(null);
    await handleRunSheetScan(true, nextRows);
  };

  const handleBulkFillMissingCells = async () => {
    if (!selectedDataset || !canWrite || fillableMissingCells.length === 0 || bulkBusyAction) return;
    setBulkBusyAction('missing');
    setErrorMsg(null);

    const patchesByRow = new Map<string, Record<string, any>>();
    for (const f of fillableMissingCells) {
      const baseRow = patchesByRow.get(f.rowId) || rows.find((r) => r.id === f.rowId)?.rowData;
      if (!baseRow || !f.suggestedFix?.value) continue;
      patchesByRow.set(f.rowId, { ...baseRow, [f.columnKey]: f.suggestedFix.value });
    }

    for (const [rid, nextData] of patchesByRow.entries()) {
      const orig = rows.find((r) => r.id === rid);
      if (!orig) continue;
      const res = await mealApiClient.saveDatasetRow({
        id: orig.id,
        datasetId: orig.datasetId,
        reportingPeriodId: orig.reportingPeriodId,
        rowData: nextData
      });
      if (!res.success) {
        setErrorMsg(res.error || 'Failed while filling missing cells.');
        setBulkBusyAction(null);
        return;
      }
    }

    const nextRows = rows.map((r) =>
      patchesByRow.has(r.id) ? { ...r, rowData: patchesByRow.get(r.id)! } : r
    );
    setRows(nextRows);
    setNoticeMsg(
      `Imputed ${fillableMissingCells.length} missing cell(s) using column median / most common category.`
    );
    setBulkBusyAction(null);
    await handleRunSheetScan(true, nextRows);
  };

  // Period-over-Period Indicator Shift Alerts (> ±50%)
  const periodShiftAlerts = useMemo((): IndicatorPeriodAnomalyAlert[] => {
    if (periods.length < 2 || entries.length === 0) return [];
    const alerts: IndicatorPeriodAnomalyAlert[] = [];
    for (const ind of projectIndicators) {
      for (const period of periods) {
        const entry = entries.find(
          (e) => e.indicatorId === ind.id && e.reportingPeriodId === period.id
        );
        if (!entry || entry.actualValue === null) continue;
        const alert = checkIndicatorEntryPeriodDeviation(
          ind,
          period,
          entry.actualValue,
          periods,
          entries
        );
        if (alert) alerts.push(alert);
      }
    }
    return alerts;
  }, [periods, entries, projectIndicators]);

  // Legacy data_points checks
  const projectPoints = useMemo(() => {
    if (!activeProject) return [];
    const indIds = new Set(projectIndicators.map((i) => i.id));
    return allDataPoints.filter((dp) => indIds.has(dp.indicatorId));
  }, [activeProject, projectIndicators, allDataPoints]);

  const qualityIssues = useMemo((): DataQualityIssue[] => {
    if (!activeProject || projectPoints.length === 0) return [];
    const issues: DataQualityIssue[] = [];
    const byIndicator: Record<string, DataPoint[]> = {};
    projectPoints.forEach((p) => {
      if (!byIndicator[p.indicatorId]) byIndicator[p.indicatorId] = [];
      byIndicator[p.indicatorId].push(p);
    });

    Object.entries(byIndicator).forEach(([indId, points]) => {
      const indicator = projectIndicators.find((i) => i.id === indId);
      const numValues = points
        .map((p) =>
          typeof p.actualValue === 'number' ? p.actualValue : parseFloat(String(p.actualValue))
        )
        .filter((v) => !isNaN(v));

      if (numValues.length >= 3) {
        const mean = numValues.reduce((a, b) => a + b, 0) / numValues.length;
        const variance =
          numValues.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / numValues.length;
        const stdDev = Math.sqrt(variance);
        if (stdDev > 0) {
          points.forEach((p) => {
            const v =
              typeof p.actualValue === 'number' ? p.actualValue : parseFloat(String(p.actualValue));
            if (!isNaN(v)) {
              const zScore = Math.abs((v - mean) / stdDev);
              if (zScore >= 2.2) {
                issues.push({
                  id: `dqa_outlier_${p.id}`,
                  recordId: p.id,
                  indicatorId: indId,
                  field: 'actualValue',
                  value: v,
                  severity: 'warning',
                  checkType: 'outlier',
                  message: `Value ${v} deviates significantly from mean (${mean.toFixed(1)} ± ${stdDev.toFixed(1)}, Z=${zScore.toFixed(2)})`,
                  status: 'flagged',
                  timestamp: new Date().toISOString()
                });
              }
            }
          });
        }
      }

      const dateMap: Record<string, DataPoint[]> = {};
      points.forEach((p) => {
        if (!dateMap[p.collectionDate]) dateMap[p.collectionDate] = [];
        dateMap[p.collectionDate].push(p);
      });
      Object.entries(dateMap).forEach(([dateStr, datePoints]) => {
        if (datePoints.length > 1) {
          datePoints.slice(1).forEach((p) => {
            issues.push({
              id: `dqa_dup_${p.id}`,
              recordId: p.id,
              indicatorId: indId,
              field: 'collectionDate',
              value: dateStr,
              severity: 'error',
              checkType: 'duplicate',
              message: `Duplicate entry: multiple submissions found for ${indicator?.name || indId} on ${dateStr}`,
              status: 'flagged',
              timestamp: new Date().toISOString()
            });
          });
        }
      });

      points.forEach((p) => {
        const v =
          typeof p.actualValue === 'number' ? p.actualValue : parseFloat(String(p.actualValue));
        if (indicator?.dataType === 'Percentage' && (v < 0 || v > 100)) {
          issues.push({
            id: `dqa_range_${p.id}`,
            recordId: p.id,
            indicatorId: indId,
            field: 'actualValue',
            value: v,
            severity: 'error',
            checkType: 'range',
            message: `Percentage value ${v}% falls outside 0% - 100% boundary`,
            status: 'flagged',
            timestamp: new Date().toISOString()
          });
        }
        if (indicator?.maxValue !== undefined && v > indicator.maxValue) {
          issues.push({
            id: `dqa_max_${p.id}`,
            recordId: p.id,
            indicatorId: indId,
            field: 'actualValue',
            value: v,
            severity: 'warning',
            checkType: 'range',
            message: `Value ${v} exceeds indicator specified maximum bound (${indicator.maxValue})`,
            status: 'flagged',
            timestamp: new Date().toISOString()
          });
        }
      });
    });

    return issues.filter((iss) => !dismissedIssueIds.includes(iss.id));
  }, [activeProject, projectPoints, projectIndicators, dismissedIssueIds]);

  const handleResolveIssue = async (issue: DataQualityIssue, action: 'correct' | 'dismiss') => {
    const currentUser = accessControl.getCurrentUser();
    const orgId = activeProject?.organisationId || currentUser.organisationId || '';

    if (action === 'correct') {
      if (!correctedVal.trim() || !correctionJustification.trim()) {
        setModalError('Please provide the corrected value and an audit justification.');
        return;
      }
      setModalError(null);
      setIsSaving(true);
      try {
        const dp = projectPoints.find((p) => p.id === issue.recordId);
        if (dp && onUpdateDataPoint) {
          const num = parseFloat(correctedVal);
          const finalVal = !isNaN(num) ? num : correctedVal;
          await onUpdateDataPoint({
            ...dp,
            actualValue: finalVal,
            notes: `${dp.notes || ''} [DQA Cleaned: was ${dp.actualValue}, Reason: ${correctionJustification}]`.trim()
          });
        }
        await mealApiClient.saveDataQualityAssessment({
          id: issue.id,
          projectId: activeProject?.id || '',
          indicatorId: issue.indicatorId,
          dataPointId: issue.recordId,
          checkType: issue.checkType,
          severity: issue.severity,
          status: 'corrected',
          findings: issue.message,
          resolutionNotes: `Corrected from "${issue.value}" to "${correctedVal}". Justification: ${correctionJustification}`,
          reviewedBy: currentUser.name,
          reviewedAt: new Date().toISOString()
        });
        await mealApiClient.logAudit({
          organisationId: orgId,
          projectId: activeProject?.id,
          actorName: currentUser.name,
          actorRole: currentUser.role,
          action: 'DQA Observation Cleaned',
          entityType: 'DataPoint',
          entityId: issue.recordId,
          details: `Corrected from "${issue.value}" to "${correctedVal}". Justification: ${correctionJustification}`
        });
      } catch (e: any) {
        setModalError(e.message || 'Failed to save corrected observation.');
        setIsSaving(false);
        return;
      } finally {
        setIsSaving(false);
      }
    } else {
      await mealApiClient.saveDataQualityAssessment({
        id: issue.id,
        projectId: activeProject?.id || '',
        indicatorId: issue.indicatorId,
        dataPointId: issue.recordId,
        checkType: issue.checkType,
        severity: issue.severity,
        status: 'dismissed',
        findings: issue.message,
        resolutionNotes: `Dismissed as acceptable outlier by ${currentUser.name}`,
        reviewedBy: currentUser.name,
        reviewedAt: new Date().toISOString()
      });
    }

    setDismissedIssueIds((prev) => [...prev, issue.id]);
    setSelectedIssue(null);
    setCorrectedVal('');
    setCorrectionJustification('');
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-slate-200 m-6">
        <p className="text-sm text-slate-600">Select an active project to open Data Cleaning.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="p-2 rounded border border-slate-200 bg-slate-50 text-slate-800 shrink-0">
            <ShieldCheckIcon className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Data Cleaning &amp; Quality Audit</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Inspect missing values, statistical outliers, invalid cell types, duplicate records, and period shifts across your project data—with recommended fixes.
            </p>
          </div>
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
                Open Data Sheets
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
              onClick={() => setSourceTab('sheets')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap tabular-nums ${
                sourceTab === 'sheets'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Sheets ({datasets.length})
            </button>
            <button
              type="button"
              onClick={() => setSourceTab('entries')}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap tabular-nums ${
                sourceTab === 'entries'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Period &amp; Indicator Entries ({periodShiftAlerts.length + qualityIssues.length})
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline text-[11px] cursor-pointer whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}
      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{noticeMsg}</span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="underline text-[11px] cursor-pointer whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: DATA SHEETS CLEANING */}
      {sourceTab === 'sheets' && (
        <>
          {loadingDatasets ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
              <div className="h-9 bg-slate-100 rounded animate-pulse" />
              <div className="h-9 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : datasets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800">No Data Sheets in this project yet</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Upload a CSV/Excel file or create a Data Sheet first, then return here to inspect missing cells, outliers, type errors, and duplicates.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {onNavigateView && (
                  <Button size="sm" variant="primary" onClick={() => onNavigateView('datasets_workspace')}>
                    Go to Data Sheets
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => setSourceTab('entries')}>
                  Inspect Period &amp; Indicator Entries
                </Button>
              </div>
            </div>
          ) : selectedDataset ? (
            <div className="space-y-4">
              {/* Sheet Selector & Scan Toolbar */}
              <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="text-xs font-medium text-slate-600">Inspect Data Sheet:</label>
                  <select
                    value={selectedDatasetId}
                    onChange={(e) => setSelectedDatasetId(e.target.value)}
                    className="border border-slate-300 rounded px-3 py-1.5 text-xs font-semibold text-slate-900 bg-white"
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {rows.length} rows · {selectedDataset.columnsSchema.length} columns
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={scanningSheet || loadingSheetContent || rows.length === 0}
                    onClick={() => handleRunSheetScan(false)}
                    className="whitespace-nowrap shrink-0"
                  >
                    {scanningSheet ? 'Scanning...' : 'Run Quality Scan'}
                  </Button>
                </div>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 tabular-nums">
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Rows Inspected</div>
                  <div className="text-xl font-semibold text-slate-900 mt-1">{rows.length}</div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Completeness</div>
                  <div className="text-xl font-semibold text-slate-900 mt-1">
                    {sheetStats ? `${sheetStats.overview.completenessPct.toFixed(1)}%` : '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Missing Values</div>
                  <div
                    className={`text-xl font-semibold mt-1 ${
                      categoryCounts.missing > 0 ? 'text-sky-700' : 'text-slate-900'
                    }`}
                  >
                    {categoryCounts.missing}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Outliers (IQR)</div>
                  <div
                    className={`text-xl font-semibold mt-1 ${
                      categoryCounts.outlier > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {categoryCounts.outlier}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Type Mismatches</div>
                  <div
                    className={`text-xl font-semibold mt-1 ${
                      categoryCounts.mismatch > 0 ? 'text-rose-700' : 'text-slate-900'
                    }`}
                  >
                    {categoryCounts.mismatch}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3.5">
                  <div className="text-[11px] font-medium text-slate-500">Duplicate Rows</div>
                  <div
                    className={`text-xl font-semibold mt-1 ${
                      categoryCounts.duplicate > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {categoryCounts.duplicate}
                  </div>
                </div>
              </div>

              {/* Filter Tabs + Quick Bulk Clean Actions */}
              <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                  {(
                    [
                      { id: 'all', label: 'All Issues', count: categoryCounts.all },
                      { id: 'missing', label: 'Missing Values', count: categoryCounts.missing },
                      { id: 'outlier', label: 'Outliers', count: categoryCounts.outlier },
                      { id: 'mismatch', label: 'Type Mismatches', count: categoryCounts.mismatch },
                      { id: 'duplicate', label: 'Duplicates', count: categoryCounts.duplicate }
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategoryFilter(tab.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                        categoryFilter === tab.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  ))}
                </div>

                {canWrite &&
                  (duplicateRowIds.length > 0 ||
                    mismatchCells.length > 0 ||
                    fillableMissingCells.length > 0) && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {duplicateRowIds.length > 0 && (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={bulkBusyAction !== null}
                          onClick={handleBulkDeleteDuplicates}
                          className="whitespace-nowrap shrink-0"
                        >
                          {bulkBusyAction === 'duplicates'
                            ? 'Removing...'
                            : `Delete Duplicates (${duplicateRowIds.length})`}
                        </Button>
                      )}
                      {mismatchCells.length > 0 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={bulkBusyAction !== null}
                          onClick={handleBulkClearMismatches}
                          className="whitespace-nowrap shrink-0"
                        >
                          {bulkBusyAction === 'mismatches'
                            ? 'Clearing...'
                            : `Clear Invalid Types (${mismatchCells.length})`}
                        </Button>
                      )}
                      {fillableMissingCells.length > 0 && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={bulkBusyAction !== null}
                          onClick={handleBulkFillMissingCells}
                          className="whitespace-nowrap shrink-0"
                        >
                          {bulkBusyAction === 'missing'
                            ? 'Imputing...'
                            : `Fill Missing with Median/Mode (${fillableMissingCells.length})`}
                        </Button>
                      )}
                    </div>
                  )}
              </div>

              {/* Cleaning Queue List */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Detected Issues &amp; Cleaning Recommendations ({filteredSheetItems.length})
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Every change saves directly to Supabase and updates sheet health checks.
                  </span>
                </div>

                {loadingSheetContent ? (
                  <div className="p-6 space-y-2">
                    <div className="h-12 bg-slate-100 rounded animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded animate-pulse" />
                    <div className="h-12 bg-slate-100 rounded animate-pulse" />
                  </div>
                ) : rows.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <p className="text-sm font-semibold text-slate-800">
                      This Data Sheet has 0 rows yet
                    </p>
                    <p className="text-xs text-slate-500">
                      Add rows or import a CSV/Excel spreadsheet in Data Sheets to run cleaning checks.
                    </p>
                  </div>
                ) : filteredSheetItems.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <ShieldCheckIcon className="w-10 h-10 text-emerald-600 mx-auto" />
                    <p className="text-sm font-semibold text-slate-900">
                      {categoryFilter === 'all'
                        ? 'No cleaning issues found in this Data Sheet'
                        : `No ${categoryFilter} issues found in this Data Sheet`}
                    </p>
                    <p className="text-xs text-slate-500">
                      All inspected records pass completeness, data-type, outlier, and uniqueness checks.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {filteredSheetItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 hover:bg-slate-50/60"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold uppercase tracking-wide text-[11px] ${
                                item.severity === 'critical'
                                  ? 'text-rose-700'
                                  : item.severity === 'warning'
                                  ? 'text-amber-700'
                                  : 'text-sky-700'
                              }`}
                            >
                              {item.severity}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-semibold text-slate-900">
                              {item.categoryLabel}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                              {item.locationLabel}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-[11px] text-slate-600">
                              Value:{' '}
                              <code className="font-mono font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
                                {item.currentValueDisplay}
                              </code>
                            </span>
                          </div>

                          <p className="text-xs text-slate-800">{item.whatDetected}</p>

                          <div className="pt-0.5">
                            <span className="text-[11px] font-semibold text-slate-600">
                              Recommended Actions:
                            </span>
                            <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5 mt-0.5">
                              {item.recommendations.map((rec, idx) => (
                                <li key={idx}>{rec}</li>
                              ))}
                            </ul>
                          </div>
                        </div>

                        {canWrite && (
                          <div className="flex flex-wrap lg:flex-col items-stretch lg:items-end gap-1.5 shrink-0">
                            {item.rowId && item.columnKey && (
                              <button
                                type="button"
                                onClick={() => {
                                  const rawRow = rows.find((r) => r.id === item.rowId);
                                  const rawVal = rawRow?.rowData?.[item.columnKey] ?? '';
                                  setEditingSheetItem(item);
                                  setSheetEditVal(String(rawVal));
                                }}
                                className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded bg-white text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                              >
                                Edit Value
                              </button>
                            )}
                            {item.suggestedFix && (
                              <button
                                type="button"
                                disabled={busyItemId === item.id}
                                onClick={() => handleApplySheetFix(item)}
                                className="px-2.5 py-1.5 text-xs font-medium border border-emerald-700 rounded bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                              >
                                {busyItemId === item.id ? 'Applying...' : item.suggestedFix.label}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyItemId === item.id}
                              onClick={() => handleIgnoreOrDismissSheetItem(item)}
                              className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded bg-slate-900 text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                            >
                              {item.sourceKind === 'missing_cell'
                                ? 'Keep Blank'
                                : 'Ignore (Data is valid)'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* TAB 2: PERIOD & INDICATOR ENTRIES */}
      {sourceTab === 'entries' && (
        <div className="space-y-4">
          {/* Period-over-Period Shift Flags (> ±50%) */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Period-over-Period Shift Alerts (&gt; ±50% Change) ({periodShiftAlerts.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Automatically flags large period-to-period swings in indicator entries so teams can verify before reporting.
                </p>
              </div>
              {onNavigateView && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onNavigateView('data_period_tracking')}
                  className="whitespace-nowrap shrink-0"
                >
                  Open Period Tracker
                </Button>
              )}
            </div>

            {periodShiftAlerts.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                No &gt; ±50% period-over-period shifts detected across reporting period entries.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {periodShiftAlerts.map((alert) => (
                  <div
                    key={`${alert.indicatorId}_${alert.reportingPeriodId}`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-slate-900">
                        {alert.indicatorName} — {alert.reportingPeriodName}
                      </div>
                      <p className="text-xs text-amber-800">{alert.message}</p>
                      <p className="text-[11px] text-slate-600">
                        Recommended Action: Confirm whether this swing reflects real program scale-up/drop or a data entry unit error in Period Tracker.
                      </p>
                    </div>
                    {onNavigateView && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => onNavigateView('data_period_tracking')}
                        className="whitespace-nowrap shrink-0"
                      >
                        Review in Period Tracker
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Legacy Indicator DataPoints Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Indicator Submission Quality Checks ({qualityIssues.length})
              </h3>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {projectPoints.length} submission point(s) checked across {projectIndicators.length} indicator(s)
              </span>
            </div>

            {qualityIssues.length === 0 ? (
              <div className="p-8 text-center">
                <ShieldCheckIcon className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-800">
                  No submission anomalies detected
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  All indicator submission points pass Z-score, duplicate date, and range checks.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4">Severity</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Indicator</th>
                      <th className="py-2.5 px-4">Observed Value</th>
                      <th className="py-2.5 px-4">Finding</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {qualityIssues.map((issue) => {
                      const indicator = projectIndicators.find((i) => i.id === issue.indicatorId);
                      return (
                        <tr key={issue.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-semibold uppercase text-[11px]">
                            <span
                              className={
                                issue.severity === 'error' ? 'text-rose-700' : 'text-amber-700'
                              }
                            >
                              {issue.severity}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-800 capitalize">
                            {issue.checkType}
                          </td>
                          <td className="py-3 px-4 text-slate-800 font-medium">
                            {indicator?.name || 'Indicator'}
                          </td>
                          <td className="py-3 px-4 font-mono font-semibold text-slate-900 tabular-nums">
                            {String(issue.value)}
                          </td>
                          <td className="py-3 px-4 text-slate-600">{issue.message}</td>
                          <td className="py-3 px-4 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setSelectedIssue(issue);
                                setCorrectedVal(String(issue.value));
                                setCorrectionJustification('');
                              }}
                              className="whitespace-nowrap shrink-0"
                            >
                              Review &amp; Clean
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Edit Sheet Cell Value */}
      {editingSheetItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSheetEdit}
            className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h4 className="text-sm font-semibold text-slate-900">
                Clean Cell Value — {editingSheetItem.locationLabel}
              </h4>
              <button
                type="button"
                onClick={() => setEditingSheetItem(null)}
                className="text-xs text-slate-500 hover:text-slate-900 underline cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs space-y-1">
              <div className="font-semibold text-slate-900">{editingSheetItem.categoryLabel}</div>
              <p className="text-slate-700">{editingSheetItem.whatDetected}</p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Cell Value (leave blank to clear)
              </label>
              <input
                type="text"
                autoFocus
                value={sheetEditVal}
                onChange={(e) => setSheetEditVal(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setEditingSheetItem(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={savingSheetEdit}>
                {savingSheetEdit ? 'Saving...' : 'Save Value & Re-scan'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Review & Clean Legacy DataPoint */}
      {selectedIssue && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h4 className="text-sm font-semibold text-slate-900">
                Inspect &amp; Clean Observation
              </h4>
              <button
                type="button"
                onClick={() => setSelectedIssue(null)}
                className="text-xs text-slate-500 hover:text-slate-900 underline cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="p-3 bg-slate-50 rounded border border-slate-200 text-xs space-y-1">
              <p>
                <strong>Flagged Issue:</strong> {selectedIssue.message}
              </p>
              <p>
                <strong>Current Value:</strong>{' '}
                <span className="font-mono font-semibold text-rose-700">
                  {String(selectedIssue.value)}
                </span>
              </p>
            </div>

            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded">
                {modalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Corrected Value
              </label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-slate-300 rounded text-sm"
                value={correctedVal}
                onChange={(e) => setCorrectedVal(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Audit Justification / Verification Source *
              </label>
              <textarea
                rows={2}
                className="w-full px-3 py-2 border border-slate-300 rounded text-xs"
                value={correctionJustification}
                onChange={(e) => setCorrectionJustification(e.target.value)}
                placeholder="Document why this observation was updated based on source records"
              />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleResolveIssue(selectedIssue, 'dismiss')}
                disabled={isSaving}
              >
                Accept as Valid Outlier
              </Button>
              <Button
                size="sm"
                onClick={() => handleResolveIssue(selectedIssue, 'correct')}
                disabled={isSaving}
              >
                {isSaving ? 'Saving...' : 'Apply Correction & Log Audit'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DataCleaningToolsView;
