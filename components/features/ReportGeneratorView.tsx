import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Project,
  Indicator,
  DataPoint,
  MealReport,
  SuccessStory,
  LessonLearned,
  Organisation,
  TheoryOfChangeFramework,
  LogFrameFramework
} from '../../types';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { DocumentReportIcon, DownloadIcon, PlusIcon } from '../../constants';
import { mealApiClient } from '../../services/apiClient';
import { accessControl } from '../../services/authService';
import { calculateIndicatorMetrics } from '../../utils/mneUtils';
import { exportRowsToSpreadsheet } from '../../utils/datasetAnalytics';
import { recordDocumentVersion } from '../../services/versionService';
import { localFirstStore } from '../../services/localFirstDb';
import { toPng } from 'html-to-image';
import {
  dataUrlToUint8Array,
  downloadProjectReportDocx,
  downloadProjectReportPdf,
  LiveReportAnalyticsSummary,
  LiveReportExportPayload,
  LiveReportImageAsset,
  LiveReportIndicatorRow,
  LiveReportPeriodComparison,
  loadImageAssetForDocx
} from '../../utils/docxReportBuilder';
import { IndicatorEntry, LogframeItem, ReportingPeriod } from '../../types';
import DocumentVersionHistoryDrawer from '../ui/DocumentVersionHistoryDrawer';

import type { ReportTemplatePreset } from './ReportTemplatesView';

interface ReportGeneratorViewProps {
  activeProject: Project | null;
  organisation?: Organisation | null;
  projectIndicators: Indicator[];
  allDataPoints: DataPoint[];
  successStories?: SuccessStory[];
  lessonsLearned?: LessonLearned[];
  theoryOfChange?: TheoryOfChangeFramework | null;
  logFrame?: LogFrameFramework | null;
  initialTemplatePreset?: ReportTemplatePreset | null;
  onTemplatePresetConsumed?: () => void;
  onOpenPdfStudio?: () => void;
}

