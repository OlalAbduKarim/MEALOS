import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Dataset,
  DatasetColumnSchema,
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
  computeCohortPrePostMetrics,
  exportRowsToSpreadsheet,
  parseCsvDatasetText,
  parseExcelBufferToDataset
} from '../../utils/datasetAnalytics';
import Button from '../ui/Button';
import { ArrowUpTrayIcon, DeleteIcon, DownloadIcon, PlusIcon } from '../../constants';

interface DatasetsWorkspaceViewProps {
  activeProject: Project | null;
  projectIndicators: Indicator[];
  onNavigateView?: (view: FeatureViewType | null) => void;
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

  const [loading, setLoading] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Create dataset state
  const [showNewDatasetForm, setShowNewDatasetForm] = useState(false);
  const [newDatasetName, setNewDatasetName] = useState('');
  const [newDatasetColsText, setNewDatasetColsText] = useState(
    'Participant_ID, Gender, School, Intake_Score, Exit_Score, Sessions_Completed'
  );
  const [importingFile, setImportingFile] = useState(false);

  // Manual quick row entry state
  const [showManualEntryRow, setShowManualEntryRow] = useState(false);
  const [manualDraftRow, setManualDraftRow] = useState<Record<string, string>>({});
  const [savingManualRow, setSavingManualRow] = useState(false);
  const [appendingFile, setAppendingFile] = useState(false);

  // Add column inline
  const [newColName, setNewColName] = useState('');

  // Filter rows
  const [searchRowQuery, setSearchRowQuery] = useState('');
  const [periodFilterId, setPeriodFilterId] = useState<string>('all');

  // Pre/Post Indicator Mapping & Disaggregation Panel
  const [mappingIndicatorId, setMappingIndicatorId] = useState<string>('');
  const [mappingConfig, setMappingConfig] = useState<IndicatorDatasetMappingConfig>({
    participantIdCol: '',
    intakeCol: '',
    exitCol: '',
    successRule: 'lte_threshold',
    successThreshold: 10,
    disaggregationCols: []
  });
  const [activeDisaggCol, setActiveDisaggCol] = useState<string>('');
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
      setErrorMsg(dsRes.error || 'Failed to load project datasets.');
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

  // Load rows and indicator mappings when dataset changes
  useEffect(() => {
    if (!selectedDatasetId) {
      setRows([]);
      setMappings([]);
      return;
    }
    let mounted = true;
    async function loadDatasetContent() {
      setLoadingRows(true);
      const [rowsRes, mapRes] = await Promise.all([
        mealApiClient.getDatasetRows(selectedDatasetId),
        mealApiClient.getIndicatorDatasetMappings({ datasetId: selectedDatasetId })
      ]);
      if (!mounted) return;
      if (rowsRes.success) setRows(rowsRes.data || []);
      else setErrorMsg(rowsRes.error || 'Could not load dataset rows.');

      if (mapRes.success) {
        const list = mapRes.data || [];
        setMappings(list);
        if (list.length > 0) {
          setMappingIndicatorId(list[0].indicatorId);
          setMappingConfig(list[0].config);
          setActiveDisaggCol(list[0].config.disaggregationCols?.[0] || '');
        }
      }
      setLoadingRows(false);
    }
    loadDatasetContent();
    return () => {
      mounted = false;
    };
  }, [selectedDatasetId]);

  // Auto-suggest mapping columns when dataset columns load and no saved mapping is active yet
  useEffect(() => {
    if (!selectedDataset) return;
    if (mappings.some((m) => m.indicatorId === mappingIndicatorId)) return;

    const cols = selectedDataset.columnsSchema;
    const findCol = (patterns: RegExp[]) =>
      cols.find((c) => patterns.some((re) => re.test(c.key) || re.test(c.label)))?.key || '';

    const guessedId = findCol([/participant/i, /client/i, /student/i, /id$/i]);
    const guessedIntake = findCol([/intake/i, /pre/i, /baseline/i]);
    const guessedExit = findCol([/exit/i, /post/i, /endline/i]);
    const categoricalCols = cols
      .filter((c) => c.type === 'categorical' || c.type === 'text')
      .map((c) => c.key)
      .filter((k) => k !== guessedId);

    setMappingConfig((prev) => ({
      ...prev,
      participantIdCol: prev.participantIdCol || guessedId,
      intakeCol: prev.intakeCol || guessedIntake,
      exitCol: prev.exitCol || guessedExit,
      disaggregationCols: prev.disaggregationCols.length > 0 ? prev.disaggregationCols : categoricalCols.slice(0, 4)
    }));
    if (!activeDisaggCol && categoricalCols.length > 0) {
      setActiveDisaggCol(categoricalCols[0]);
    }
  }, [selectedDataset, mappings, mappingIndicatorId, activeDisaggCol]);

