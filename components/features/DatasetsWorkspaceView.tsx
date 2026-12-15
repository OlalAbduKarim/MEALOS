import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dataset,
  DatasetAggregationType,
  DatasetAnomaly,
  DatasetBlankHandling,
  DatasetColumnSchema,
  DatasetColumnType,
  DatasetConditionOperator,
  DatasetRow,
  FeatureViewType,
  Indicator,
  IndicatorDatasetMapping,
  IndicatorDatasetMappingConfig,
  Project,
  ReportingPeriod
} from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import {
  AnomalySuggestedFix,
  MissingCellFinding,
  buildAnomalyGuidance,
  computeDatasetAnomalies,
  computeDynamicPivot,
  computeGenericIndicatorValue,
  computeSheetColumnSummaries,
  exportRowsToSpreadsheet,
  findMissingCellsInPopulatedRows,
  parseClipboardGridText,
  parseCsvDatasetText,
  parseExcelBufferToDataset,
  resolveDatasetRowsWithFormulas
} from '../../utils/datasetAnalytics';
import { evaluateFormulaExpression } from '../../utils/formulaEngine';
import Button from '../ui/Button';
import DatasetStatsSidePanel from './DatasetStatsSidePanel';
import { ArrowUpTrayIcon, ChartBarIcon, DeleteIcon, DownloadIcon, EditIcon, PlusIcon, TableCellsIcon } from '../../constants';

interface DatasetsWorkspaceViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onNavigateView?: (view: FeatureViewType | null) => void;
}

const COLUMN_TYPE_LABELS: Record<DatasetColumnType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  categorical: 'Category / Tag',
  boolean: 'Boolean (True/False)',
  formula: 'Formula (fx)'
};

const AGGREGATION_LABELS: Record<DatasetAggregationType, string> = {
  count: 'Count (Non-Blank Rows)',
  sum: 'Sum',
  average: 'Average (Mean)',
  median: 'Median',
  pct_meeting_condition: '% Meeting Condition'
};

const DEFAULT_MAPPING_CONFIG: IndicatorDatasetMappingConfig = {
  aggregationType: 'average',
  targetColumn: '',
  periodColumn: '',
  conditionOperator: '>=',
  conditionValue: '',
  blankHandling: 'exclude',
  disaggregationCols: []
};

function normalizeLegacyMappingConfig(raw: any): IndicatorDatasetMappingConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MAPPING_CONFIG };
  if (raw.aggregationType) {
    return {
      aggregationType: raw.aggregationType,
      targetColumn: raw.targetColumn || '',
      periodColumn: raw.periodColumn || '',
      conditionOperator: raw.conditionOperator || '>=',
      conditionValue: raw.conditionValue ?? '',
      blankHandling: raw.blankHandling || 'exclude',
      disaggregationCols: Array.isArray(raw.disaggregationCols) ? raw.disaggregationCols : []
    };
  }
  return {
    aggregationType: 'average',
    targetColumn: raw.targetColumn || raw.valueCol || '',
    periodColumn: raw.timepointCol || '',
    conditionOperator: '>=',
    conditionValue: raw.successThreshold ?? '',
    blankHandling: 'exclude',
    disaggregationCols: Array.isArray(raw.disaggregationCols) ? raw.disaggregationCols : []
  };
}