export const ReportGeneratorView: React.FC<ReportGeneratorViewProps> = ({
  activeProject,
  organisation = null,
  projectIndicators = [],
  allDataPoints = [],
  successStories = [],
  lessonsLearned = [],
  theoryOfChange = null,
  logFrame = null,
  initialTemplatePreset = null,
  onTemplatePresetConsumed,
  onOpenPdfStudio
}) => {
  const [viewMode, setViewMode] = useState<'live' | 'archive'>('live');
  const [reports, setReports] = useState<MealReport[]>([]);
  const [activeReport, setActiveReport] = useState<MealReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);

  // Live Project Report & Preview draft state (auto-saved locally in IndexedDB)
  const [liveTitle, setLiveTitle] = useState('');
  const [livePeriod, setLivePeriod] = useState(`${new Date().getFullYear()}-Q${Math.floor(new Date().getMonth() / 3) + 1}`);
  const [liveDonor, setLiveDonor] = useState('');
  const [liveConfidentiality, setLiveConfidentiality] = useState('INTERNAL USE ONLY');
  const [liveSummary, setLiveSummary] = useState('');
  const [liveFindings, setLiveFindings] = useState('');
  const [includeFrameworks, setIncludeFrameworks] = useState(true);
  const [includeIndicatorTable, setIncludeIndicatorTable] = useState(true);
  const [includeSuccessStories, setIncludeSuccessStories] = useState(true);
  const [includeLessonsLearned, setIncludeLessonsLearned] = useState(true);
  const draftLoadedForProjectRef = useRef<string | null>(null);
  const tocDiagramRef = useRef<HTMLDivElement | null>(null);

  // Real live dossier data fetched offline-first for active project
  const [logframeItems, setLogframeItems] = useState<LogframeItem[]>([]);
  const [reportingPeriods, setReportingPeriods] = useState<ReportingPeriod[]>([]);
  const [indicatorEntries, setIndicatorEntries] = useState<IndicatorEntry[]>([]);
  const [analyticsSummary, setAnalyticsSummary] = useState<LiveReportAnalyticsSummary | null>(null);

  // Snapshot modal fields
  const [repTitle, setRepTitle] = useState('');
  const [repType, setRepType] = useState<MealReport['reportType']>('quarterly');
  const [periodStr, setPeriodStr] = useState(`${new Date().getFullYear()}-Q${Math.floor(new Date().getMonth() / 3) + 1}`);
  const [execSummary, setExecSummary] = useState('');
  const [confidentialityLabel, setConfidentialityLabel] = useState<string>('INTERNAL USE ONLY');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const canPublish = accessControl.canPublishReport();

  // Compute real indicator rows strictly from live project data
  const liveIndicatorRows: LiveReportIndicatorRow[] = useMemo(() => {
    return projectIndicators.map(ind => {
      const points = allDataPoints
        .filter(dp => dp.indicatorId === ind.id)
        .sort((a, b) => new Date(b.collectionDate).getTime() - new Date(a.collectionDate).getTime());
      const latest = points[0];
      const m = calculateIndicatorMetrics(ind, latest);
      return {
        indicatorId: ind.id,
        indicatorName: ind.name,
        unit: ind.unitOfMeasure || ind.unit || '',
        baselineValue: ind.baselineValue !== undefined && ind.baselineValue !== '' ? ind.baselineValue : '—',
        targetValue: ind.targetValue !== undefined && ind.targetValue !== '' ? ind.targetValue : '—',
        actualValue: latest?.actualValue !== undefined && latest.actualValue !== '' ? latest.actualValue : 'No Data',
        achievementPct: latest && typeof m.achievementPercentage === 'number' ? m.achievementPercentage : null,
        status: m.status
      };
    });
  }, [projectIndicators, allDataPoints]);

  // Load real Logframe Items, Reporting Periods, Entries, Data Sheets & Questionnaire stats
  useEffect(() => {
    if (!activeProject?.id) {
      setLogframeItems([]);
      setReportingPeriods([]);
      setIndicatorEntries([]);
      setAnalyticsSummary(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const pid = activeProject.id;
      const indIds = projectIndicators.map(i => i.id);
      const [lfRes, rpRes, entRes, dsRes, localDatasetsRows, localQuests, localSubs, localFlags] = await Promise.all([
        mealApiClient.getLogframeItems(pid).catch(() => ({ success: false, data: [] as LogframeItem[] })),
        mealApiClient.getReportingPeriods(pid).catch(() => ({ success: false, data: [] as ReportingPeriod[] })),
        indIds.length > 0
          ? mealApiClient.getIndicatorEntries(indIds).catch(() => ({ success: false, data: [] as IndicatorEntry[] }))
          : Promise.resolve({ success: true, data: [] as IndicatorEntry[] }),
        mealApiClient.getDatasets(pid).catch(() => ({ success: false, data: [] })),
        localFirstStore.getAll('dataset_rows').catch(() => []),
        localFirstStore.getAll('questionnaires', { projectId: pid }).catch(() => []),
        localFirstStore.getAll('form_submissions', { projectId: pid }).catch(() => []),
        localFirstStore.getAll('submission_flags', { projectId: pid }).catch(() => [])
      ]);
      if (cancelled) return;
      setLogframeItems(lfRes.success && Array.isArray(lfRes.data) ? lfRes.data : []);
      setReportingPeriods(rpRes.success && Array.isArray(rpRes.data) ? rpRes.data : []);
      setIndicatorEntries(entRes.success && Array.isArray(entRes.data) ? entRes.data : []);

      const datasets = dsRes.success && Array.isArray(dsRes.data) ? dsRes.data : [];
      const datasetIdSet = new Set(datasets.map((d: any) => d.id));
      const sheetRowCount = localDatasetsRows.filter(r =>
        datasetIdSet.has(String(r.data?.dataset_id || r.data?.datasetId || ''))
      ).length;
      const subCount = localSubs.length;
      const withGps = localSubs.filter(s => {
        const lat = s.data?.gps_lat ?? s.data?.gpsLat;
        const lng = s.data?.gps_lng ?? s.data?.gpsLng;
        return lat !== null && lat !== undefined && lng !== null && lng !== undefined;
      }).length;
      setAnalyticsSummary({
        datasetCount: datasets.length,
        datasetTotalRows: sheetRowCount,
        questionnaireCount: localQuests.length,
        submissionCount: subCount,
        gpsCoveragePct: subCount > 0 ? (withGps / subCount) * 100 : null,
        flaggedSubmissionsCount: localFlags.length
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [activeProject?.id, projectIndicators]);

  const periodComparison: LiveReportPeriodComparison | null = useMemo(() => {
    if (reportingPeriods.length === 0 || projectIndicators.length === 0) return null;
    const sorted = [...reportingPeriods].sort((a, b) => a.sortOrder - b.sortOrder);
    const periodNames = sorted.map(p => p.name);
    const rows = projectIndicators.map(ind => {
      const values: Record<string, string | number> = {};
      sorted.forEach(p => {
        const match = indicatorEntries.find(e => e.indicatorId === ind.id && e.reportingPeriodId === p.id);
        values[p.name] =
          match && match.actualValue !== null && match.actualValue !== undefined ? match.actualValue : '—';
      });
      return { indicatorName: ind.name, values };
    });
    return { periodNames, rows };
  }, [reportingPeriods, projectIndicators, indicatorEntries]);

  // Restore locally auto-saved draft for the active project
  useEffect(() => {
    if (!activeProject?.id) return;
    if (draftLoadedForProjectRef.current === activeProject.id) return;
    draftLoadedForProjectRef.current = activeProject.id;

    let cancelled = false;
    (async () => {
      const cached = await localFirstStore.getAll('ai_reports', { projectId: activeProject.id });
      const draftRow = cached.find(r => r.id === `live_draft_${activeProject.id}`);
      if (cancelled) return;
      if (draftRow?.data) {
        const d = draftRow.data;
        setLiveTitle(d.title || `${activeProject.name} — Progress Report`);
        setLivePeriod(d.reportingPeriod || `${new Date().getFullYear()}-Q${Math.floor(new Date().getMonth() / 3) + 1}`);
        setLiveDonor(d.donorName || '');
        setLiveConfidentiality(d.confidentialityLabel || 'INTERNAL USE ONLY');
        setLiveSummary(d.executiveSummary || '');
        setLiveFindings(d.findings || '');
        setIncludeFrameworks(d.includeFrameworks !== false);
        setIncludeIndicatorTable(d.includeIndicatorTable !== false);
        setIncludeSuccessStories(d.includeSuccessStories !== false);
        setIncludeLessonsLearned(d.includeLessonsLearned !== false);
      } else {
        setLiveTitle(`${activeProject.name} — Progress Report`);
        setLiveDonor('');
        setLiveSummary('');
        setLiveFindings('');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProject?.id, activeProject?.name]);

  // MS-Word-style debounced auto-save to IndexedDB for the Live Report draft
  useEffect(() => {
    if (!activeProject?.id || draftLoadedForProjectRef.current !== activeProject.id) return;
    const timer = window.setTimeout(() => {
      void localFirstStore.putRecord({
        entityType: 'ai_reports',
        id: `live_draft_${activeProject.id}`,
        projectId: activeProject.id,
        organisationId: activeProject.organisationId,
        queueOutbox: false,
        synced: false,
        data: {
          id: `live_draft_${activeProject.id}`,
          project_id: activeProject.id,
          title: liveTitle,
          reportingPeriod: livePeriod,
          donorName: liveDonor,
          confidentialityLabel: liveConfidentiality,
          executiveSummary: liveSummary,
          findings: liveFindings,
          includeFrameworks,
          includeIndicatorTable,
          includeSuccessStories,
          includeLessonsLearned
        }
      });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [
    activeProject?.id,
    activeProject?.organisationId,
    liveTitle,
    livePeriod,
    liveDonor,
    liveConfidentiality,
    liveSummary,
    liveFindings,
    includeFrameworks,
    includeIndicatorTable,
    includeSuccessStories,
    includeLessonsLearned
  ]);

  useEffect(() => {
    if (!initialTemplatePreset || !activeProject) return;
    setRepTitle(`${initialTemplatePreset.name} — ${activeProject.name}`);
    setRepType(initialTemplatePreset.reportType);
    setPeriodStr(initialTemplatePreset.defaultPeriod);
    setConfidentialityLabel(initialTemplatePreset.confidentialityLabel);
    setExecSummary(initialTemplatePreset.summaryTemplate);
    // Also populate live report editor with the chosen template structure
    setLiveTitle(`${initialTemplatePreset.name} — ${activeProject.name}`);
    setLivePeriod(initialTemplatePreset.defaultPeriod);
    setLiveConfidentiality(initialTemplatePreset.confidentialityLabel);
    setLiveSummary(initialTemplatePreset.summaryTemplate);
    setLiveFindings(initialTemplatePreset.findingsTemplate);
    setViewMode('live');
    onTemplatePresetConsumed?.();
  }, [initialTemplatePreset, activeProject, onTemplatePresetConsumed]);

  const loadReports = useCallback(async () => {
    if (!activeProject?.id) {
      setReports([]);
      setActiveReport(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const cached = await localFirstStore.getAll('ai_reports', { projectId: activeProject.id });
        const list = cached
          .map(r => r.data as MealReport)
          .filter(r => r && !r.id.startsWith('live_draft_') && (r.reportType as string) !== 'template' && !r.id.startsWith('rtpl_'));
        setReports(list);
        setActiveReport(prev => (prev && list.find(r => r.id === prev.id)) || list[0] || null);
        return;
      }

      const res = await mealApiClient.getMealReports(activeProject.id);
      if (!res.success) {
        setError(res.error || 'Failed to retrieve MEAL reports from Supabase.');
      } else {
        const list = (res.data || []).filter(
          r => (r.reportType as string) !== 'template' && !r.id.startsWith('rtpl_')
        );
        setReports(list);
        setActiveReport(prev => (prev && list.find(r => r.id === prev.id)) || list[0] || null);
        void localFirstStore.bulkCacheRemote({
          entityType: 'ai_reports',
          projectId: activeProject.id,
          organisationId: activeProject.organisationId,
          rows: list.map(r => ({ ...r }))
        });
      }
    } catch (e: any) {
      setError(e?.message || 'Error querying MEAL reports.');
    } finally {
      setIsLoading(false);
    }
  }, [activeProject?.id, activeProject?.organisationId]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const buildLivePayload = (extras?: {
    tocDiagramImage?: LiveReportImageAsset | null;
    storyImagesById?: Record<string, LiveReportImageAsset[]>;
  }): LiveReportExportPayload => ({
    title: liveTitle.trim() || `${activeProject?.name || 'Project'} — Progress Report`,
    reportingPeriod: livePeriod.trim(),
    donorName: liveDonor.trim() || activeProject?.donorName || undefined,
    organisationName: activeProject?.implementingOrg || organisation?.name || undefined,
    confidentialityLabel: liveConfidentiality,
    preparedBy: accessControl.getCurrentUser().name || 'Project Team',
    executiveSummary: liveSummary,
    findings: liveFindings,
    project: activeProject!,
    includeFrameworks,
    includeIndicatorTable,
    includeSuccessStories,
    includeLessonsLearned,
    theoryOfChange,
    logFrame,
    logframeItems,
    indicators: liveIndicatorRows,
    periodComparison,
    analyticsSummary,
    tocDiagramImage: extras?.tocDiagramImage ?? null,
    storyImagesById: extras?.storyImagesById,
    successStories,
    lessonsLearned
  });

  const handleDownloadDocx = async () => {
    if (!activeProject) return;
    setIsExportingDocx(true);
    setExportNotice(null);
    try {
      let tocDiagramImage: LiveReportImageAsset | null = null;
      if (includeFrameworks && tocDiagramRef.current) {
        try {
          const dataUrl = await toPng(tocDiagramRef.current, { pixelRatio: 2, backgroundColor: '#ffffff' });
          const bytes = dataUrlToUint8Array(dataUrl);
          if (bytes && bytes.length > 0) {
            tocDiagramImage = { bytes, type: 'png', width: 520, height: 220 };
          }
        } catch {
          // Graceful skip if diagram snapshot fails
        }
      }

      const storyImagesById: Record<string, LiveReportImageAsset[]> = {};
      if (includeSuccessStories && successStories.length > 0) {
        for (const s of successStories) {
          if (!s.imageUrls || s.imageUrls.length === 0) continue;
          const loaded: LiveReportImageAsset[] = [];
          for (const url of s.imageUrls.slice(0, 3)) {
            const asset = await loadImageAssetForDocx(url, 380, 240);
            if (asset) loaded.push(asset);
          }
          if (loaded.length > 0) storyImagesById[s.id] = loaded;
        }
      }

      const filename = await downloadProjectReportDocx(buildLivePayload({ tocDiagramImage, storyImagesById }));
      setExportNotice(`Downloaded editable Word document: ${filename}`);
      window.setTimeout(() => setExportNotice(null), 4000);
    } catch (e: any) {
      setError(e?.message || 'Failed to generate .docx report.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleDownloadLivePdf = () => {
    if (!activeProject) return;
    setExportNotice(null);
    try {
      const filename = downloadProjectReportPdf(buildLivePayload());
      setExportNotice(`Downloaded PDF report: ${filename}`);
      window.setTimeout(() => setExportNotice(null), 4000);
    } catch (e: any) {
      setError(e?.message || 'Failed to generate PDF report.');
    }
  };

  const handleSnapshotFromLive = async () => {
    if (!activeProject || !canPublish) return;
    setIsSaving(true);
    setError(null);
    const currentUser = accessControl.getCurrentUser();
    const newReport: MealReport = {
      id: crypto.randomUUID(),
      projectId: activeProject.id,
      title: liveTitle.trim() || `${activeProject.name} — Progress Report`,
      reportType: repType,
      reportingPeriod: livePeriod.trim(),
      executiveSummary: liveSummary.trim() || 'No executive summary entered yet.',
      indicatorSnapshots: liveIndicatorRows.map(r => ({
        indicatorId: r.indicatorId,
        indicatorName: r.indicatorName,
        targetValue: r.targetValue,
        actualValue: r.actualValue,
        achievementPct: r.achievementPct ?? 0,
        status: r.status as any
      })),
      findings: liveFindings.trim() || 'Compiled from live project records.',
      status: 'approved',
      approvedBy: currentUser.name || 'MEAL Lead',
      createdAt: new Date().toISOString(),
      confidentialityLabel: liveConfidentiality
    };

    try {
      await localFirstStore.putRecord({
        entityType: 'ai_reports',
        id: newReport.id,
        projectId: activeProject.id,
        organisationId: activeProject.organisationId,
        queueOutbox: false,
        synced: false,
        data: { ...newReport }
      });

      if (typeof navigator !== 'undefined' && navigator.onLine) {
        const res = await mealApiClient.saveMealReport(newReport);
        if (!res.success) {
          setError(res.error || 'Saved locally, but Supabase sync failed.');
        } else {
          setExportNotice(`Snapshot "${newReport.title}" saved to Supabase & local archive.`);
          await loadReports();
          setActiveReport(newReport);
          setViewMode('archive');
        }
      } else {
        setReports(prev => [newReport, ...prev]);
        setActiveReport(newReport);
        setExportNotice(`Offline: Snapshot "${newReport.title}" saved locally in IndexedDB.`);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleGenerateReport = async () => {
    if (!activeProject || !repTitle.trim()) {
      setModalError('Report title is required.');
      return;
    }
    setModalError(null);
    setIsSaving(true);

    const snapshots = liveIndicatorRows.map(r => ({
      indicatorId: r.indicatorId,
      indicatorName: r.indicatorName,
      targetValue: r.targetValue,
      actualValue: r.actualValue,
      achievementPct: r.achievementPct ?? 0,
      status: r.status as any
    }));

    const currentUser = accessControl.getCurrentUser();
    const newReport: MealReport = {
      id: crypto.randomUUID(),
      projectId: activeProject.id,
      title: repTitle.trim(),
      reportType: repType,
      reportingPeriod: periodStr.trim(),
      executiveSummary: execSummary.trim() || `Official ${repType} MEAL report for ${activeProject.name}.`,
      indicatorSnapshots: snapshots,
      findings: 'Compiled from verified project indicator tracking data.',
      status: 'approved',
      approvedBy: currentUser.name || 'MEAL Lead',
      createdAt: new Date().toISOString(),
      confidentialityLabel
    };

    try {
      const res = await mealApiClient.saveMealReport(newReport);
      if (!res.success) {
        setModalError(res.error || 'Failed to save report snapshot to Supabase.');
        return;
      }

      await recordDocumentVersion({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        entityType: 'meal_report',
        entityId: newReport.id,
        changeSummary: `Generated report snapshot "${newReport.title}" (${newReport.reportingPeriod})`,
        snapshotData: newReport
      });

      await mealApiClient.logAudit({
        organisationId: activeProject.organisationId,
        projectId: activeProject.id,
        actorName: currentUser.name,
        actorRole: currentUser.role,
        action: 'CREATE',
        entityType: 'meal_report',
        entityId: newReport.id,
        details: `Generated official MEAL report snapshot: ${newReport.title}`
      });

      await loadReports();
      setActiveReport(newReport);
      setViewMode('archive');
      setIsGenerating(false);
      setRepTitle('');
      setExecSummary('');
    } catch (e: any) {
      setModalError(e?.message || 'Unexpected error saving report.');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadCsv = () => {
    const rows =
      viewMode === 'live'
        ? liveIndicatorRows.map(s => ({
            Indicator: s.indicatorName,
            Baseline: s.baselineValue,
            Target: s.targetValue,
            'Actual Recorded': s.actualValue,
            'Achievement (%)': s.achievementPct !== null ? s.achievementPct.toFixed(1) : '',
            Status: s.status
          }))
        : (activeReport?.indicatorSnapshots || []).map(s => ({
            Indicator: s.indicatorName,
            Target: s.targetValue,
            'Actual Recorded': s.actualValue,
            'Achievement (%)': s.achievementPct,
            Status: s.status
          }));

    const baseTitle = viewMode === 'live' ? liveTitle || activeProject?.name || 'report' : activeReport?.title || 'report';
    exportRowsToSpreadsheet(
      `${baseTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      rows,
      'csv'
    );
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <p className="text-neutral-600">Please select an active project to preview and export MEAL reports.</p>
      </div>
    );
  }

  const statusColors: Record<string, string> = {
    'On Track': 'bg-emerald-100 text-emerald-800',
    'At Risk': 'bg-amber-100 text-amber-800',
    'Off Track': 'bg-rose-100 text-rose-800',
    'No Data': 'bg-neutral-100 text-neutral-600',
    'N/A': 'bg-neutral-100 text-neutral-600'
  };

  const hasTocOrLf = Boolean(
    theoryOfChange?.impact?.trim() ||
      theoryOfChange?.outcomes?.trim() ||
      theoryOfChange?.outputs?.trim() ||
      theoryOfChange?.activities?.trim() ||
      logFrame?.goal?.trim() ||
      logFrame?.outcomes?.trim() ||
      logFrame?.outputs?.trim() ||
      logFrame?.activities?.trim()
  );

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-center justify-between print:hidden">
          <span><strong>Notice:</strong> {error}</span>
          <button onClick={() => setError(null)} className="underline font-semibold">Dismiss</button>
        </div>
      )}

      {exportNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-medium print:hidden">
          {exportNotice}
        </div>
      )}

      {/* Header */}
      <div className="bg-white p-5 rounded-lg border border-neutral-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3">
          <span className="p-2 bg-amber-50 text-amber-700 rounded-md">
            <DocumentReportIcon className="w-6 h-6" />
          </span>
          <div>
            <h2 className="text-xl font-bold text-neutral-800">Live Project Report &amp; Preview Workspace</h2>
            <p className="text-xs text-neutral-500">
              Auto-saving live document computed strictly from real project records — export offline as Word (.docx) or PDF.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-lg border border-neutral-200 p-0.5 bg-neutral-100">
            <button
              type="button"
              onClick={() => setViewMode('live')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition ${
                viewMode === 'live' ? 'bg-white text-primary shadow-sm' : 'text-neutral-600 hover:text-neutral-800'
              }`}
            >
              Live Report Preview
            </button>
            <button
              type="button"
              onClick={() => setViewMode('archive')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition ${
                viewMode === 'archive' ? 'bg-white text-primary shadow-sm' : 'text-neutral-600 hover:text-neutral-800'
              }`}
            >
              Archived Snapshots ({reports.length})
            </button>
          </div>

          {viewMode === 'live' ? (
            <>
              <Button size="sm" onClick={handleDownloadDocx} disabled={isExportingDocx} leftIcon={<DownloadIcon className="w-4 h-4" />}>
                {isExportingDocx ? 'Building .docx...' : 'Download .docx'}
              </Button>
              <Button size="sm" variant="secondary" onClick={handleDownloadLivePdf} leftIcon={<DownloadIcon className="w-4 h-4" />}>
                Download PDF
              </Button>
              <Button size="sm" variant="secondary" onClick={handlePrint}>
                Print / Save PDF
              </Button>
              <Button size="sm" variant="secondary" onClick={handleDownloadCsv}>
                CSV
              </Button>
              {canPublish && (
                <Button size="sm" variant="secondary" onClick={handleSnapshotFromLive} disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Snapshot'}
                </Button>
              )}
            </>
          ) : (
            <>
              {activeReport && (
                <>
                  <Button size="sm" variant="secondary" onClick={() => setIsHistoryOpen(true)}>
                    Version History
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handleDownloadCsv} leftIcon={<DownloadIcon className="w-4 h-4" />}>
                    Export CSV
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handlePrint}>
                    Print / PDF
                  </Button>
                </>
              )}
              {onOpenPdfStudio && (
                <Button size="sm" variant="secondary" onClick={onOpenPdfStudio} leftIcon={<DocumentReportIcon className="w-4 h-4" />}>
                  PDF Export Studio
                </Button>
              )}
              {canPublish && (
                <Button size="sm" onClick={() => { setModalError(null); setIsGenerating(true); }} leftIcon={<PlusIcon />}>
                  New Snapshot
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {/* LIVE PROJECT REPORT & PREVIEW MODE */}
      {viewMode === 'live' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Editor Controls Panel */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-neutral-200 shadow-sm p-5 space-y-4 print:hidden">
            <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
              <h3 className="text-sm font-bold text-neutral-800">Report Settings &amp; Narrative</h3>
              <span className="text-[10px] font-semibold uppercase text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                Auto-Saved Locally
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Title</label>
              <input
                type="text"
                value={liveTitle}
                onChange={e => setLiveTitle(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                placeholder="e.g., Q4 Project Progress Report"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Reporting Period</label>
                <input
                  type="text"
                  value={livePeriod}
                  onChange={e => setLivePeriod(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                  placeholder="2026-Q4"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Donor / Audience</label>
                <input
                  type="text"
                  value={liveDonor}
                  onChange={e => setLiveDonor(e.target.value)}
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                  placeholder="Optional"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Classification</label>
              <select
                value={liveConfidentiality}
                onChange={e => setLiveConfidentiality(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
              >
                <option value="INTERNAL USE ONLY">INTERNAL USE ONLY</option>
                <option value="CONFIDENTIAL — DONOR & PARTNER">CONFIDENTIAL — DONOR &amp; PARTNER</option>
                <option value="PUBLIC / EXTERNAL BRIEF">PUBLIC / EXTERNAL BRIEF</option>
                <option value="RESTRICTED — SAFEGUARDING">RESTRICTED — SAFEGUARDING</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Executive Summary</label>
              <textarea
                rows={4}
                value={liveSummary}
                onChange={e => setLiveSummary(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                placeholder="Write a concise summary of real progress, achievements, and context..."
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Key Findings &amp; Recommendations</label>
              <textarea
                rows={4}
                value={liveFindings}
                onChange={e => setLiveFindings(e.target.value)}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                placeholder="Document bottlenecks, adaptations, and next-period actions..."
              />
            </div>

            <div className="pt-2 border-t border-neutral-100 space-y-2">
              <div className="text-xs font-semibold text-neutral-700">Included Live Sections</div>
              <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                <input type="checkbox" checked={includeFrameworks} onChange={e => setIncludeFrameworks(e.target.checked)} />
                Theory of Change &amp; LogFrame Summary
              </label>
              <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                <input type="checkbox" checked={includeIndicatorTable} onChange={e => setIncludeIndicatorTable(e.target.checked)} />
                Indicator Performance Table ({liveIndicatorRows.length})
              </label>
              <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                <input type="checkbox" checked={includeSuccessStories} onChange={e => setIncludeSuccessStories(e.target.checked)} />
                Success Stories ({successStories.length})
              </label>
              <label className="flex items-center gap-2 text-xs text-neutral-700 cursor-pointer">
                <input type="checkbox" checked={includeLessonsLearned} onChange={e => setIncludeLessonsLearned(e.target.checked)} />
                Lessons Learned ({lessonsLearned.length})
              </label>
            </div>
          </div>

          {/* Live A4 Document Preview Sheet */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-neutral-200 shadow-lg p-8 sm:p-10 space-y-6 print:shadow-none print:border-none print:p-0">
            {/* Cover & Donor Profile */}
            <div className="border-b-2 border-primary pb-5 space-y-4 report-avoid-break">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <span className="inline-block px-2 py-0.5 mb-2 border border-primary/20 bg-blue-50 text-primary font-bold text-[10px] uppercase tracking-wider">
                    {liveConfidentiality}
                  </span>
                  <h1 className="text-2xl font-black text-neutral-900 leading-tight">
                    {liveTitle.trim() || `${activeProject.name} — Progress Report`}
                  </h1>
                  <p className="text-xs text-neutral-600 mt-1">
                    <strong>Project:</strong> {activeProject.name}
                    {(activeProject.grantCode || activeProject.code) ? ` (${activeProject.grantCode || activeProject.code})` : ''}
                  </p>
                  <p className="text-xs text-neutral-500">
                    {activeProject.implementingOrg || organisation?.name || 'Implementing Organisation'}
                  </p>
                </div>
                <div className="text-left sm:text-right text-xs text-neutral-600 space-y-0.5 shrink-0">
                  <div><strong>Period:</strong> {livePeriod || '—'}</div>
                  {(liveDonor || activeProject.donorName) && (
                    <div><strong>Donor:</strong> {liveDonor || activeProject.donorName}</div>
                  )}
                  {activeProject.sector && <div><strong>Sector:</strong> {activeProject.sector}</div>}
                  <div><strong>Date:</strong> {new Date().toLocaleDateString()}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div><span className="text-slate-500 block">Donor / Funder</span><strong className="text-slate-900">{liveDonor || activeProject.donorName || 'Not specified'}</strong></div>
                <div><span className="text-slate-500 block">Grant Code</span><strong className="text-slate-900 font-mono">{activeProject.grantCode || activeProject.code || '—'}</strong></div>
                <div>
                  <span className="text-slate-500 block">Budget / Funding</span>
                  <strong className="text-slate-900 tabular-nums">
                    {(activeProject.fundingAmount ?? activeProject.budget) !== undefined
                      ? `${Number(activeProject.fundingAmount ?? activeProject.budget).toLocaleString()} ${activeProject.currency || 'USD ($)'}`
                      : 'Not specified'}
                  </strong>
                </div>
                <div><span className="text-slate-500 block">Timeline</span><strong className="text-slate-900">{[activeProject.startDate, activeProject.endDate].filter(Boolean).join(' – ') || '—'}</strong></div>
                <div><span className="text-slate-500 block">Target Location</span><strong className="text-slate-900">{activeProject.targetLocation || activeProject.location || 'Not specified'}</strong></div>
                <div><span className="text-slate-500 block">Implementing Org</span><strong className="text-slate-900">{activeProject.implementingOrg || organisation?.name || 'Not specified'}</strong></div>
              </div>
              {activeProject.description && (
                <p className="text-xs text-slate-700 leading-relaxed">{activeProject.description}</p>
              )}
            </div>

            {/* Section 1 */}
            <section className="space-y-1.5 report-avoid-break">
              <h2 className="text-sm font-bold uppercase tracking-wider text-primary">1. Executive Summary</h2>
              {liveSummary.trim() ? (
                <p className="text-sm text-neutral-800 whitespace-pre-line leading-relaxed">{liveSummary}</p>
              ) : (
                <p className="text-xs italic text-neutral-400">Start typing an executive summary in the left panel to populate this section.</p>
              )}
            </section>

            {/* Section 2: Theory of Change Visual Snapshot & Frameworks */}
            {includeFrameworks && (
              <section className="space-y-3 report-avoid-break">
                <h2 className="text-sm font-bold uppercase tracking-wider text-primary">2. Theory of Change &amp; Strategic Framework</h2>
                {hasTocOrLf || logframeItems.length > 0 ? (
                  <>
                    <div
                      ref={tocDiagramRef}
                      className="p-4 bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-5 gap-2 text-[11px]"
                    >
                      {[
                        { label: 'Inputs', text: theoryOfChange?.inputs, cls: 'bg-slate-50 border-slate-200' },
                        { label: 'Activities', text: theoryOfChange?.activities || logFrame?.activities, cls: 'bg-amber-50 border-amber-200' },
                        { label: 'Outputs', text: theoryOfChange?.outputs || logFrame?.outputs, cls: 'bg-sky-50 border-sky-200' },
                        { label: 'Outcomes', text: theoryOfChange?.outcomes || logFrame?.outcomes, cls: 'bg-indigo-50 border-indigo-200' },
                        { label: 'Impact', text: theoryOfChange?.impact || logFrame?.goal, cls: 'bg-emerald-50 border-emerald-200' }
                      ].map(col => (
                        <div key={col.label} className={`p-2.5 rounded border ${col.cls}`}>
                          <div className="font-bold uppercase tracking-wider text-[9px] text-slate-700 mb-1">{col.label}</div>
                          <p className="text-slate-800 whitespace-pre-line line-clamp-6">{col.text?.trim() || '—'}</p>
                        </div>
                      ))}
                    </div>
                    {theoryOfChange?.assumptions?.trim() && (
                      <div className="p-3 bg-neutral-50 rounded border border-neutral-200 text-xs">
                        <div className="font-bold text-neutral-700 mb-0.5">Key Assumptions</div>
                        <p className="whitespace-pre-line text-neutral-700">{theoryOfChange.assumptions}</p>
                      </div>
                    )}
                    {logframeItems.length > 0 && (
                      <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                            <tr>
                              <th className="p-2">Level</th>
                              <th className="p-2">Statement / Title</th>
                              <th className="p-2">MoV / Notes</th>
                              <th className="p-2">Assumptions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-100">
                            {logframeItems.map(item => (
                              <tr key={item.id}>
                                <td className="p-2 font-semibold uppercase text-[10px] text-slate-600">{item.levelType}</td>
                                <td className="p-2 text-slate-900 font-medium">{item.title}</td>
                                <td className="p-2 text-slate-600">{item.description || '—'}</td>
                                <td className="p-2 text-slate-600">{item.assumptions || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs italic text-neutral-400">No Theory of Change or LogFrame content recorded for this project yet.</p>
                )}
              </section>
            )}

            {/* Section 3: Indicators */}
            {includeIndicatorTable && (
              <section className="space-y-2">
                <h2 className="text-sm font-bold uppercase tracking-wider text-primary">3. Indicator Performance Summary</h2>
                {liveIndicatorRows.length > 0 ? (
                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-primary text-white font-semibold">
                        <tr>
                          <th className="p-2.5">Indicator</th>
                          <th className="p-2.5 text-right">Baseline</th>
                          <th className="p-2.5 text-right">Target</th>
                          <th className="p-2.5 text-right">Latest Actual</th>
                          <th className="p-2.5 text-right">Progress</th>
                          <th className="p-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {liveIndicatorRows.map(row => (
                          <tr key={row.indicatorId} className="hover:bg-neutral-50">
                            <td className="p-2.5 font-semibold text-neutral-900">{row.indicatorName}</td>
                            <td className="p-2.5 text-right font-mono">{String(row.baselineValue)}</td>
                            <td className="p-2.5 text-right font-mono">{String(row.targetValue)}</td>
                            <td className="p-2.5 text-right font-mono font-bold text-neutral-900">{String(row.actualValue)}</td>
                            <td className="p-2.5 text-right font-mono text-primary font-bold">
                              {row.achievementPct !== null ? `${row.achievementPct.toFixed(1)}%` : '—'}
                            </td>
                            <td className="p-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${statusColors[row.status] || 'bg-neutral-100'}`}>
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs italic text-neutral-400">No indicators added to this project yet. Add indicators to populate this table automatically.</p>
                )}
              </section>
            )}

            {/* Section 4: Period Comparison & Data Analytics */}
            {(analyticsSummary || (periodComparison && periodComparison.periodNames.length > 0)) && (
              <section className="space-y-3 report-avoid-break">
                <h2 className="text-sm font-bold uppercase tracking-wider text-primary">4. Period Comparison &amp; Data Analytics</h2>
                {analyticsSummary && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 text-center text-xs">
                    {[
                      ['Data Sheets', analyticsSummary.datasetCount],
                      ['Sheet Rows', analyticsSummary.datasetTotalRows],
                      ['Questionnaires', analyticsSummary.questionnaireCount],
                      ['Submissions', analyticsSummary.submissionCount],
                      ['GPS Coverage', analyticsSummary.gpsCoveragePct !== null ? `${analyticsSummary.gpsCoveragePct.toFixed(1)}%` : '—'],
                      ['Flagged', analyticsSummary.flaggedSubmissionsCount]
                    ].map(([label, val]) => (
                      <div key={String(label)} className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                        <div className="text-[10px] text-slate-500 uppercase tracking-wider">{label}</div>
                        <div className="text-base font-bold text-slate-900 tabular-nums">{val}</div>
                      </div>
                    ))}
                  </div>
                )}
                {periodComparison && periodComparison.periodNames.length > 0 && (
                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                        <tr>
                          <th className="p-2">Indicator</th>
                          {periodComparison.periodNames.map(n => (
                            <th key={n} className="p-2 text-right">{n}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {periodComparison.rows.map((r, i) => (
                          <tr key={`${r.indicatorName}_${i}`}>
                            <td className="p-2 font-medium text-slate-900">{r.indicatorName}</td>
                            {periodComparison.periodNames.map(n => (
                              <td key={n} className="p-2 text-right font-mono text-slate-700">{String(r.values[n] ?? '—')}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}

            {/* Section 5: Success Stories & Field Evidence */}
            {includeSuccessStories && (
              <section className="space-y-2 report-page-break">
                <h2 className="text-sm font-bold uppercase tracking-wider text-primary">5. Success Stories &amp; Field Evidence</h2>
                {successStories.length > 0 ? (
                  <div className="space-y-3">
                    {successStories.map(s => (
                      <div key={s.id} className="p-4 bg-emerald-50/40 rounded-lg border border-emerald-200/80 space-y-2 report-avoid-break">
                        <div className="text-xs font-bold text-neutral-900">
                          {s.title}
                          <span className="font-normal text-neutral-500">
                            {' '}({[s.narratorName, s.locationName, s.dateAdded].filter(Boolean).join(' · ')})
                          </span>
                        </div>
                        <p className="text-xs text-neutral-700 whitespace-pre-line">{s.narrative}</p>
                        {s.imageUrls && s.imageUrls.length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                            {s.imageUrls.map((url, idx) => (
                              <img
                                key={`${s.id}_img_${idx}`}
                                src={url}
                                alt={`${s.title} evidence ${idx + 1}`}
                                className="w-full h-32 object-cover rounded border border-emerald-200"
                              />
                            ))}
                          </div>
                        )}
                        {s.audioUrls && s.audioUrls.length > 0 && (
                          <div className="space-y-1 pt-1 print:hidden">
                            {s.audioUrls.map((aUrl, idx) => (
                              <audio key={`${s.id}_aud_${idx}`} controls src={aUrl} className="w-full h-8" />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs italic text-neutral-400">No success stories recorded yet.</p>
                )}
              </section>
            )}

            {/* Section 6: Lessons Learned */}
            {includeLessonsLearned && (
              <section className="space-y-2 report-avoid-break">
                <h2 className="text-sm font-bold uppercase tracking-wider text-primary">6. Lessons Learned</h2>
                {lessonsLearned.length > 0 ? (
                  <div className="space-y-2">
                    {lessonsLearned.map(l => (
                      <div key={l.id} className="p-3 bg-neutral-50 rounded border border-neutral-200 text-xs">
                        <div className="font-bold text-neutral-900">{l.title} <span className="font-normal text-neutral-500">[{l.category}]</span></div>
                        <p className="text-neutral-700 mt-1 whitespace-pre-line">{l.description}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs italic text-neutral-400">No lessons learned documented yet.</p>
                )}
              </section>
            )}

            {/* Section 7: Findings */}
            <section className="space-y-1.5 report-avoid-break">
              <h2 className="text-sm font-bold uppercase tracking-wider text-primary">7. Key Findings &amp; Recommendations</h2>
              {liveFindings.trim() ? (
                <p className="text-sm text-neutral-800 whitespace-pre-line leading-relaxed">{liveFindings}</p>
              ) : (
                <p className="text-xs italic text-neutral-400">Add findings, bottlenecks, or adaptive management recommendations in the left panel.</p>
              )}
            </section>
          </div>
        </div>
      ) : isLoading ? (
        <div className="p-10 text-center bg-white rounded-lg border border-neutral-200 text-xs text-neutral-500">
          <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary mx-auto mb-2"></div>
          Loading archived MEAL reports...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="space-y-2 print:hidden">
            <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">
              Archived Reports ({reports.length})
            </h3>
            {reports.map(rep => {
              const isSelected = activeReport?.id === rep.id;
              return (
                <div
                  key={rep.id}
                  onClick={() => setActiveReport(rep)}
                  className={`p-3 rounded-lg border cursor-pointer transition text-xs ${
                    isSelected ? 'bg-amber-50 border-amber-300 font-bold' : 'bg-white border-neutral-200 hover:border-neutral-300'
                  }`}
                >
                  <div className="text-[10px] text-neutral-400 uppercase tracking-wider">{rep.reportType}</div>
                  <div className="text-neutral-800 truncate">{rep.title}</div>
                  <div className="text-[10px] text-neutral-500 font-mono mt-1">{rep.reportingPeriod}</div>
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-3">
            {activeReport ? (
              <div className="bg-white p-8 rounded-xl border border-neutral-200 shadow-md space-y-6 print:shadow-none print:border-none print:p-0">
                <div className="border-b-2 border-primary pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-xs uppercase font-extrabold tracking-widest text-primary">
                      Monitoring, Evaluation, Accountability &amp; Learning (MEAL)
                    </span>
                    <h1 className="text-2xl font-black text-neutral-900 mt-1">{activeReport.title}</h1>
                    <p className="text-xs text-neutral-500 font-medium">Project: {activeProject.name}</p>
                  </div>
                  <div className="text-right text-xs text-neutral-500">
                    <div>
                      <span className="inline-block px-2 py-0.5 mb-1 border border-neutral-300 bg-neutral-100 text-neutral-700 font-semibold text-[10px] uppercase tracking-wider">
                        {activeReport.confidentialityLabel || 'INTERNAL USE ONLY'}
                      </span>
                    </div>
                    <div><strong>Period:</strong> {activeReport.reportingPeriod}</div>
                    <div><strong>Status:</strong> <span className="uppercase text-emerald-700 font-bold">{activeReport.status}</span></div>
                    <div><strong>Approved By:</strong> {activeReport.approvedBy || 'Verified'}</div>
                  </div>
                </div>

                <div className="bg-neutral-50 p-4 rounded-lg border border-neutral-200 text-xs leading-relaxed">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1.5">
                    1. Executive Performance Summary
                  </h3>
                  <p className="text-neutral-800">{activeReport.executiveSummary}</p>
                </div>

                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700 mb-2">
                    2. Frozen Indicator Tracking Table (ITT) Snapshot
                  </h3>
                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-neutral-100 text-neutral-700 font-bold border-b">
                        <tr>
                          <th className="p-2.5">Indicator</th>
                          <th className="p-2.5">Target</th>
                          <th className="p-2.5">Actual Recorded</th>
                          <th className="p-2.5">Target Achieved</th>
                          <th className="p-2.5">Official Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100 font-medium">
                        {activeReport.indicatorSnapshots.map(snap => (
                          <tr key={snap.indicatorId} className="hover:bg-neutral-50">
                            <td className="p-2.5 text-neutral-900 font-semibold">{snap.indicatorName}</td>
                            <td className="p-2.5 font-mono">{String(snap.targetValue)}</td>
                            <td className="p-2.5 font-mono font-bold text-neutral-900">{String(snap.actualValue)}</td>
                            <td className="p-2.5 font-mono font-bold text-primary">{snap.achievementPct}%</td>
                            <td className="p-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${statusColors[snap.status] || 'bg-neutral-100'}`}>
                                {snap.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                    3. Key Enablers, Contextual Bottlenecks &amp; Recommendations
                  </h3>
                  <p className="text-xs text-neutral-700 leading-relaxed bg-neutral-50 p-4 rounded-lg border border-neutral-200">
                    {activeReport.findings}
                  </p>
                </div>
              </div>
            ) : (
              <Card className="text-center py-12">
                <p className="text-sm text-neutral-500">No archived reports yet. Click &ldquo;Save Snapshot&rdquo; from Live Report Preview to freeze a version.</p>
              </Card>
            )}
          </div>
        </div>
      )}

      {/* Generate Report Modal */}
      {isGenerating && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-neutral-800">Generate Official MEAL Report Snapshot</h3>
            {modalError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-md">
                {modalError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Title *</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-neutral-300 rounded text-sm focus:ring-2 focus:ring-primary"
                value={repTitle}
                onChange={(e) => setRepTitle(e.target.value)}
                placeholder="e.g., Semi-Annual Performance Progress Report"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Report Type</label>
                <select className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white" value={repType} onChange={(e) => setRepType(e.target.value as any)}>
                  <option value="quarterly">Quarterly Report</option>
                  <option value="annual">Annual Report</option>
                  <option value="monthly">Monthly Progress Report</option>
                  <option value="donor">Donor Compliance Report</option>
                  <option value="custom">Custom Evaluation Report</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">Reporting Period</label>
                <input
                  type="text"
                  className="w-full px-3 py-2 border border-neutral-300 rounded text-xs"
                  value={periodStr}
                  onChange={(e) => setPeriodStr(e.target.value)}
                  placeholder="e.g., Q2 2026"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Confidentiality Classification</label>
              <select
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs bg-white"
                value={confidentialityLabel}
                onChange={(e) => setConfidentialityLabel(e.target.value)}
              >
                <option value="INTERNAL USE ONLY">INTERNAL USE ONLY</option>
                <option value="CONFIDENTIAL — DONOR & PARTNER">CONFIDENTIAL — DONOR &amp; PARTNER</option>
                <option value="PUBLIC / EXTERNAL BRIEF">PUBLIC / EXTERNAL BRIEF</option>
                <option value="RESTRICTED — SAFEGUARDING">RESTRICTED — SAFEGUARDING</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 mb-1">Executive Summary Narrative</label>
              <textarea
                rows={3}
                className="w-full px-3 py-2 border border-neutral-300 rounded text-xs focus:ring-2 focus:ring-primary"
                value={execSummary}
                onChange={(e) => setExecSummary(e.target.value)}
                placeholder="Summary of achievements and operational context..."
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <Button size="sm" variant="secondary" onClick={() => setIsGenerating(false)} disabled={isSaving}>Cancel</Button>
              <Button size="sm" onClick={handleGenerateReport} disabled={isSaving}>
                {isSaving ? 'Saving...' : 'Freeze Snapshot & Save'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {activeReport && (
        <DocumentVersionHistoryDrawer
          isOpen={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          entityType="meal_report"
          entityId={activeReport.id}
          entityTitle={activeReport.title}
          currentLiveSnapshot={activeReport}
          canRestore={canPublish}
          onRestoreSnapshot={async (snap) => {
            const restored: MealReport = {
              ...snap,
              id: activeReport.id,
              projectId: activeProject.id
            } as MealReport;
            const res = await mealApiClient.saveMealReport(restored);
            if (res.success) {
              await loadReports();
              setActiveReport(restored);
            }
            return res.success;
          }}
        />
      )}
    </div>
  );
};

export default ReportGeneratorView;