  const handleSelectMappingIndicator = (nextIndicatorId: string) => {
    setMappingIndicatorId(nextIndicatorId);
    const saved = mappings.find((m) => m.indicatorId === nextIndicatorId);
    if (saved) {
      setMappingConfig(saved.config);
      setActiveDisaggCol(saved.config.disaggregationCols?.[0] || '');
    }
  };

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
        type: /score|age|count|completed|pct|rate/i.test(col)
          ? 'number'
          : /date/i.test(col)
          ? 'date'
          : /gender|sex|school|district|group|status/i.test(col)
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
      setErrorMsg(res.error || 'Failed to create dataset.');
      return;
    }
    setDatasets((prev) => [res.data!, ...prev]);
    setSelectedDatasetId(res.data.id);
    setNewDatasetName('');
    setShowNewDatasetForm(false);
    setNoticeMsg(`Created dataset "${res.data.name}".`);
  };

  const parseSpreadsheetFile = async (file: File): Promise<{ schema: DatasetColumnSchema[]; rows: Record<string, string>[] }> => {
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
        setErrorMsg(dsRes.error || 'Failed to save imported dataset.');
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
        setErrorMsg(insertRes.error || 'Dataset header saved, but row import failed.');
        setImportingFile(false);
        return;
      }

      setDatasets((prev) => [dsRes.data!, ...prev]);
      setSelectedDatasetId(dsRes.data.id);
      setRows(insertRes.data || []);
      setNoticeMsg(`Imported ${insertRes.data?.length || parsedRecords.length} rows (${schema.length} columns in original order) into "${dsRes.data.name}".`);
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

      // Preserve existing column order and append any brand-new columns discovered in CSV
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
          normalized[col.key] = rec[col.key] ?? '';
        });
        return {
          datasetId: activeDataset.id,
          reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
          rowData: normalized
        };
      });

      const insertRes = await mealApiClient.bulkInsertDatasetRows(rowsPayload);
      if (!insertRes.success) {
        setErrorMsg(insertRes.error || 'Failed to append rows to dataset.');
        setAppendingFile(false);
        return;
      }

      setRows((prev) => [...prev, ...(insertRes.data || [])]);
      setNoticeMsg(`Appended ${insertRes.data?.length || parsedRecords.length} rows into "${activeDataset.name}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to append spreadsheet rows.');
    } finally {
      setAppendingFile(false);
    }
  };

  const handleSaveManualDraftRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDataset || !canWrite || savingManualRow) return;
    setSavingManualRow(true);
    setErrorMsg(null);
    const payload: Record<string, string> = {};
    selectedDataset.columnsSchema.forEach((col) => {
      payload[col.key] = manualDraftRow[col.key] ?? '';
    });
    const res = await mealApiClient.saveDatasetRow({
      datasetId: selectedDataset.id,
      reportingPeriodId: periodFilterId !== 'all' ? periodFilterId : null,
      rowData: payload
    });
    setSavingManualRow(false);
    if (!res.success || !res.data) {
      setErrorMsg(res.error || 'Failed to save new row.');
      return;
    }
    setRows((prev) => [res.data!, ...prev]);
    setManualDraftRow({});
    setNoticeMsg('Row added and saved to Supabase.');
  };

  const handleAddEmptyRow = async () => {
    if (!selectedDataset || !canWrite) return;
    const emptyData: Record<string, any> = {};
    selectedDataset.columnsSchema.forEach((c) => {
      emptyData[c.key] = '';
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
    setRows((prev) => [res.data!, ...prev]);
    setNoticeMsg('Blank row added at top of table — enter cell values inline.');
  };

  const handleUpdateCell = async (row: DatasetRow, colKey: string, nextVal: string) => {
    if (!canWrite) return;
    const updatedRowData = { ...row.rowData, [colKey]: nextVal };
    setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, rowData: updatedRowData } : r)));
    const res = await mealApiClient.saveDatasetRow({
      id: row.id,
      datasetId: row.datasetId,
      reportingPeriodId: row.reportingPeriodId,
      rowData: updatedRowData
    });
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to save cell edit.');
    } else {
      setNoticeMsg('Cell saved.');
    }
  };

  const handleDeleteRow = async (rowId: string) => {
    const res = await mealApiClient.deleteDatasetRow(rowId);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to delete row.');
      return;
    }
    setRows((prev) => prev.filter((r) => r.id !== rowId));
  };

  const handleAddColumn = async () => {
    if (!selectedDataset || !newColName.trim() || !canWrite) return;
    const key = newColName.trim();
    if (selectedDataset.columnsSchema.some((c) => c.key === key)) return;
    const nextSchema: DatasetColumnSchema[] = [
      ...selectedDataset.columnsSchema,
      { key, label: key, type: 'text' }
    ];
    const res = await mealApiClient.saveDataset({
      ...selectedDataset,
      columnsSchema: nextSchema
    });
    if (res.success && res.data) {
      setDatasets((prev) => prev.map((d) => (d.id === res.data!.id ? res.data! : d)));
      setNewColName('');
    }
  };

  const handleDeleteDataset = async () => {
    if (!selectedDataset) return;
    const res = await mealApiClient.deleteDataset(selectedDataset.id);
    if (!res.success) {
      setErrorMsg(res.error || 'Failed to delete dataset.');
      return;
    }
    const remaining = datasets.filter((d) => d.id !== selectedDataset.id);
    setDatasets(remaining);
    setSelectedDatasetId(remaining[0]?.id || '');
    setNoticeMsg(`Deleted dataset "${selectedDataset.name}".`);
  };

  const handleSaveIndicatorMapping = async () => {
    if (!selectedDataset || !mappingIndicatorId || savingMapping) return;
    setSavingMapping(true);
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
    setNoticeMsg('Saved dataset-to-indicator mapping.');
  };

  const filteredRows = useMemo(() => {
    let list = rows;
    if (periodFilterId !== 'all') {
      list = list.filter((r) => r.reportingPeriodId === periodFilterId);
    }
    const q = searchRowQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((r) =>
      Object.values(r.rowData || {}).some((v) => String(v ?? '').toLowerCase().includes(q))
    );
  }, [rows, periodFilterId, searchRowQuery]);

  const cohortSummary = useMemo(() => {
    if (!mappingConfig.exitCol) return null;
    return computeCohortPrePostMetrics(filteredRows, mappingConfig, activeDisaggCol || undefined);
  }, [filteredRows, mappingConfig, activeDisaggCol]);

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
      selectedDataset.name
    );
  };

  if (!activeProject) {
    return (
      <div className="p-8 bg-white border border-slate-200 rounded-lg text-center m-6">
        <p className="text-sm text-slate-600">Select a project to upload or manage participant-level datasets.</p>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Datasets, Pre/Post & Dropout Honesty</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Import CSV/Excel or enter participant rows directly. Missing exits are automatically flagged so retention gaps are never hidden.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateView && (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => onNavigateView('data_period_tracking')}
                className="whitespace-nowrap shrink-0"
              >
                Period Tracking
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
                New Dataset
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
        <div className="bg-rose-50 border border-rose-200 rounded-md px-4 py-2.5 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-md px-4 py-2.5 text-xs text-emerald-800">
          {noticeMsg}
        </div>
      )}

      {/* New Empty Dataset Creator */}
      {showNewDatasetForm && canWrite && (
        <form onSubmit={handleCreateManualDataset} className="bg-white border border-slate-300 rounded-lg p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Dataset Name *</label>
              <input
                type="text"
                required
                value={newDatasetName}
                onChange={(e) => setNewDatasetName(e.target.value)}
                placeholder="e.g., Cohort 2 Youth GAD-7 Roster"
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Columns (comma-separated)</label>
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
              Create Dataset
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2">
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
          <div className="h-9 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : datasets.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-800">No datasets in this project yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Upload a participant CSV or Excel sheet (e.g., Intake & Exit scores with Gender/School columns) or create a blank table to start tracking dropouts and disaggregations.
          </p>
        </div>
      ) : selectedDataset ? (
        <>
          {/* Dataset Switcher & Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedDatasetId}
                onChange={(e) => setSelectedDatasetId(e.target.value)}
                className="border border-slate-300 rounded px-3 py-1.5 text-xs font-semibold text-slate-900 bg-white"
              >
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.sourceType.replace('_', ' ')})
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={searchRowQuery}
                onChange={(e) => setSearchRowQuery(e.target.value)}
                placeholder="Search rows..."
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs text-slate-900 w-44"
              />

              {periods.length > 0 && (
                <select
                  value={periodFilterId}
                  onChange={(e) => setPeriodFilterId(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-800"
                >
                  <option value="all">All Periods</option>
                  {periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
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
              >
                Export .xlsx
              </Button>
              <Button size="sm" variant="secondary" onClick={() => handleExportDataset('csv')}>
                Export .csv
              </Button>
              {canWrite && (
                <Button size="sm" variant="danger" onClick={handleDeleteDataset}>
                  Delete Dataset
                </Button>
              )}
            </div>
          </div>

          {/* PRE/POST DROPOUT HONESTY & ONE-CLICK DISAGGREGATION PANEL */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Pre / Post Outcome & Dropout Honesty Calculator
                </h3>
                <p className="text-xs text-slate-500">
                  Compares Completers-only results against the True Enrolled Cohort (including blank/NULL exits) and breaks results down by equity groups.
                </p>
              </div>
              {canWrite && projectIndicators.length > 0 && (
                <div className="flex items-center gap-2">
                  <select
                    value={mappingIndicatorId}
                    onChange={(e) => handleSelectMappingIndicator(e.target.value)}
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 max-w-[220px]"
                  >
                    <option value="">Map to Indicator (Optional)...</option>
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
                    {savingMapping ? 'Saving...' : 'Save Mapping'}
                  </Button>
                </div>
              )}
            </div>

            {/* Mapping Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Participant ID Col</label>
                <select
                  value={mappingConfig.participantIdCol || ''}
                  onChange={(e) => setMappingConfig((p) => ({ ...p, participantIdCol: e.target.value }))}
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">None</option>
                  {selectedDataset.columnsSchema.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Intake / Pre Column</label>
                <select
                  value={mappingConfig.intakeCol || ''}
                  onChange={(e) => setMappingConfig((p) => ({ ...p, intakeCol: e.target.value }))}
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">Select column...</option>
                  {selectedDataset.columnsSchema.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Exit / Post Column *</label>
                <select
                  value={mappingConfig.exitCol || ''}
                  onChange={(e) => setMappingConfig((p) => ({ ...p, exitCol: e.target.value }))}
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">Select column...</option>
                  {selectedDataset.columnsSchema.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Success Rule</label>
                <select
                  value={mappingConfig.successRule || 'lte_threshold'}
                  onChange={(e) =>
                    setMappingConfig((p) => ({ ...p, successRule: e.target.value as any }))
                  }
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="lte_threshold">Exit ≤ Threshold (e.g., GAD-7 &lt; 10)</option>
                  <option value="gte_threshold">Exit ≥ Threshold (e.g., Score ≥ 70)</option>
                  <option value="dropped_by_pct">Dropped by ≥ % from Intake</option>
                  <option value="improved">Exit &gt; Intake (Any Gain)</option>
                  <option value="improved_decrease">Exit &lt; Intake (Any Reduction)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Threshold / %</label>
                <input
                  type="number"
                  step="any"
                  value={mappingConfig.successThreshold ?? ''}
                  onChange={(e) =>
                    setMappingConfig((p) => ({
                      ...p,
                      successThreshold: e.target.value === '' ? undefined : Number(e.target.value)
                    }))
                  }
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs text-slate-900 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Disaggregate By</label>
                <select
                  value={activeDisaggCol}
                  onChange={(e) => setActiveDisaggCol(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white text-slate-900"
                >
                  <option value="">None (Overall Only)</option>
                  {selectedDataset.columnsSchema.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Side-by-Side Honesty Metrics */}
            {cohortSummary && cohortSummary.totalEnrolled > 0 ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="text-[11px] font-medium text-slate-600">
                      Success Rate (Completers Only)
                    </div>
                    <div className="text-2xl font-semibold text-slate-900 mt-1">
                      {cohortSummary.completersSuccessRatePct !== null
                        ? `${cohortSummary.completersSuccessRatePct.toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {cohortSummary.completersSuccessCount} of {cohortSummary.completersCount} completers
                    </div>
                  </div>

                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="text-[11px] font-medium text-slate-600">
                      True Cohort Success Rate (Incl. Dropouts)
                    </div>
                    <div className="text-2xl font-semibold text-indigo-700 mt-1">
                      {cohortSummary.trueCohortSuccessRatePct !== null
                        ? `${cohortSummary.trueCohortSuccessRatePct.toFixed(1)}%`
                        : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {cohortSummary.completersSuccessCount} of {cohortSummary.totalEnrolled} enrolled
                      {cohortSummary.gapPercentagePoints !== null && cohortSummary.gapPercentagePoints > 0.1 && (
                        <span> · {cohortSummary.gapPercentagePoints.toFixed(1)}pp gap</span>
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="text-[11px] font-medium text-slate-600">
                      Dropout / Missing Exit Rate
                    </div>
                    <div
                      className={`text-2xl font-semibold mt-1 ${
                        cohortSummary.dropoutRatePct >= 20 ? 'text-rose-700' : 'text-amber-700'
                      }`}
                    >
                      {cohortSummary.dropoutRatePct.toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {cohortSummary.dropoutCount} dropped out · {cohortSummary.retentionRatePct.toFixed(1)}% retained
                    </div>
                  </div>

                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="text-[11px] font-medium text-slate-600">
                      Mean Intake → Mean Exit
                    </div>
                    <div className="text-xl font-semibold text-slate-900 mt-1">
                      {cohortSummary.meanIntake !== null ? cohortSummary.meanIntake.toFixed(2) : '—'}
                      {' → '}
                      {cohortSummary.meanExit !== null ? cohortSummary.meanExit.toFixed(2) : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Mean paired shift:{' '}
                      {cohortSummary.meanChange !== null
                        ? `${cohortSummary.meanChange > 0 ? '+' : ''}${cohortSummary.meanChange.toFixed(2)}`
                        : '—'}
                    </div>
                  </div>
                </div>

                {cohortSummary.equityAlert && (
                  <div className="bg-amber-50 border border-amber-300 rounded-md px-4 py-2.5 text-xs text-amber-950 font-medium">
                    {cohortSummary.equityAlert}
                  </div>
                )}

                {/* Disaggregation Breakdown Table */}
                {cohortSummary.disaggregated.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="min-w-full divide-y divide-slate-200 text-xs tabular-nums">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold text-slate-700">
                            {activeDisaggCol} Group
                          </th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Enrolled</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Completers</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Dropouts</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Dropout %</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Completers Success</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">True Cohort Success</th>
                          <th className="px-3 py-2 text-right font-semibold text-slate-700">Mean Pre → Post</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 bg-white">
                        {cohortSummary.disaggregated.map((g) => (
                          <tr key={g.groupValue} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-medium text-slate-900">{g.groupValue}</td>
                            <td className="px-3 py-2 text-right text-slate-700">{g.enrolledCount}</td>
                            <td className="px-3 py-2 text-right text-slate-700">{g.completersCount}</td>
                            <td className="px-3 py-2 text-right text-slate-700">{g.dropoutCount}</td>
                            <td
                              className={`px-3 py-2 text-right font-medium ${
                                g.dropoutRatePct >= 25 ? 'text-rose-700' : 'text-slate-700'
                              }`}
                            >
                              {g.dropoutRatePct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2 text-right text-slate-800">
                              {g.completersSuccessRatePct !== null ? `${g.completersSuccessRatePct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold text-indigo-700">
                              {g.trueCohortSuccessRatePct !== null ? `${g.trueCohortSuccessRatePct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="px-3 py-2 text-right text-slate-600">
                              {g.meanIntake !== null ? g.meanIntake.toFixed(1) : '—'} →{' '}
                              {g.meanExit !== null ? g.meanExit.toFixed(1) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-3">
                Select your Intake and Exit score columns above to calculate Completers vs. True Cohort success and dropout rates.
              </div>
            )}
          </div>

          {/* ROW-LEVEL DATA TABLE */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 tabular-nums">
                Participant Rows ({filteredRows.length}) — {selectedDataset.columnsSchema.length} Columns
              </span>
              {canWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={newColName}
                      onChange={(e) => setNewColName(e.target.value)}
                      placeholder="New column..."
                      className="border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900 w-32"
                    />
                    <Button size="sm" variant="secondary" disabled={!newColName.trim()} onClick={handleAddColumn}>
                      + Col
                    </Button>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setShowManualEntryRow((v) => !v);
                      setManualDraftRow({});
                    }}
                  >
                    {showManualEntryRow ? 'Close Entry Form' : '+ Enter Row Form'}
                  </Button>
                  <Button size="sm" variant="primary" leftIcon={<PlusIcon className="w-3.5 h-3.5" />} onClick={handleAddEmptyRow}>
                    Add Blank Row
                  </Button>
                </div>
              )}
            </div>

            {showManualEntryRow && canWrite && (
              <form onSubmit={handleSaveManualDraftRow} className="p-3 bg-sky-50/70 border-b border-slate-200 space-y-2">
                <div className="text-[11px] font-semibold text-slate-700">
                  Enter New Data Row ({selectedDataset.name})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {selectedDataset.columnsSchema.map((col) => (
                    <div key={col.key}>
                      <label className="block text-[10px] font-medium text-slate-600 truncate mb-0.5" title={col.label}>
                        {col.label}
                      </label>
                      <input
                        type="text"
                        value={manualDraftRow[col.key] ?? ''}
                        onChange={(e) =>
                          setManualDraftRow((prev) => ({ ...prev, [col.key]: e.target.value }))
                        }
                        placeholder={col.type === 'number' ? 'Numeric value' : 'Enter value'}
                        className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white text-slate-900"
                      />
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setShowManualEntryRow(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" variant="primary" disabled={savingManualRow}>
                    {savingManualRow ? 'Saving Row...' : 'Save Row'}
                  </Button>
                </div>
              </form>
            )}

            {loadingRows ? (
              <div className="p-6 space-y-2">
                <div className="h-8 bg-slate-100 rounded animate-pulse" />
                <div className="h-8 bg-slate-100 rounded animate-pulse" />
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[420px]">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold text-slate-500 w-10">#</th>
                      {selectedDataset.columnsSchema.map((col) => (
                        <th key={col.key} className="px-3 py-2 text-left font-semibold text-slate-700 whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                      {canWrite && <th className="px-3 py-2 text-right font-semibold text-slate-500 w-16">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={selectedDataset.columnsSchema.length + 2}
                          className="px-4 py-8 text-center text-slate-500"
                        >
                          No rows yet. Click "Add Row" above to begin entering records.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row, rIdx) => (
                        <tr key={row.id} className="hover:bg-slate-50">
                          <td className="px-3 py-1.5 text-slate-400 font-mono tabular-nums">{rIdx + 1}</td>
                          {selectedDataset.columnsSchema.map((col) => {
                            const val = row.rowData?.[col.key] ?? '';
                            const isExitNull =
                              col.key === mappingConfig.exitCol && String(val).trim() === '';
                            return (
                              <td
                                key={col.key}
                                className={`px-2 py-1 min-w-[110px] ${
                                  isExitNull ? 'bg-amber-50/70' : ''
                                }`}
                              >
                                <input
                                  type="text"
                                  disabled={!canWrite}
                                  defaultValue={String(val)}
                                  key={`${row.id}_${col.key}_${val}`}
                                  onBlur={(e) => {
                                    if (e.target.value !== String(val)) {
                                      handleUpdateCell(row, col.key, e.target.value);
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      (e.currentTarget as HTMLInputElement).blur();
                                    }
                                  }}
                                  placeholder={isExitNull ? 'Dropout / NULL' : ''}
                                  className="w-full bg-transparent border border-transparent hover:border-slate-300 focus:border-slate-500 focus:bg-white rounded px-1.5 py-1 text-xs text-slate-900 tabular-nums"
                                />
                              </td>
                            );
                          })}
                          {canWrite && (
                            <td className="px-3 py-1.5 text-right">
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
};

export default DatasetsWorkspaceView;