const DatasetsWorkspaceView: React.FC<DatasetsWorkspaceViewProps> = ({
  activeProject,
  projectIndicators,
  onNavigateView
}) => {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('');
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [periods, setPeriods] = useState<ReportingPeriod[]>([]);
  const [mappings, setMappings] = useState<IndicatorDatasetMapping[]>([]);

  const [activeSubView, setActiveSubView] = useState<'sheet' | 'pivot' | 'indicator_link'>('sheet');
  const [loading, setLoading] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [savingCellIndicator, setSavingCellIndicator] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Create dataset state
  const [showNewDatasetForm, setShowNewDatasetForm] = useState(false);
  const [newDatasetName, setNewDatasetName] = useState('');
  const [newDatasetColsText, setNewDatasetColsText] = useState(
    'Record_ID, Period, Category, Numeric_Value, Target_Value'
  );
  const [importingFile, setImportingFile] = useState(false);
  const [appendingFile, setAppendingFile] = useState(false);

  // Column modal (Add / Edit Column + Formula Builder)
  const [columnModal, setColumnModal] = useState<{
    mode: 'add' | 'edit';
    originalKey?: string;
    label: string;
    type: DatasetColumnType;
    formulaExpression: string;
  } | null>(null);
  const [savingColumn, setSavingColumn] = useState(false);

  // Grid cell navigation refs & active cell coordinates
  const cellRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const thRefs = useRef<Record<string, HTMLTableCellElement | null>>({});
  const [activeCell, setActiveCell] = useState<{ rowId: string; colKey: string } | null>(null);

  // Anomaly detection & Summary & Stats side panel state
  const [anomalies, setAnomalies] = useState<DatasetAnomaly[]>([]);
  const [analyzingAnomalies, setAnalyzingAnomalies] = useState(false);
  const [showFlaggedOnly, setShowFlaggedOnly] = useState(false);
  const [showMissingHighlights, setShowMissingHighlights] = useState(false);
  const [ignoringAnomalyId, setIgnoringAnomalyId] = useState<string | null>(null);
  const [applyingFixId, setApplyingFixId] = useState<string | null>(null);
  const [activeAnomalyPopover, setActiveAnomalyPopover] = useState<{
    rowId: string | null;
    colKey: string;
  } | null>(null);
  const [activeMissingCellKey, setActiveMissingCellKey] = useState<string | null>(null);
  const [showStatsPanel, setShowStatsPanel] = useState(true);
  const [highlightedColKey, setHighlightedColKey] = useState<string | null>(null);

  const latestRowsRef = useRef<DatasetRow[]>([]);
  const latestSchemaRef = useRef<DatasetColumnSchema[]>([]);
  const selectedDatasetIdRef = useRef<string>('');
  const debounceAnalyzeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Filter rows
  const [searchRowQuery, setSearchRowQuery] = useState('');
  const [periodFilterId, setPeriodFilterId] = useState<string>('all');

  // Dynamic Pivot state
  const [pivotGroupCol, setPivotGroupCol] = useState<string>('');
  const [pivotMetricCol, setPivotMetricCol] = useState<string>('');
  const [pivotUseCondition, setPivotUseCondition] = useState(false);
  const [pivotCondOp, setPivotCondOp] = useState<DatasetConditionOperator>('>=');
  const [pivotCondVal, setPivotCondVal] = useState<string>('');
  const [pivotBlankHandling, setPivotBlankHandling] = useState<DatasetBlankHandling>('exclude');

  // Indicator Linker state
  const [mappingIndicatorId, setMappingIndicatorId] = useState<string>('');
  const [mappingConfig, setMappingConfig] = useState<IndicatorDatasetMappingConfig>(DEFAULT_MAPPING_CONFIG);
  const [savingMapping, setSavingMapping] = useState(false);

  const canWrite = !accessControl.isReadOnly();

  const loadProjectDatasets = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    setErrorMsg(null);
    const [dsRes, periodsRes] = await Promise.all([
      mealApiClient.getDatasets(activeProject.id),
      mealApiClient.getReportingPeriods(activeProject.id)
    ]);

    if (!dsRes.success) {
      setErrorMsg(dsRes.error || 'Failed to load project Data Sheets.');
      setDatasets([]);
    } else {
      const loaded = dsRes.data || [];
      setDatasets(loaded);
      setSelectedDatasetId((prev) =>
        prev && loaded.some((d) => d.id === prev) ? prev : loaded[0]?.id || ''
      );
    }

    if (periodsRes.success) {
      setPeriods(periodsRes.data || []);
    }
    setLoading(false);
  }, [activeProject]);

  useEffect(() => {
    loadProjectDatasets();
  }, [loadProjectDatasets]);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || null,
    [datasets, selectedDatasetId]
  );

  useEffect(() => {
    latestRowsRef.current = rows;
  }, [rows]);

  useEffect(() => {
    latestSchemaRef.current = selectedDataset?.columnsSchema || [];
  }, [selectedDataset]);

  useEffect(() => {
    selectedDatasetIdRef.current = selectedDatasetId;
    setActiveAnomalyPopover(null);
    setActiveMissingCellKey(null);
    setShowFlaggedOnly(false);
    setShowMissingHighlights(false);
    setHighlightedColKey(null);
    if (debounceAnalyzeTimerRef.current) {
      clearTimeout(debounceAnalyzeTimerRef.current);
      debounceAnalyzeTimerRef.current = null;
    }
  }, [selectedDatasetId]);

  useEffect(() => {
    return () => {
      if (debounceAnalyzeTimerRef.current) {
        clearTimeout(debounceAnalyzeTimerRef.current);
      }
    };
  }, []);

  const handleRunHealthCheck = useCallback(
    async (
      datasetId: string,
      rowsOverride?: DatasetRow[],
      schemaOverride?: DatasetColumnSchema[],
      silent = false
    ) => {
      if (!datasetId) return;
      if (debounceAnalyzeTimerRef.current) {
        clearTimeout(debounceAnalyzeTimerRef.current);
        debounceAnalyzeTimerRef.current = null;
      }
      setAnalyzingAnomalies(true);
      const res = await mealApiClient.runDatasetHealthCheck(
        datasetId,
        rowsOverride ?? latestRowsRef.current,
        schemaOverride ?? latestSchemaRef.current
      );
      setAnalyzingAnomalies(false);
      if (selectedDatasetIdRef.current !== datasetId) return;

      if (res.success) {
        const nextAnoms = res.data || [];
        setAnomalies(nextAnoms);
        if (!silent) {
          setNoticeMsg(
            nextAnoms.length === 0
              ? 'Health check complete: No open anomalies detected.'
              : `Health check complete: ${nextAnoms.length} open anomaly alert(s) found.`
          );
        }
      } else if (!silent) {
        setErrorMsg(res.error || 'Health check failed.');
      }
    },
    []
  );

  const scheduleDebouncedHealthCheck = useCallback(
    (datasetId: string, nextRows: DatasetRow[], nextSchema: DatasetColumnSchema[]) => {
      latestRowsRef.current = nextRows;
      latestSchemaRef.current = nextSchema;
      if (debounceAnalyzeTimerRef.current) {
        clearTimeout(debounceAnalyzeTimerRef.current);
      }
      debounceAnalyzeTimerRef.current = setTimeout(() => {
        handleRunHealthCheck(datasetId, nextRows, nextSchema, true);
      }, 1500);
    },
    [handleRunHealthCheck]
  );

  // Load rows, open anomalies, and indicator mappings when selected sheet changes
  useEffect(() => {
    if (!selectedDatasetId) {
      setRows([]);
      setMappings([]);
      setAnomalies([]);
      return;
    }
    let mounted = true;
    async function loadDatasetContent() {
      setLoadingRows(true);
      const [rowsRes, mapRes, anomRes] = await Promise.all([
        mealApiClient.getDatasetRows(selectedDatasetId),
        mealApiClient.getIndicatorDatasetMappings({ datasetId: selectedDatasetId }),
        mealApiClient.getDatasetAnomalies(selectedDatasetId, 'open')
      ]);
      if (!mounted) return;
      const loadedRows = rowsRes.success ? rowsRes.data || [] : [];
      if (rowsRes.success) setRows(loadedRows);
      else setErrorMsg(rowsRes.error || 'Could not load sheet rows.');

      if (mapRes.success) {
        const list = mapRes.data || [];
        setMappings(list);
        if (list.length > 0) {
          setMappingIndicatorId(list[0].indicatorId);
          setMappingConfig(normalizeLegacyMappingConfig(list[0].config));
        }
      }

      if (anomRes.success) {
        setAnomalies(anomRes.data || []);
      } else {
        // Fallback to local transient calculation if table migration isn't applied yet
        const activeDs = datasets.find((d) => d.id === selectedDatasetId);
        if (activeDs && loadedRows.length > 0) {
          const transient = computeDatasetAnomalies(selectedDatasetId, loadedRows, activeDs.columnsSchema).map(
            (a, idx) => ({
              ...a,
              id: `local_anom_${idx}_${a.rowId || 'col'}_${a.columnKey}_${a.anomalyType}`
            })
          );
          setAnomalies(transient);
        } else {
          setAnomalies([]);
        }
      }

      setLoadingRows(false);
    }
    loadDatasetContent();
    return () => {
      mounted = false;
    };
  }, [selectedDatasetId]);

  // Initialize generic defaults for Pivot and Indicator Linker when sheet changes
  useEffect(() => {
    if (!selectedDataset) return;
    const cols = selectedDataset.columnsSchema;
    const catCols = cols.filter((c) => c.type === 'categorical' || c.type === 'text' || c.type === 'date');
    const numCols = cols.filter((c) => c.type === 'number' || c.type === 'formula');

    setPivotGroupCol((prev) => (cols.some((c) => c.key === prev) ? prev : catCols[0]?.key || cols[0]?.key || ''));
    setPivotMetricCol((prev) => (cols.some((c) => c.key === prev) ? prev : numCols[0]?.key || cols[0]?.key || ''));

    if (!mappings.some((m) => m.indicatorId === mappingIndicatorId)) {
      setMappingConfig((prev) => ({
        ...prev,
        targetColumn: prev.targetColumn && cols.some((c) => c.key === prev.targetColumn)
          ? prev.targetColumn
          : numCols[0]?.key || cols[0]?.key || ''
      }));
    }
  }, [selectedDataset, mappings, mappingIndicatorId]);

  const handleSelectMappingIndicator = (nextIndicatorId: string) => {
    setMappingIndicatorId(nextIndicatorId);
    const saved = mappings.find((m) => m.indicatorId === nextIndicatorId);
    if (saved) {
      setMappingConfig(normalizeLegacyMappingConfig(saved.config));
    } else if (selectedDataset) {
      const firstNum = selectedDataset.columnsSchema.find((c) => c.type === 'number' || c.type === 'formula');
      setMappingConfig({
        ...DEFAULT_MAPPING_CONFIG,
        targetColumn: firstNum?.key || selectedDataset.columnsSchema[0]?.key || ''
      });
    }
  };

  // Open anomaly indexes for grid highlighting & filtering
  const openAnomalies = useMemo(
    () => anomalies.filter((a) => a.status === 'open'),
    [anomalies]
  );

  const flaggedRowIds = useMemo(() => {
    const ids = new Set<string>();
    for (const a of openAnomalies) {
      if (a.rowId) ids.add(a.rowId);
    }
    return ids;
  }, [openAnomalies]);

  const cellAnomalyMap = useMemo(() => {
    const map = new Map<string, DatasetAnomaly[]>();
    for (const a of openAnomalies) {
      if (!a.rowId || !a.columnKey) continue;
      const key = `${a.rowId}__${a.columnKey}`;
      const list = map.get(key) || [];
      list.push(a);
      map.set(key, list);
    }
    return map;
  }, [openAnomalies]);

  const rowLevelAnomalyMap = useMemo(() => {
    const map = new Map<string, DatasetAnomaly[]>();
    for (const a of openAnomalies) {
      if (!a.rowId || a.columnKey) continue;
      const list = map.get(a.rowId) || [];
      list.push(a);
      map.set(a.rowId, list);
    }
    return map;
  }, [openAnomalies]);

  const columnLevelAnomalyMap = useMemo(() => {
    const map = new Map<string, DatasetAnomaly[]>();
    for (const a of openAnomalies) {
      if (a.rowId || !a.columnKey) continue;
      const list = map.get(a.columnKey) || [];
      list.push(a);
      map.set(a.columnKey, list);
    }
    return map;
  }, [openAnomalies]);

  const activePopoverAnomalies = useMemo(() => {
    if (!activeAnomalyPopover) return [];
    const { rowId, colKey } = activeAnomalyPopover;
    if (rowId && colKey) {
      return cellAnomalyMap.get(`${rowId}__${colKey}`) || [];
    }
    if (rowId && !colKey) {
      return rowLevelAnomalyMap.get(rowId) || [];
    }
    if (!rowId && colKey) {
      return columnLevelAnomalyMap.get(colKey) || [];
    }
    return [];
  }, [activeAnomalyPopover, cellAnomalyMap, rowLevelAnomalyMap, columnLevelAnomalyMap]);

  const missingCellFindings = useMemo(() => {
    if (!selectedDataset) return [];
    return findMissingCellsInPopulatedRows(selectedDataset.id, rows, selectedDataset.columnsSchema);
  }, [selectedDataset, rows]);

  const missingCellMap = useMemo(() => {
    const map = new Map<string, MissingCellFinding>();
    for (const f of missingCellFindings) {
      map.set(`${f.rowId}__${f.columnKey}`, f);
    }
    return map;
  }, [missingCellFindings]);

  const activeMissingFinding = useMemo(
    () => (activeMissingCellKey ? missingCellMap.get(activeMissingCellKey) || null : null),
    [activeMissingCellKey, missingCellMap]
  );

  // Resolved rows with computed Formula columns
  const resolvedRows = useMemo(() => {
    if (!selectedDataset) return rows;
    return resolveDatasetRowsWithFormulas(rows, selectedDataset.columnsSchema);
  }, [rows, selectedDataset]);

  const filteredRows = useMemo(() => {
    let list = resolvedRows;
    if (periodFilterId !== 'all') {
      list = list.filter((r) => r.reportingPeriodId === periodFilterId);
    }
    if (showFlaggedOnly) {
      list = list.filter((r) => flaggedRowIds.has(r.id));
    }
    const q = searchRowQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) =>
      Object.values(r.rowData || {}).some((v) => String(v ?? '').toLowerCase().includes(q))
    );
  }, [resolvedRows, periodFilterId, showFlaggedOnly, flaggedRowIds, searchRowQuery]);

  // Footer Summary Bar stats per column
  const columnSummaries = useMemo(() => {
    if (!selectedDataset) return [];
    return computeSheetColumnSummaries(filteredRows, selectedDataset.columnsSchema);
  }, [filteredRows, selectedDataset]);

  // Dynamic Pivot groups
  const pivotRows = useMemo(() => {
    if (!selectedDataset || !pivotGroupCol) return [];
    return computeDynamicPivot(
      filteredRows,
      selectedDataset.columnsSchema,
      pivotGroupCol,
      pivotMetricCol || undefined,
      pivotUseCondition && pivotMetricCol
        ? { operator: pivotCondOp, value: pivotCondVal, blankHandling: pivotBlankHandling }
        : undefined
    );
  }, [
    selectedDataset,
    filteredRows,
    pivotGroupCol,
    pivotMetricCol,
    pivotUseCondition,
    pivotCondOp,
    pivotCondVal,
    pivotBlankHandling
  ]);

  // Live preview of linked indicator value
  const indicatorPreview = useMemo(() => {
    if (!selectedDataset) return null;
    return computeGenericIndicatorValue(filteredRows, selectedDataset.columnsSchema, mappingConfig);
  }, [selectedDataset, filteredRows, mappingConfig]);

  // Create new blank Data Sheet
  const handleCreateManualDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !newDatasetName.trim()) return;
    const cols: DatasetColumnSchema[] = newDatasetColsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((col) => ({
        key: col,
        label: col,
        type: /value|amount|count|total|score|qty|quantity|rate|pct|percent|number|cost|budget/i.test(col)
          ? 'number'
          : /date/i.test(col)
          ? 'date'
          : /category|tag|group|region|district|sector|status|period|type/i.test(col)
          ? 'categorical'
          : 'text'
      }));

    const res = await mealApiClient.saveDataset({
      projectId: activeProject.id,
      name: newDatasetName.trim(),
      sourceType: 'manual',
      columnsSchema: cols
    });
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to create Data Sheet.');
      return;
    }
    setDatasets((prev) => [res.data!, ...prev]);
    setSelectedDatasetId(res.data.id);
    setNewDatasetName('');
    setShowNewDatasetForm(false);
    setNoticeMsg(`Created Data Sheet "${res.data.name}".`);
  };

  const parseSpreadsheetFile = async (
    file: File
  ): Promise<{ schema: DatasetColumnSchema[]; rows: Record<string, string>[] }> => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'csv' || ext === 'txt' || ext === 'tsv') {
      const text = await file.text();
      return parseCsvDatasetText(text);
    }
    if (ext === 'xlsx' || ext === 'xls') {
      const buffer = await file.arrayBuffer();
      return parseExcelBufferToDataset(buffer);
    }
    throw new Error('Please upload a .csv or .xlsx spreadsheet.');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeProject) return;

    setImportingFile(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const { schema, rows: parsedRecords } = await parseSpreadsheetFile(file);
      if (parsedRecords.length === 0 || schema.length === 0) {
        setErrorMsg('No data rows or headers found in the uploaded file.');
        setImportingFile(false);
        return;
      }

      const datasetTitle = file.name.replace(/\.(csv|xlsx|xls|tsv|txt)$/i, '');
      const dsRes = await mealApiClient.saveDataset({
        projectId: activeProject.id,
        name: datasetTitle,
        sourceType: 'csv_upload',
        columnsSchema: schema
      });

      if (!dsRes.success || !dsRes.data) {
        setErrorMsg(dsRes.error || 'Failed to save imported Data Sheet.');
        setImportingFile(false);
        return;
      }

      const rowsPayload = parsedRecords.map((rec) => ({
        datasetId: dsRes.data!.id,
        reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
        rowData: rec
      }));

      const insertRes = await mealApiClient.bulkInsertDatasetRows(rowsPayload);
      if (!insertRes.success) {
        setErrorMsg(insertRes.error || 'Data Sheet schema saved, but row import failed.');
        setImportingFile(false);
        return;
      }

      const importedRows = insertRes.data || [];
      setDatasets((prev) => [dsRes.data!, ...prev]);
      selectedDatasetIdRef.current = dsRes.data.id;
      setSelectedDatasetId(dsRes.data.id);
      setRows(importedRows);
      setNoticeMsg(
        `Imported ${importedRows.length || parsedRecords.length} rows (${schema.length} columns) into "${dsRes.data.name}".`
      );
      await handleRunHealthCheck(dsRes.data.id, importedRows, schema, true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to parse spreadsheet file.');
    } finally {
      setImportingFile(false);
    }
  };

  const handleAppendFileToSelectedDataset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedDataset) return;

    setAppendingFile(true);
    setErrorMsg(null);
    setNoticeMsg(null);

    try {
      const { schema: incomingSchema, rows: parsedRecords } = await parseSpreadsheetFile(file);
      if (parsedRecords.length === 0) {
        setErrorMsg('No data rows found in the uploaded file.');
        setAppendingFile(false);
        return;
      }

      const existingKeys = new Set(selectedDataset.columnsSchema.map((c) => c.key));
      const newCols = incomingSchema.filter((c) => !existingKeys.has(c.key));
      let activeDataset = selectedDataset;

      if (newCols.length > 0) {
        const mergedSchema = [...selectedDataset.columnsSchema, ...newCols];
        const dsUpdateRes = await mealApiClient.saveDataset({
          ...selectedDataset,
          columnsSchema: mergedSchema
        });
        if (dsUpdateRes.success && dsUpdateRes.data) {
          activeDataset = dsUpdateRes.data;
          setDatasets((prev) => prev.map((d) => (d.id === dsUpdateRes.data!.id ? dsUpdateRes.data! : d)));
        }
      }

      const rowsPayload = parsedRecords.map((rec) => {
        const normalized: Record<string, string> = {};
        activeDataset.columnsSchema.forEach((col) => {
          if (col.type !== 'formula') normalized[col.key] = rec[col.key] ?? '';
        });
        return {
          datasetId: activeDataset.id,
          reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
          rowData: normalized
        };
      });

      const insertRes = await mealApiClient.bulkInsertDatasetRows(rowsPayload);
      if (!insertRes.success) {
        setErrorMsg(insertRes.error || 'Failed to append rows to Data Sheet.');
        setAppendingFile(false);
        return;
      }

      const appendedRows = insertRes.data || [];
      const combinedRows = [...latestRowsRef.current, ...appendedRows];
      setRows(combinedRows);
      setNoticeMsg(`Appended ${appendedRows.length || parsedRecords.length} rows into "${activeDataset.name}".`);
      await handleRunHealthCheck(activeDataset.id, combinedRows, activeDataset.columnsSchema, true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to append spreadsheet rows.');
    } finally {
      setAppendingFile(false);
    }
  };

  // Add Row directly into spreadsheet & focus first editable cell
  const handleAddRow = async () => {
    if (!selectedDataset || !canWrite) return;
    const emptyData: Record<string, any> = {};
    selectedDataset.columnsSchema.forEach((c) => {
      if (c.type !== 'formula') emptyData[c.key] = '';
    });
    const res = await mealApiClient.saveDatasetRow({
      datasetId: selectedDataset.id,
      reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
      rowData: emptyData
    });
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to add row.');
      return;
    }
    const createdRow = res.data;
    setRows((prev) => [...prev, createdRow]);
    const firstEditable = selectedDataset.columnsSchema.find((c) => c.type !== 'formula');
    if (firstEditable) {
      setTimeout(() => {
        const input = cellRefs.current[`${createdRow.id}__${firstEditable.key}`];
        input?.focus();
      }, 40);
    }
  };

  // Inline cell edit save
  const handleCommitCell = async (rowId: string, colKey: string, nextVal: string) => {
    if (!canWrite) return;
    const rawRow = rows.find((r) => r.id === rowId);
    if (!rawRow) return;
    const prevRawVal = rawRow.rowData?.[colKey] ?? '';
    if (String(prevRawVal) === nextVal) return;

    const updatedRowData = { ...rawRow.rowData, [colKey]: nextVal };
    const nextRows = rows.map((r) => (r.id === rowId ? { ...r, rowData: updatedRowData } : r));
    setRows(nextRows);
    setSavingCellIndicator(true);
    const res = await mealApiClient.saveDatasetRow({
      id: rawRow.id,
      datasetId: rawRow.datasetId,
      reportingPeriodId: rawRow.reportingPeriodId,
      rowData: updatedRowData
    });
    setSavingCellIndicator(false);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to save cell edit.');
      return;
    }
    if (selectedDataset) {
      scheduleDebouncedHealthCheck(rawRow.datasetId, nextRows, selectedDataset.columnsSchema);
    }
  };

  // Excel-like keyboard navigation across editable cells
  const editableColumns = useMemo(
    () => (selectedDataset ? selectedDataset.columnsSchema.filter((c) => c.type !== 'formula') : []),
    [selectedDataset]
  );

  const focusCellAt = (rowIdx: number, colIdx: number) => {
    const targetRow = filteredRows[rowIdx];
    const targetCol = selectedDataset?.columnsSchema[colIdx];
    if (!targetRow || !targetCol) return;
    const el = cellRefs.current[`${targetRow.id}__${targetCol.key}`];
    if (el) {
      el.focus();
      el.select?.();
    }
  };

  const handleCellKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    if (!selectedDataset) return;
    const totalCols = selectedDataset.columnsSchema.length;
    const totalRows = filteredRows.length;

    if (e.key === 'Tab') {
      e.preventDefault();
      let nextCol = e.shiftKey ? colIdx - 1 : colIdx + 1;
      let nextRow = rowIdx;
      while (true) {
        if (nextCol >= totalCols) {
          nextCol = 0;
          nextRow++;
        } else if (nextCol < 0) {
          nextCol = totalCols - 1;
          nextRow--;
        }
        if (nextRow < 0 || nextRow >= totalRows) break;
        if (selectedDataset.columnsSchema[nextCol]?.type !== 'formula') {
          focusCellAt(nextRow, nextCol);
          break;
        }
        nextCol += e.shiftKey ? -1 : 1;
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
      if (rowIdx + 1 < totalRows) {
        focusCellAt(rowIdx + 1, colIdx);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (rowIdx + 1 < totalRows) focusCellAt(rowIdx + 1, colIdx);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (rowIdx - 1 >= 0) focusCellAt(rowIdx - 1, colIdx);
      return;
    }

    if (
      e.key === 'ArrowRight' &&
      (e.currentTarget.selectionStart === null ||
        e.currentTarget.selectionStart === e.currentTarget.value.length)
    ) {
      for (let c = colIdx + 1; c < totalCols; c++) {
        if (selectedDataset.columnsSchema[c]?.type !== 'formula') {
          e.preventDefault();
          focusCellAt(rowIdx, c);
          break;
        }
      }
      return;
    }

    if (
      e.key === 'ArrowLeft' &&
      (e.currentTarget.selectionStart === null || e.currentTarget.selectionStart === 0)
    ) {
      for (let c = colIdx - 1; c >= 0; c--) {
        if (selectedDataset.columnsSchema[c]?.type !== 'formula') {
          e.preventDefault();
          focusCellAt(rowIdx, c);
          break;
        }
      }
    }
  };

  // Multi-row / Multi-column Paste (Ctrl+V from Excel / Google Sheets)
  const handleCellPaste = async (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRowIdx: number,
    startColIdx: number
  ) => {
    if (!selectedDataset || !canWrite) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    // Only intercept multi-cell / multi-row pastes (tab or newline); allow normal single-cell text paste
    if (!text.includes('\t') && !text.includes('\n') && !text.includes('\r')) {
      return;
    }

    const matrix = parseClipboardGridText(text);
    if (matrix.length === 0) return;

    e.preventDefault();
    setErrorMsg(null);
    setSavingCellIndicator(true);

    const schema = selectedDataset.columnsSchema;
    const updatedExistingRows: DatasetRow[] = [];
    const newRowsPayload: Array<Omit<DatasetRow, 'id'>> = [];

    for (let rOffset = 0; rOffset < matrix.length; rOffset++) {
      const pasteRow = matrix[rOffset];
      const targetRowIdx = startRowIdx + rOffset;
      const existingViewRow = filteredRows[targetRowIdx];
      const existingRawRow = existingViewRow ? rows.find((r) => r.id === existingViewRow.id) : undefined;

      const nextRowData: Record<string, any> = existingRawRow ? { ...existingRawRow.rowData } : {};
      for (let cOffset = 0; cOffset < pasteRow.length; cOffset++) {
        const targetCol = schema[startColIdx + cOffset];
        if (!targetCol || targetCol.type === 'formula') continue;
        nextRowData[targetCol.key] = pasteRow[cOffset];
      }

      if (existingRawRow) {
        updatedExistingRows.push({ ...existingRawRow, rowData: nextRowData });
      } else {
        newRowsPayload.push({
          datasetId: selectedDataset.id,
          reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
          rowData: nextRowData
        });
      }
    }

    try {
      // Persist updated existing rows
      for (const r of updatedExistingRows) {
        const res = await mealApiClient.saveDatasetRow(r);
        if (!res.success) throw new Error(res.error || 'Failed to update pasted rows.');
      }

      // Bulk insert any overflow new rows
      let insertedNewRows: DatasetRow[] = [];
      if (newRowsPayload.length > 0) {
        const bulkRes = await mealApiClient.bulkInsertDatasetRows(newRowsPayload);
        if (!bulkRes.success) throw new Error(bulkRes.error || 'Failed to append pasted rows.');
        insertedNewRows = bulkRes.data || [];
      }

      const updatedMap = new Map(updatedExistingRows.map((u) => [u.id, u]));
      const nextRows = [
        ...latestRowsRef.current.map((r) => updatedMap.get(r.id) || r),
        ...insertedNewRows
      ];
      setRows(nextRows);
      setNoticeMsg(
        `Pasted ${matrix.length} row(s) cleanly (${updatedExistingRows.length} updated, ${insertedNewRows.length} added).`
      );
      scheduleDebouncedHealthCheck(selectedDataset.id, nextRows, selectedDataset.columnsSchema);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Clipboard paste failed.');
    } finally {
      setSavingCellIndicator(false);
    }
  };

  const handleUpdateRowPeriod = async (rowId: string, nextPeriodId: string) => {
    const rawRow = rows.find((r) => r.id === rowId);
    if (!rawRow || !canWrite) return;
    const val = nextPeriodId || null;
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, reportingPeriodId: val } : r)));
    const res = await mealApiClient.saveDatasetRow({
      id: rawRow.id,
      datasetId: rawRow.datasetId,
      reportingPeriodId: val,
      rowData: rawRow.rowData
    });
    if (!res.success) setErrorMsg(res.error || 'Failed to update row period.');
  };

  const handleDeleteRow = async (rowId: string) => {
    const res = await mealApiClient.deleteDatasetRow(rowId);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to delete row.');
      return;
    }
    const nextRows = rows.filter((r) => r.id !== rowId);
    setRows(nextRows);
    if (activeAnomalyPopover?.rowId === rowId) setActiveAnomalyPopover(null);
    if (selectedDataset) {
      scheduleDebouncedHealthCheck(selectedDataset.id, nextRows, selectedDataset.columnsSchema);
    }
  };

  const handleIgnoreAnomaly = async (anomaly: DatasetAnomaly) => {
    if (ignoringAnomalyId) return;
    setIgnoringAnomalyId(anomaly.id);
    const res = await mealApiClient.updateDatasetAnomalyStatus(anomaly.id, 'verified_ignored');
    setIgnoringAnomalyId(null);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to dismiss anomaly alert.');
      return;
    }
    setAnomalies((prev) => prev.filter((a) => a.id !== anomaly.id));
    setNoticeMsg('Anomaly marked as valid and will remain ignored across future checks.');
  };

  const handleApplyAnomalyFix = async (anomaly: DatasetAnomaly, fix: AnomalySuggestedFix) => {
    if (!selectedDataset || !canWrite || applyingFixId) return;
    setApplyingFixId(anomaly.id);
    setErrorMsg(null);

    try {
      if (fix.kind === 'delete_row' && anomaly.rowId) {
        await handleDeleteRow(anomaly.rowId);
        setNoticeMsg('Duplicate row deleted.');
        setApplyingFixId(null);
        return;
      }

      if ((fix.kind === 'replace_value' || fix.kind === 'clear_blank') && anomaly.rowId && anomaly.columnKey) {
        const targetRow = rows.find((r) => r.id === anomaly.rowId);
        if (targetRow) {
          const updatedRowData = { ...targetRow.rowData, [anomaly.columnKey]: fix.value ?? '' };
          const res = await mealApiClient.saveDatasetRow({
            id: targetRow.id,
            datasetId: targetRow.datasetId,
            reportingPeriodId: targetRow.reportingPeriodId,
            rowData: updatedRowData
          });
          if (!res.success) {
            setErrorMsg(res.error || 'Failed to apply recommended cell fix.');
            setApplyingFixId(null);
            return;
          }
          const nextRows = rows.map((r) =>
            r.id === targetRow.id ? { ...r, rowData: updatedRowData } : r
          );
          setRows(nextRows);
          setActiveAnomalyPopover(null);
          setNoticeMsg(
            fix.kind === 'clear_blank'
              ? `Cleared invalid value in "${anomaly.columnKey}".`
              : `Updated "${anomaly.columnKey}" to ${fix.value}.`
          );
          await handleRunHealthCheck(selectedDataset.id, nextRows, selectedDataset.columnsSchema, true);
        }
      } else if (fix.kind === 'fill_column_blanks' && anomaly.columnKey && fix.value !== undefined) {
        const blankRows = rows.filter(
          (r) => String(r.rowData?.[anomaly.columnKey] ?? '').trim() === ''
        );
        const updatedMap = new Map<string, Record<string, any>>();
        for (const r of blankRows) {
          const nextData = { ...r.rowData, [anomaly.columnKey]: fix.value };
          const res = await mealApiClient.saveDatasetRow({
            id: r.id,
            datasetId: r.datasetId,
            reportingPeriodId: r.reportingPeriodId,
            rowData: nextData
          });
          if (!res.success) {
            setErrorMsg(res.error || 'Failed while filling missing column cells.');
            setApplyingFixId(null);
            return;
          }
          updatedMap.set(r.id, nextData);
        }
        const nextRows = rows.map((r) =>
          updatedMap.has(r.id) ? { ...r, rowData: updatedMap.get(r.id)! } : r
        );
        setRows(nextRows);
        setActiveAnomalyPopover(null);
        setNoticeMsg(
          `Filled ${blankRows.length} blank cell(s) in "${anomaly.columnKey}" with "${fix.value}".`
        );
        await handleRunHealthCheck(selectedDataset.id, nextRows, selectedDataset.columnsSchema, true);
      }
    } finally {
      setApplyingFixId(null);
    }
  };

  const handleApplyMissingCellFix = async (finding: MissingCellFinding) => {
    if (!selectedDataset || !canWrite || !finding.suggestedFix || applyingFixId) return;
    const targetRow = rows.find((r) => r.id === finding.rowId);
    if (!targetRow) return;
    setApplyingFixId(finding.id);
    setErrorMsg(null);
    const updatedRowData = {
      ...targetRow.rowData,
      [finding.columnKey]: finding.suggestedFix.value ?? ''
    };
    const res = await mealApiClient.saveDatasetRow({
      id: targetRow.id,
      datasetId: targetRow.datasetId,
      reportingPeriodId: targetRow.reportingPeriodId,
      rowData: updatedRowData
    });
    setApplyingFixId(null);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to fill missing cell.');
      return;
    }
    const nextRows = rows.map((r) =>
      r.id === targetRow.id ? { ...r, rowData: updatedRowData } : r
    );
    setRows(nextRows);
    setActiveMissingCellKey(null);
    setNoticeMsg(`Filled Row ${finding.rowIndex + 1}, "${finding.columnLabel}" with "${finding.suggestedFix.value}".`);
    scheduleDebouncedHealthCheck(selectedDataset.id, nextRows, selectedDataset.columnsSchema);
  };

  const handleSelectColumnFromPanel = (colKey: string) => {
    setHighlightedColKey(colKey);
    const th = thRefs.current[colKey];
    if (th && typeof th.scrollIntoView === 'function') {
      th.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  };

  // Column Add / Edit / Rename / Delete
  const handleSaveColumnModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDataset || !columnModal || !columnModal.label.trim() || savingColumn) return;
    const cleanLabel = columnModal.label.trim();
    if (columnModal.type === 'formula' && !columnModal.formulaExpression.trim()) {
      setErrorMsg('Formula expression is required for a Formula column.');
      return;
    }

    setSavingColumn(true);
    setErrorMsg(null);

    let nextSchema: DatasetColumnSchema[];
    if (columnModal.mode === 'add') {
      if (selectedDataset.columnsSchema.some((c) => c.key.toLowerCase() === cleanLabel.toLowerCase())) {
        setErrorMsg(`A column named "${cleanLabel}" already exists.`);
        setSavingColumn(false);
        return;
      }
      nextSchema = [
        ...selectedDataset.columnsSchema,
        {
          key: cleanLabel,
          label: cleanLabel,
          type: columnModal.type,
          ...(columnModal.type === 'formula' ? { formulaExpression: columnModal.formulaExpression.trim() } : {})
        }
      ];
    } else {
      nextSchema = selectedDataset.columnsSchema.map((c) => {
        if (c.key !== columnModal.originalKey) return c;
        return {
          ...c,
          label: cleanLabel,
          type: columnModal.type,
          formulaExpression:
            columnModal.type === 'formula' ? columnModal.formulaExpression.trim() : undefined
        };
      });
    }

    const res = await mealApiClient.saveDataset({
      ...selectedDataset,
      columnsSchema: nextSchema
    });
    setSavingColumn(false);
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to save column changes.');
      return;
    }
    setDatasets((prev) => prev.map((d) => (d.id === res.data!.id ? res.data! : d)));
    setColumnModal(null);
    setNoticeMsg(
      columnModal.mode === 'add'
        ? `Added column "${cleanLabel}".`
        : `Updated column "${cleanLabel}".`
    );
    scheduleDebouncedHealthCheck(selectedDataset.id, latestRowsRef.current, nextSchema);
  };

  const handleDeleteColumn = async (colKey: string) => {
    if (!selectedDataset || !canWrite) return;
    if (selectedDataset.columnsSchema.length <= 1) {
      setErrorMsg('A Data Sheet must keep at least one column.');
      return;
    }
    const nextSchema = selectedDataset.columnsSchema.filter((c) => c.key !== colKey);
    const res = await mealApiClient.saveDataset({
      ...selectedDataset,
      columnsSchema: nextSchema
    });
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to remove column.');
      return;
    }
    setDatasets((prev) => prev.map((d) => (d.id === res.data!.id ? res.data! : d)));
    setColumnModal(null);
    setNoticeMsg(`Removed column "${colKey}" from sheet schema.`);
    scheduleDebouncedHealthCheck(selectedDataset.id, latestRowsRef.current, nextSchema);
  };

  const handleDeleteDataset = async () => {
    if (!selectedDataset) return;
    const res = await mealApiClient.deleteDataset(selectedDataset.id);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to delete Data Sheet.');
      return;
    }
    const remaining = datasets.filter((d) => d.id !== selectedDataset.id);
    setDatasets(remaining);
    setSelectedDatasetId(remaining[0]?.id || '');
    setNoticeMsg(`Deleted Data Sheet "${selectedDataset.name}".`);
  };

  const handleSaveIndicatorMapping = async () => {
    if (!selectedDataset || !mappingIndicatorId || savingMapping) return;
    setSavingMapping(true);
    setErrorMsg(null);
    const existing = mappings.find((m) => m.indicatorId === mappingIndicatorId);
    const res = await mealApiClient.saveIndicatorDatasetMapping({
      id: existing?.id,
      indicatorId: mappingIndicatorId,
      datasetId: selectedDataset.id,
      config: mappingConfig
    });
    setSavingMapping(false);
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to save indicator mapping.');
      return;
    }
    setMappings((prev) => {
      const idx = prev.findIndex((m) => m.indicatorId === mappingIndicatorId);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = res.data!;
        return copy;
      }
      return [...prev, res.data!];
    });
    setNoticeMsg('Saved Data Sheet link for this indicator.');
  };

  const handleExportDataset = (format: 'xlsx' | 'csv') => {
    if (!selectedDataset) return;
    const exportRows = filteredRows.map((r) => {
      const out: Record<string, unknown> = {};
      selectedDataset.columnsSchema.forEach((col) => {
        out[col.label] = r.rowData?.[col.key] ?? '';
      });
      return out;
    });
    exportRowsToSpreadsheet(
      selectedDataset.name.replace(/[^a-z0-9]/gi, '_'),
      exportRows,
      format,
      selectedDataset.name,
      selectedDataset.columnsSchema
    );
  };

  // Formula preview on Row 1 inside the column modal
  const formulaPreviewResult = useMemo(() => {
    if (!columnModal || columnModal.type !== 'formula' || !selectedDataset) return null;
    const sampleRow = resolvedRows[0]?.rowData || {};
    return evaluateFormulaExpression(columnModal.formulaExpression, (name) => {
      const target = name.trim().toLowerCase();
      const col = selectedDataset.columnsSchema.find(
        (c) => c.key.trim().toLowerCase() === target || c.label.trim().toLowerCase() === target
      );
      const val = col ? sampleRow[col.key] : sampleRow[name];
      return val === undefined ? null : val;
    });
  }, [columnModal, selectedDataset, resolvedRows]);

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select a project to open Data Sheets.</p>
      </div>
    );
  }

  const maxPivotAvg = Math.max(
    1,
    ...pivotRows.map((p) => (p.average !== null ? Math.abs(p.average) : p.rowCount))
  );

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Data Sheets</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Fast, sector-agnostic spreadsheet tables with keyboard navigation, Excel copy-paste, calculated formula columns, and CSV/Excel import.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onNavigateView && (
            <>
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
          {canWrite && (
            <>
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<PlusIcon className="w-3.5 h-3.5" />}
                onClick={() => setShowNewDatasetForm((v) => !v)}
                className="whitespace-nowrap shrink-0"
              >
                New Sheet
              </Button>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0">
                <ArrowUpTrayIcon className="w-3.5 h-3.5" />
                {importingFile ? 'Importing...' : 'Import CSV / Excel'}
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,.tsv"
                  onChange={handleFileUpload}
                  className="hidden"
                  disabled={importingFile}
                />
              </label>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}
      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 text-xs text-emerald-800 flex items-center justify-between gap-2">
          <span>{noticeMsg}</span>
          <button type="button" onClick={() => setNoticeMsg(null)} className="underline text-[11px] cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* New Empty Sheet Creator */}
      {showNewDatasetForm && canWrite && (
        <form onSubmit={handleCreateManualDataset} className="bg-white border border-slate-300 rounded-lg p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Sheet Name *</label>
              <input
                type="text"
                required
                value={newDatasetName}
                onChange={(e) => setNewDatasetName(e.target.value)}
                placeholder="e.g., Monthly Field Monitoring Log"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Initial Columns (comma-separated)</label>
              <input
                type="text"
                value={newDatasetColsText}
                onChange={(e) => setNewDatasetColsText(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => setShowNewDatasetForm(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary">
              Create Data Sheet
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : datasets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">No Data Sheets in this project yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Create a blank spreadsheet or upload any .csv / .xlsx table to enter records, define formula columns, run pivot breakdowns, and auto-compute indicators.
          </p>
          {canWrite && (
            <div className="flex justify-center gap-2 pt-1">
              <Button size="sm" variant="primary" onClick={() => setShowNewDatasetForm(true)}>
                Create First Data Sheet
              </Button>
            </div>
          )}
        </div>
      ) : selectedDataset ? (
        <>
          {/* Sheet Switcher, Sub-View Switcher, Search & Export Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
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

              <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setActiveSubView('sheet')}
                  className={`px-2.5 py-1 text-xs font-medium rounded inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    activeSubView === 'sheet' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <TableCellsIcon className="w-3.5 h-3.5" />
                  Spreadsheet
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubView('pivot')}
                  className={`px-2.5 py-1 text-xs font-medium rounded inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    activeSubView === 'pivot' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ChartBarIcon className="w-3.5 h-3.5" />
                  Pivot Breakdown
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubView('indicator_link')}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                    activeSubView === 'indicator_link'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Link to Indicators ({mappings.length})
                </button>
              </div>

              <input
                type="text"
                value={searchRowQuery}
                onChange={(e) => setSearchRowQuery(e.target.value)}
                placeholder="Search sheet..."
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 w-40"
              />

              {periods.length > 0 && (
                <select
                  value={periodFilterId}
                  onChange={(e) => setPeriodFilterId(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-800"
                >
                  <option value="all">All Reporting Periods</option>
                  {periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {savingCellIndicator && (
                <span className="text-[11px] text-slate-500 font-medium">Saving...</span>
              )}
              {canWrite && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0">
                  <ArrowUpTrayIcon className="w-3.5 h-3.5" />
                  {appendingFile ? 'Appending...' : 'Append CSV / Excel'}
                  <input
                    type="file"
                    accept=".csv,.xlsx,.xls,.tsv"
                    onChange={handleAppendFileToSelectedDataset}
                    className="hidden"
                    disabled={appendingFile}
                  />
                </label>
              )}
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<DownloadIcon className="w-3.5 h-3.5" />}
                onClick={() => handleExportDataset('xlsx')}
                className="whitespace-nowrap shrink-0"
              >
                Export .xlsx
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleExportDataset('csv')}
                className="whitespace-nowrap shrink-0"
              >
                Export .csv
              </Button>
              {canWrite && (
                <Button size="sm" variant="danger" onClick={handleDeleteDataset} className="whitespace-nowrap shrink-0">
                  Delete Sheet
                </Button>
              )}
            </div>
          </div>

          {/* SUB-VIEW 1: EXCEL-LIKE SPREADSHEET GRID + SUMMARY & STATS SIDE PANEL */}
          {activeSubView === 'sheet' && (
            <div className="flex flex-col lg:flex-row items-start gap-4">
              <div className="flex-1 min-w-0 w-full bg-white border border-slate-200 rounded-lg overflow-hidden">
                {/* Formula / Sheet Action Bar */}
                <div className="px-4 py-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                    <span className="font-semibold text-slate-800">{selectedDataset.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{filteredRows.length} rows</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedDataset.columnsSchema.length} columns</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500">
                      Click cells to edit · Tab/Enter/Arrows to navigate · Ctrl+V to paste rows
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={analyzingAnomalies || rows.length === 0}
                      onClick={() => handleRunHealthCheck(selectedDataset.id)}
                      className="whitespace-nowrap shrink-0"
                    >
                      {analyzingAnomalies ? 'Checking...' : 'Run Health Check'}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setShowFlaggedOnly((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                        showFlaggedOnly
                          ? 'bg-amber-50 border-amber-400 text-amber-900'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Show Flagged Rows Only ({flaggedRowIds.size})
                    </button>
                    {missingCellFindings.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMissingHighlights((v) => !v)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                          showMissingHighlights
                            ? 'bg-sky-50 border-sky-400 text-sky-900'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Highlight Missing ({missingCellFindings.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowStatsPanel((v) => !v)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                        showStatsPanel
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {showStatsPanel ? 'Hide Summary & Stats' : 'Show Summary & Stats'}
                    </button>
                    {canWrite && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={<PlusIcon className="w-3.5 h-3.5" />}
                          onClick={() =>
                            setColumnModal({
                              mode: 'add',
                              label: '',
                              type: 'text',
                              formulaExpression: ''
                            })
                          }
                          className="whitespace-nowrap shrink-0"
                        >
                          Add Column
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          leftIcon={<PlusIcon className="w-3.5 h-3.5" />}
                          onClick={handleAddRow}
                          className="whitespace-nowrap shrink-0"
                        >
                          Add Row
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {/* Interactive Anomaly Popover / Inspector with Diagnosis & Recommended Actions */}
                {activeAnomalyPopover && activePopoverAnomalies.length > 0 && (
                  <div
                    role="dialog"
                    aria-label="Cell anomaly details"
                    className="px-4 py-3 border-b border-amber-200 bg-amber-50/70 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-900">
                        Anomaly Diagnosis &amp; Recommended Cleaning Actions
                        {activeAnomalyPopover.colKey ? ` — Column: ${activeAnomalyPopover.colKey}` : ''}
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveAnomalyPopover(null)}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer whitespace-nowrap"
                      >
                        Close
                      </button>
                    </div>
                    <div className="space-y-2">
                      {activePopoverAnomalies.map((anom) => {
                        const guidance = buildAnomalyGuidance(
                          anom,
                          rows,
                          selectedDataset.columnsSchema
                        );
                        return (
                          <div
                            key={anom.id}
                            className={`p-3 rounded border bg-white space-y-2 ${
                              anom.severity === 'critical'
                                ? 'border-rose-300'
                                : anom.severity === 'warning'
                                ? 'border-amber-300'
                                : 'border-sky-300'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                  <span
                                    className={`font-semibold uppercase tracking-wide ${
                                      anom.severity === 'critical'
                                        ? 'text-rose-700'
                                        : anom.severity === 'warning'
                                        ? 'text-amber-700'
                                        : 'text-sky-700'
                                    }`}
                                  >
                                    {anom.severity}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="font-semibold text-slate-900">
                                    {guidance.categoryLabel}
                                  </span>
                                </div>
                                <p className="text-xs font-medium text-slate-900">{guidance.whatDetected}</p>
                                <div className="pt-1">
                                  <div className="text-[11px] font-semibold text-slate-600">
                                    Recommended Actions:
                                  </div>
                                  <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5 mt-0.5">
                                    {guidance.recommendations.map((rec, idx) => (
                                      <li key={idx}>{rec}</li>
                                    ))}
                                  </ul>
                                </div>
                              </div>

                              <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end gap-1.5 shrink-0">
                                {anom.rowId && anom.columnKey && canWrite && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const input = cellRefs.current[`${anom.rowId}__${anom.columnKey}`];
                                      setActiveAnomalyPopover(null);
                                      if (input) {
                                        input.focus();
                                        input.select?.();
                                      }
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded bg-white text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Edit Cell
                                  </button>
                                )}
                                {guidance.suggestedFix && canWrite && (
                                  <button
                                    type="button"
                                    disabled={applyingFixId === anom.id}
                                    onClick={() => handleApplyAnomalyFix(anom, guidance.suggestedFix!)}
                                    className="px-2.5 py-1 text-[11px] font-medium border border-emerald-700 rounded bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                                  >
                                    {applyingFixId === anom.id
                                      ? 'Applying...'
                                      : guidance.suggestedFix.label}
                                  </button>
                                )}
                                {canWrite && (
                                  <button
                                    type="button"
                                    disabled={ignoringAnomalyId === anom.id}
                                    onClick={() => handleIgnoreAnomaly(anom)}
                                    className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded bg-slate-900 text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                                  >
                                    {ignoringAnomalyId === anom.id ? 'Ignoring...' : 'Ignore (Data is valid)'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Missing Value Inspector Popover */}
                {activeMissingFinding && (
                  <div
                    role="dialog"
                    aria-label="Missing value recommendation"
                    className="px-4 py-3 border-b border-sky-200 bg-sky-50/70 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-900">
                        Missing Value Detected — Row {activeMissingFinding.rowIndex + 1}, Column: {activeMissingFinding.columnLabel}
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveMissingCellKey(null)}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline cursor-pointer whitespace-nowrap"
                      >
                        Close
                      </button>
                    </div>
                    <div className="p-3 rounded border border-sky-300 bg-white flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <p className="text-xs font-medium text-slate-900">{activeMissingFinding.message}</p>
                        <ul className="list-disc pl-4 text-[11px] text-slate-700 space-y-0.5">
                          {activeMissingFinding.recommendations.map((rec, idx) => (
                            <li key={idx}>{rec}</li>
                          ))}
                        </ul>
                      </div>
                      {canWrite && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const input = cellRefs.current[`${activeMissingFinding.rowId}__${activeMissingFinding.columnKey}`];
                              setActiveMissingCellKey(null);
                              input?.focus();
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium border border-slate-300 rounded bg-white text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Enter Value
                          </button>
                          {activeMissingFinding.suggestedFix && (
                            <button
                              type="button"
                              disabled={applyingFixId === activeMissingFinding.id}
                              onClick={() => handleApplyMissingCellFix(activeMissingFinding)}
                              className="px-2.5 py-1 text-[11px] font-medium border border-emerald-700 rounded bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                            >
                              {applyingFixId === activeMissingFinding.id
                                ? 'Filling...'
                                : activeMissingFinding.suggestedFix.label}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {loadingRows ? (
                  <div className="p-6 space-y-2">
                    <div className="h-8 bg-slate-100 rounded animate-pulse" />
                    <div className="h-8 bg-slate-100 rounded animate-pulse" />
                    <div className="h-8 bg-slate-100 rounded animate-pulse" />
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[540px]">
                    <table className="min-w-full border-collapse text-xs">
                      <thead className="bg-slate-50 sticky top-0 z-20 border-b border-slate-300">
                        <tr>
                          <th className="px-2.5 py-2 text-center font-semibold text-slate-500 border-r border-slate-200 w-12 bg-slate-100 sticky left-0 z-30">
                            #
                          </th>
                          {periods.length > 0 && (
                            <th className="px-2.5 py-2 text-left font-semibold text-slate-700 border-r border-slate-200 min-w-[110px] whitespace-nowrap">
                              Period Tag
                            </th>
                          )}
                          {selectedDataset.columnsSchema.map((col) => {
                            const colAnoms = columnLevelAnomalyMap.get(col.key) || [];
                            const isColHighlighted = highlightedColKey === col.key;
                            return (
                              <th
                                key={col.key}
                                ref={(el) => {
                                  thRefs.current[col.key] = el;
                                }}
                                onClick={() => {
                                  setHighlightedColKey(col.key);
                                  setShowStatsPanel(true);
                                }}
                                className={`relative px-2.5 py-2 text-left font-semibold text-slate-800 border-r border-slate-200 min-w-[140px] whitespace-nowrap group cursor-pointer ${
                                  isColHighlighted ? 'bg-sky-50 ring-1 ring-inset ring-slate-400' : ''
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="truncate">
                                    <span>{col.label}</span>
                                    <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                                      ({col.type === 'formula' ? 'fx' : COLUMN_TYPE_LABELS[col.type]})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {colAnoms.length > 0 && (
                                      <button
                                        type="button"
                                        title={colAnoms[0].message}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setActiveAnomalyPopover({ rowId: null, colKey: col.key });
                                        }}
                                        className="px-1 py-0.5 text-[10px] font-mono font-semibold text-amber-800 bg-amber-100 border border-amber-300 rounded cursor-pointer"
                                      >
                                        !
                                      </button>
                                    )}
                                    {canWrite && (
                                      <button
                                        type="button"
                                        title={`Configure "${col.label}"`}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setColumnModal({
                                            mode: 'edit',
                                            originalKey: col.key,
                                            label: col.label,
                                            type: col.type,
                                            formulaExpression: col.formulaExpression || ''
                                          });
                                        }}
                                        className="text-slate-400 hover:text-slate-800 p-0.5 rounded cursor-pointer shrink-0"
                                      >
                                        <EditIcon className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </th>
                            );
                          })}
                          {canWrite && (
                            <th className="px-2 py-2 text-center font-semibold text-slate-500 w-12">Del</th>
                          )}
                        </tr>
                      </thead>

                      <tbody className="bg-white divide-y divide-slate-200">
                        {filteredRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={selectedDataset.columnsSchema.length + (periods.length > 0 ? 3 : 2)}
                              className="px-4 py-10 text-center text-slate-500"
                            >
                              {showFlaggedOnly
                                ? 'No flagged rows match the current anomalies.'
                                : 'No rows in this sheet yet. Click Add Row or paste rows directly from Excel / Google Sheets.'}
                            </td>
                          </tr>
                        ) : (
                          filteredRows.map((row, rIdx) => {
                            const dupAnoms = rowLevelAnomalyMap.get(row.id) || [];
                            const isDuplicateRow = dupAnoms.length > 0;
                            return (
                              <tr key={row.id} className="hover:bg-slate-50/70">
                                <td
                                  className={`relative px-2 py-1 text-center text-[11px] font-mono tabular-nums border-r border-slate-200 sticky left-0 z-10 ${
                                    isDuplicateRow ? 'bg-amber-50 text-amber-900 font-semibold' : 'bg-slate-50 text-slate-500'
                                  }`}
                                >
                                  {rIdx + 1}
                                  {isDuplicateRow && (
                                    <button
                                      type="button"
                                      aria-label="Inspect duplicate row alert"
                                      title={dupAnoms[0].message}
                                      onClick={() => setActiveAnomalyPopover({ rowId: row.id, colKey: '' })}
                                      className="absolute top-0 right-0 w-0 h-0 border-t-[9px] border-t-amber-500 border-l-[9px] border-l-transparent cursor-pointer"
                                    />
                                  )}
                                </td>
                                {periods.length > 0 && (
                                  <td className="px-1.5 py-0.5 border-r border-slate-200">
                                    <select
                                      disabled={!canWrite}
                                      value={row.reportingPeriodId || ''}
                                      onChange={(e) => handleUpdateRowPeriod(row.id, e.target.value)}
                                      className="w-full bg-transparent text-[11px] text-slate-700 py-1 focus:outline-none"
                                    >
                                      <option value="">Unassigned</option>
                                      {periods.map((p) => (
                                        <option key={p.id} value={p.id}>
                                          {p.name}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                )}
                                {selectedDataset.columnsSchema.map((col, cIdx) => {
                                  const val = row.rowData?.[col.key] ?? '';
                                  const isFormula = col.type === 'formula';
                                  const isActive =
                                    activeCell?.rowId === row.id && activeCell?.colKey === col.key;
                                  const isNum = col.type === 'number' || (isFormula && typeof val === 'number');
                                  const cellKey = `${row.id}__${col.key}`;
                                  const cellAnoms = cellAnomalyMap.get(cellKey) || [];
                                  const missingFinding = showMissingHighlights ? missingCellMap.get(cellKey) : undefined;
                                  const hasCritical = cellAnoms.some((a) => a.severity === 'critical');
                                  const hasWarning = cellAnoms.some((a) => a.severity === 'warning');
                                  const hasAnomaly = cellAnoms.length > 0;
                                  const isColHighlighted = highlightedColKey === col.key;

                                  const anomalyCellClasses = hasCritical
                                    ? 'bg-rose-50/50 ring-1 ring-inset ring-rose-400'
                                    : hasWarning
                                    ? 'bg-amber-50/50 ring-1 ring-inset ring-amber-400'
                                    : hasAnomaly
                                    ? 'bg-sky-50/40 ring-1 ring-inset ring-sky-400'
                                    : missingFinding
                                    ? 'bg-sky-50/35 ring-1 ring-inset ring-sky-300'
                                    : isColHighlighted
                                    ? 'bg-sky-50/20'
                                    : '';

                                  return (
                                    <td
                                      key={col.key}
                                      className={`relative p-0 border-r border-slate-200 ${
                                        isFormula
                                          ? 'bg-slate-50/80'
                                          : isActive
                                          ? 'ring-2 ring-inset ring-slate-800 bg-white'
                                          : anomalyCellClasses
                                      }`}
                                    >
                                      {isFormula ? (
                                        <div
                                          title={`Formula: =${col.formulaExpression || ''}`}
                                          className={`px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-700 select-all ${
                                            isNum ? 'text-right' : 'text-left'
                                          }`}
                                        >
                                          {typeof val === 'number'
                                            ? Number.isInteger(val)
                                              ? val
                                              : val.toFixed(2)
                                            : val !== ''
                                            ? String(val)
                                            : '—'}
                                        </div>
                                      ) : (
                                        <input
                                          ref={(el) => {
                                            cellRefs.current[cellKey] = el;
                                          }}
                                          type={col.type === 'date' ? 'date' : 'text'}
                                          disabled={!canWrite}
                                          defaultValue={String(val)}
                                          key={`${row.id}_${col.key}_${val}`}
                                          title={
                                            hasAnomaly
                                              ? cellAnoms[0].message
                                              : missingFinding
                                              ? missingFinding.message
                                              : undefined
                                          }
                                          onFocus={() => setActiveCell({ rowId: row.id, colKey: col.key })}
                                          onBlur={(e) => {
                                            setActiveCell((curr) =>
                                              curr?.rowId === row.id && curr?.colKey === col.key ? null : curr
                                            );
                                            if (e.target.value !== String(val)) {
                                              handleCommitCell(row.id, col.key, e.target.value);
                                            }
                                          }}
                                          onKeyDown={(e) => handleCellKeyDown(e, rIdx, cIdx)}
                                          onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                          className={`w-full h-full px-2.5 py-1.5 text-xs bg-transparent focus:outline-none text-slate-900 ${
                                            col.type === 'number' ? 'text-right font-mono tabular-nums' : 'text-left'
                                          }`}
                                        />
                                      )}
                                      {hasAnomaly && (
                                        <button
                                          type="button"
                                          aria-label={`Inspect anomaly in ${col.label}`}
                                          title={cellAnoms.map((a) => a.message).join(' | ')}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setActiveMissingCellKey(null);
                                            setActiveAnomalyPopover({ rowId: row.id, colKey: col.key });
                                          }}
                                          className={`absolute top-0 right-0 w-0 h-0 border-t-[9px] border-l-[9px] border-l-transparent cursor-pointer ${
                                            hasCritical ? 'border-t-rose-600' : 'border-t-amber-500'
                                          }`}
                                        />
                                      )}
                                      {!hasAnomaly && missingFinding && (
                                        <button
                                          type="button"
                                          aria-label={`Inspect missing cell in ${col.label}`}
                                          title={missingFinding.message}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setActiveAnomalyPopover(null);
                                            setActiveMissingCellKey(cellKey);
                                          }}
                                          className="absolute top-0 right-0 w-0 h-0 border-t-[9px] border-l-[9px] border-l-transparent border-t-sky-500 cursor-pointer"
                                        />
                                      )}
                                    </td>
                                  );
                                })}
                                {canWrite && (
                                  <td className="px-2 py-1 text-center">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteRow(row.id)}
                                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="Delete row"
                                    >
                                      <DeleteIcon className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>

                      {/* Excel-Style Column Footer Summary Bar */}
                      {selectedDataset.columnsSchema.length > 0 && (
                        <tfoot className="bg-slate-100 border-t-2 border-slate-300 sticky bottom-0 z-20 text-[11px] tabular-nums">
                          <tr>
                            <td className="px-2 py-2 text-center font-semibold text-slate-700 border-r border-slate-200 sticky left-0 bg-slate-100 z-30">
                              Σ
                            </td>
                            {periods.length > 0 && (
                              <td className="px-2.5 py-2 text-slate-600 font-medium border-r border-slate-200">
                                Summary
                              </td>
                            )}
                            {columnSummaries.map((sumCol) => (
                              <td
                                key={sumCol.key}
                                className="px-2.5 py-1.5 border-r border-slate-200 align-top text-slate-700"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span>n={sumCol.validCount}</span>
                                  <span className={sumCol.blankCount > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}>
                                    Blank: {sumCol.blankCount}
                                  </span>
                                </div>
                                {sumCol.sum !== null && (
                                  <div className="mt-0.5 space-y-0.5 font-mono text-[10px] text-slate-600">
                                    <div className="flex justify-between gap-2">
                                      <span>Sum: {sumCol.sum.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                                      <span>Avg: {sumCol.average?.toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between gap-2 text-slate-500">
                                      <span>Min: {sumCol.min?.toFixed(2)}</span>
                                      <span>Max: {sumCol.max?.toFixed(2)}</span>
                                    </div>
                                  </div>
                                )}
                              </td>
                            ))}
                            {canWrite && <td className="px-2 py-2" />}
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                )}
              </div>

              {showStatsPanel && (
                <DatasetStatsSidePanel
                  datasetName={selectedDataset.name}
                  rows={resolvedRows}
                  schema={selectedDataset.columnsSchema}
                  openAnomalies={openAnomalies}
                  highlightedColKey={highlightedColKey}
                  onSelectColumn={handleSelectColumnFromPanel}
                  onCollapse={() => setShowStatsPanel(false)}
                />
              )}
            </div>
          )}

          {/* SUB-VIEW 2: UNIVERSAL DYNAMIC PIVOT & DISAGGREGATION */}
          {activeSubView === 'pivot' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Dynamic Pivot &amp; Group Breakdown</h3>
                  <p className="text-xs text-slate-500">
                    Slice any numeric or formula column by any category, date, or period column.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Group By Column</label>
                    <select
                      value={pivotGroupCol}
                      onChange={(e) => setPivotGroupCol(e.target.value)}
                      className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      {selectedDataset.columnsSchema.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-500 mb-0.5">Metric Column</label>
                    <select
                      value={pivotMetricCol}
                      onChange={(e) => setPivotMetricCol(e.target.value)}
                      className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                    >
                      <option value="">Row Count Only</option>
                      {selectedDataset.columnsSchema.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Optional condition slicer */}
              {pivotMetricCol && (
                <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-2.5">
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
                      <span className="font-mono text-slate-700">{pivotMetricCol}</span>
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
                        placeholder="Threshold value"
                        className="border border-slate-300 rounded px-2 py-1 text-xs w-28 bg-white"
                      />
                      <select
                        value={pivotBlankHandling}
                        onChange={(e) => setPivotBlankHandling(e.target.value as DatasetBlankHandling)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                      >
                        <option value="exclude">Exclude blanks from denominator</option>
                        <option value="include_in_denominator">Include blanks in denominator</option>
                      </select>
                    </>
                  )}
                </div>
              )}

              {pivotRows.length === 0 ? (
                <p className="text-xs text-slate-500">No rows match the current filter.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold text-slate-700">{pivotGroupCol}</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Rows</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Valid</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Blank</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Sum</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Average</th>
                        <th className="px-3 py-2 text-right font-semibold text-slate-700">Min / Max</th>
                        {pivotUseCondition && pivotMetricCol && (
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Met Condition</th>
                        )}
                        <th className="px-3 py-2 text-left font-semibold text-slate-700 w-44">Visual Scale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {pivotRows.map((g) => {
                        const barBasis = g.average !== null ? Math.abs(g.average) : g.rowCount;
                        const barWidth = Math.min(100, Math.round((barBasis / maxPivotAvg) * 100));
                        return (
                          <tr key={g.groupValue} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-medium text-slate-900">{g.groupValue}</td>
                            <td className="px-3 py-2 text-right text-slate-700">{g.rowCount}</td>
                            <td className="px-3 py-2 text-right text-slate-700">{g.validCount}</td>
                            <td className="px-3 py-2 text-right text-slate-500">{g.blankCount}</td>
                            <td className="px-3 py-2 text-right font-mono text-slate-800">
                              {g.sum !== null ? g.sum.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                              {g.average !== null ? g.average.toFixed(2) : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-600">
                              {g.min !== null && g.max !== null ? `${g.min.toFixed(1)} – ${g.max.toFixed(1)}` : '—'}
                            </td>
                            {pivotUseCondition && pivotMetricCol && (
                              <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                                {g.conditionMatchedPct !== null && g.conditionMatchedPct !== undefined
                                  ? `${g.conditionMatchedPct.toFixed(1)}% (${g.conditionMatchedCount})`
                                  : '—'}
                              </td>
                            )}
                            <td className="px-3 py-2">
                              <div className="w-full h-2.5 bg-slate-100 rounded overflow-hidden">
                                <div className="h-full bg-slate-800 rounded" style={{ width: `${barWidth}%` }} />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* SUB-VIEW 3: UNIVERSAL INDICATOR LINKER */}
          {activeSubView === 'indicator_link' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Connect Data Sheet to Logframe Indicators
                  </h3>
                  <p className="text-xs text-slate-500">
                    Define generic aggregation rules so Period Tracker automatically computes indicator values from this sheet.
                  </p>
                </div>
                {canWrite && projectIndicators.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={mappingIndicatorId}
                      onChange={(e) => handleSelectMappingIndicator(e.target.value)}
                      className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 max-w-[260px]"
                    >
                      <option value="">Select Indicator...</option>
                      {projectIndicators.map((ind) => (
                        <option key={ind.id} value={ind.id}>
                          {ind.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!mappingIndicatorId || savingMapping}
                      onClick={handleSaveIndicatorMapping}
                      className="whitespace-nowrap shrink-0"
                    >
                      {savingMapping ? 'Saving...' : 'Save Indicator Rule'}
                    </Button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Aggregation Type</label>
                  <select
                    value={mappingConfig.aggregationType}
                    onChange={(e) =>
                      setMappingConfig((p) => ({ ...p, aggregationType: e.target.value as DatasetAggregationType }))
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
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Target Column {mappingConfig.aggregationType === 'count' ? '(Optional)' : '*'}
                  </label>
                  <select
                    value={mappingConfig.targetColumn || ''}
                    onChange={(e) => setMappingConfig((p) => ({ ...p, targetColumn: e.target.value }))}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    <option value="">{mappingConfig.aggregationType === 'count' ? 'All Rows' : 'Select column...'}</option>
                    {selectedDataset.columnsSchema.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Period Column (Optional)
                  </label>
                  <select
                    value={mappingConfig.periodColumn || ''}
                    onChange={(e) => setMappingConfig((p) => ({ ...p, periodColumn: e.target.value }))}
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    <option value="">Use Row Period Tag</option>
                    {selectedDataset.columnsSchema.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                {mappingConfig.aggregationType === 'pct_meeting_condition' && (
                  <>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Condition Operator</label>
                      <select
                        value={mappingConfig.conditionOperator || '>='}
                        onChange={(e) =>
                          setMappingConfig((p) => ({
                            ...p,
                            conditionOperator: e.target.value as DatasetConditionOperator
                          }))
                        }
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                      >
                        <option value=">=">&ge; (Greater than or equal)</option>
                        <option value=">">&gt; (Greater than)</option>
                        <option value="<=">&le; (Less than or equal)</option>
                        <option value="<">&lt; (Less than)</option>
                        <option value="=">= (Equals)</option>
                        <option value="!=">&ne; (Not equals)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Condition Value *</label>
                      <input
                        type="text"
                        value={mappingConfig.conditionValue ?? ''}
                        onChange={(e) => setMappingConfig((p) => ({ ...p, conditionValue: e.target.value }))}
                        placeholder="e.g., 5 or Yes"
                        className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Blank / Null Handling</label>
                  <select
                    value={mappingConfig.blankHandling || 'exclude'}
                    onChange={(e) =>
                      setMappingConfig((p) => ({ ...p, blankHandling: e.target.value as DatasetBlankHandling }))
                    }
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                  >
                    <option value="exclude">Exclude blank cells from denominator</option>
                    <option value="include_in_denominator">Include blank cells in denominator</option>
                  </select>
                </div>
              </div>

              {indicatorPreview && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums">
                  <div>
                    <div className="text-[11px] text-slate-500">Computed Result</div>
                    <div className="text-xl font-semibold text-slate-900 mt-0.5">
                      {indicatorPreview.value !== null
                        ? mappingConfig.aggregationType === 'pct_meeting_condition'
                          ? `${indicatorPreview.value.toFixed(1)}%`
                          : indicatorPreview.value.toLocaleString(undefined, { maximumFractionDigits: 2 })
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Matched / Valid</div>
                    <div className="text-base font-semibold text-slate-800 mt-0.5">
                      {indicatorPreview.matchedCount} / {indicatorPreview.nonBlankCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Denominator Used</div>
                    <div className="text-base font-semibold text-slate-800 mt-0.5">{indicatorPreview.denominator}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Blank Cells in Scope</div>
                    <div className="text-base font-semibold text-amber-700 mt-0.5">{indicatorPreview.blankCount}</div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : null}

      {/* ADD / EDIT COLUMN MODAL (WITH FORMULA BUILDER) */}
      {columnModal && selectedDataset && (
        <div className="fixed inset-0 bg-slate-900/45 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveColumnModal}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {columnModal.mode === 'add' ? 'Add Sheet Column' : `Edit Column: ${columnModal.originalKey}`}
              </h3>
              {columnModal.mode === 'edit' && columnModal.originalKey && (
                <button
                  type="button"
                  onClick={() => handleDeleteColumn(columnModal.originalKey!)}
                  className="text-xs text-rose-600 hover:underline cursor-pointer"
                >
                  Delete Column
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Column Name *</label>
                <input
                  type="text"
                  required
                  value={columnModal.label}
                  onChange={(e) => setColumnModal((p) => (p ? { ...p, label: e.target.value } : null))}
                  placeholder="e.g., Achievement_Pct"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Column Type</label>
                <select
                  value={columnModal.type}
                  onChange={(e) =>
                    setColumnModal((p) => (p ? { ...p, type: e.target.value as DatasetColumnType } : null))
                  }
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {Object.entries(COLUMN_TYPE_LABELS).map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {columnModal.type === 'formula' && (
              <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded p-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Formula Expression
                  </label>
                  <input
                    type="text"
                    value={columnModal.formulaExpression}
                    onChange={(e) =>
                      setColumnModal((p) => (p ? { ...p, formulaExpression: e.target.value } : null))
                    }
                    placeholder="e.g., {Actual} / {Target} * 100"
                    className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs font-mono text-slate-900 bg-white"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Supported functions: SUM, AVG, MIN, MAX, COUNT, ROUND, ABS, PCT, IF, AND, OR, COALESCE.
                  </p>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-slate-600 mb-1">Insert Column Reference:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedDataset.columnsSchema
                      .filter((c) => c.key !== columnModal.originalKey)
                      .map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() =>
                            setColumnModal((p) =>
                              p
                                ? {
                                    ...p,
                                    formulaExpression: `${p.formulaExpression}${
                                      p.formulaExpression && !p.formulaExpression.endsWith(' ') ? ' ' : ''
                                    }{${c.label}}`
                                  }
                                : null
                            )
                          }
                          className="px-2 py-0.5 text-[11px] font-mono bg-white border border-slate-300 rounded hover:bg-slate-100 text-slate-800 cursor-pointer"
                        >
                          {`{${c.label}}`}
                        </button>
                      ))}
                  </div>
                </div>

                {resolvedRows.length > 0 && columnModal.formulaExpression.trim() && (
                  <div className="text-xs pt-1 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-slate-600">Row 1 Preview:</span>
                    {formulaPreviewResult?.error ? (
                      <span className="font-mono text-rose-700">{formulaPreviewResult.error}</span>
                    ) : (
                      <span className="font-mono font-semibold text-slate-900">
                        {formulaPreviewResult?.value === null || formulaPreviewResult?.value === undefined
                          ? '(blank)'
                          : String(formulaPreviewResult.value)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setColumnModal(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={savingColumn}>
                {savingColumn ? 'Saving...' : columnModal.mode === 'add' ? 'Add Column' : 'Save Column'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default DatasetsWorkspaceView;
