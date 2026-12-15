import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FeatureViewType,
  Questionnaire,
  QuestionnaireQuestion,
  StudioFormSubmission,
  StudioSubmissionReviewStatus,
  SubmissionFlag
} from '../../types';
import { fieldStudioService } from '../../services/fieldStudioService';
import {
  fieldOfflineSync,
  isLocalBlobToken,
  PendingSyncSubmissionRow,
  subscribeOfflineQueueChange
} from '../../services/fieldOfflineDb';
import {
  formatGridCellValue
} from '../../utils/questionnaireEngine';
import {
  exportQuestionnaireData,
  ExportScopeOption,
  QuestionnaireExportFormat
} from '../../utils/exportEngine';
import Button from '../ui/Button';

interface CollectionDashboardTabProps {
  questionnaire: Questionnaire;
  submissions: StudioFormSubmission[];
  isLoading: boolean;
  onRefresh: () => Promise<void>;
  onNavigateView?: (view: FeatureViewType) => void;
}

type FilterTab = 'all' | 'flagged' | 'pending' | 'approved' | 'rejected';

const FLAG_LABELS: Record<SubmissionFlag['flagType'], string> = {
  TOO_FAST: 'Completed Too Fast',
  GPS_MISSING: 'Missing GPS',
  GPS_LOW_ACCURACY: 'Low GPS Accuracy',
  GPS_DUPLICATE_CLUSTER: 'GPS Cluster Overlap',
  ODD_HOURS: 'Odd-Hour Entry',
  STRAIGHT_LINING: 'Straight-Lining Pattern'
};

const MediaValueRenderer: React.FC<{
  question: QuestionnaireQuestion;
  value: any;
}> = ({ question, value }) => {
  const [resolvedUrls, setResolvedUrls] = useState<string[]>([]);
  const [zoomed, setZoomed] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const objectUrls: string[] = [];

    const load = async () => {
      if (question.type !== 'image' && question.type !== 'audio') return;
      const tokens: string[] = Array.isArray(value)
        ? value.filter(Boolean)
        : typeof value === 'string' && value
          ? [value]
          : [];
      const urls: string[] = [];
      for (const token of tokens) {
        if (isLocalBlobToken(token)) {
          const row = await fieldOfflineSync.getMediaBlob(token);
          if (row?.blob) {
            const url = URL.createObjectURL(row.blob);
            objectUrls.push(url);
            urls.push(url);
          }
        } else {
          const signed = await fieldStudioService.getSignedMediaUrl(token);
          if (signed) urls.push(signed);
        }
      }
      if (active) setResolvedUrls(urls);
    };

    load();
    return () => {
      active = false;
      objectUrls.forEach(u => URL.revokeObjectURL(u));
    };
  }, [question.type, JSON.stringify(value)]);

  if (value === null || value === undefined || value === '') {
    return <span className="text-slate-400 italic">No response</span>;
  }

  if (question.type === 'image') {
    return resolvedUrls.length > 0 ? (
      <div className="flex flex-wrap gap-2 mt-1">
        {resolvedUrls.map((src, i) => (
          <React.Fragment key={i}>
            <img
              src={src}
              alt={`${question.label} ${i + 1}`}
              onClick={() => setZoomed(src)}
              className="w-24 h-24 object-cover rounded-md border border-slate-200 cursor-zoom-in"
            />
          </React.Fragment>
        ))}
        {zoomed && (
          <div
            className="fixed inset-0 z-[130] bg-slate-950/85 flex items-center justify-center p-4"
            onClick={() => setZoomed(null)}
          >
            <img src={zoomed} alt="Zoomed field evidence" className="max-h-[85vh] rounded-lg shadow-2xl" />
          </div>
        )}
      </div>
    ) : (
      <span className="text-xs text-slate-500">Loading secured image(s)...</span>
    );
  }

  if (question.type === 'audio') {
    return resolvedUrls.length > 0 ? (
      <div className="space-y-1.5 mt-1">
        {resolvedUrls.map((src, i) => (
          <audio key={i} controls src={src} className="w-full h-9" />
        ))}
      </div>
    ) : (
      <span className="text-xs text-slate-500">Loading secured audio recording...</span>
    );
  }

  if (question.type === 'multiple_choice_grid' && typeof value === 'object' && !Array.isArray(value)) {
    const gridMap = value as Record<string, unknown>;
    const rows = question.gridRows || [];
    const entries =
      rows.length > 0
        ? rows.map(row => ({
            id: row.id,
            label: row.label,
            val: formatGridCellValue(gridMap[row.id] ?? gridMap[row.key])
          }))
        : Object.entries(gridMap).map(([k, v]) => ({
            id: k,
            label: k,
            val: formatGridCellValue(v)
          }));

    if (entries.length === 0) {
      return <span className="text-slate-400 italic">No response</span>;
    }

    return (
      <div className="mt-1.5 border border-slate-200 rounded-md overflow-hidden divide-y divide-slate-200 bg-slate-50/50">
        {entries.map(item => (
          <div key={item.id} className="px-3 py-1.5 flex items-start justify-between gap-4 text-xs">
            <span className="text-slate-600">{item.label}</span>
            <span className="font-semibold text-slate-900 text-right">
              {item.val || <span className="text-slate-400 font-normal">—</span>}
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (typeof value === 'object' && 'lat' in value && 'lng' in value) {
    return (
      <span className="tabular-nums text-slate-800">
        {value.lat}, {value.lng} {value.accuracy ? `(±${value.accuracy}m)` : ''}
      </span>
    );
  }

  if (Array.isArray(value)) {
    return <span className="text-slate-800">{value.join('; ')}</span>;
  }

  if (typeof value === 'object') {
    const pairs = Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${formatGridCellValue(v)}`)
      .filter(Boolean);
    return <span className="text-slate-800">{pairs.join(' · ') || '—'}</span>;
  }

  return <span className="text-slate-800 whitespace-pre-wrap">{String(value)}</span>;
};

const flattenSearchableText = (val: unknown): string => {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) return val.map(flattenSearchableText).join(' ');
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>)
      .map(flattenSearchableText)
      .join(' ');
  }
  return String(val);
};

export const CollectionDashboardTab: React.FC<CollectionDashboardTabProps> = ({
  questionnaire,
  submissions,
  isLoading,
  onRefresh,
  onNavigateView
}) => {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSubId, setSelectedSubId] = useState<string | null>(null);
  const [pendingOfflineRows, setPendingOfflineRows] = useState<PendingSyncSubmissionRow[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isPushingDataset, setIsPushingDataset] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportScope, setExportScope] = useState<ExportScopeOption>('filtered');
  const [isExporting, setIsExporting] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Promote to Success Story inline modal inside drawer
  const [isPromotingStory, setIsPromotingStory] = useState(false);
  const [storyTitle, setStoryTitle] = useState('');
  const [storyNarrative, setStoryNarrative] = useState('');
  const [storyNarrator, setStoryNarrator] = useState('');
  const [storyLocation, setStoryLocation] = useState('');
  const [isSavingStory, setIsSavingStory] = useState(false);

  const loadPending = async () => {
    const rows = await fieldOfflineSync.listPendingSubmissions(
      questionnaire.projectId,
      questionnaire.id
    );
    setPendingOfflineRows(rows);
  };

  useEffect(() => {
    loadPending();
    return subscribeOfflineQueueChange(() => {
      loadPending();
    });
  }, [questionnaire.id, questionnaire.projectId]);

  const allQuestions = useMemo(
    () => (questionnaire.schema?.sections || []).flatMap(s => s.questions || []),
    [questionnaire.schema]
  );

  const kpis = useMemo(() => {
    const total = submissions.length;
    const approved = submissions.filter(s => s.reviewStatus === 'approved').length;
    const flagged = submissions.filter(
      s => s.reviewStatus === 'flagged' || (s.flags || []).some(f => !f.resolved)
    ).length;
    const withDuration = submissions.filter(s => s.durationSeconds > 0);
    const avgDuration =
      withDuration.length > 0
        ? Math.round(withDuration.reduce((sum, s) => sum + s.durationSeconds, 0) / withDuration.length)
        : 0;
    const withGps = submissions.filter(s => s.gpsLat !== null && s.gpsLat !== undefined && s.gpsLng !== null && s.gpsLng !== undefined).length;
    const gpsPct = total > 0 ? Math.round((withGps / total) * 100) : 0;

    return {
      total,
      pendingOffline: pendingOfflineRows.length,
      approved,
      flagged,
      avgDuration,
      gpsPct
    };
  }, [submissions, pendingOfflineRows.length]);

  const filteredSubmissions = useMemo(() => {
    return submissions.filter(sub => {
      const hasOpenFlags = (sub.flags || []).some(f => !f.resolved);
      if (filterTab === 'flagged' && sub.reviewStatus !== 'flagged' && !hasOpenFlags) return false;
      if (filterTab === 'pending' && sub.reviewStatus !== 'pending') return false;
      if (filterTab === 'approved' && sub.reviewStatus !== 'approved') return false;
      if (filterTab === 'rejected' && sub.reviewStatus !== 'rejected') return false;

      if (searchTerm.trim()) {
        const needle = searchTerm.toLowerCase();
        const matchesMeta =
          sub.collectorName.toLowerCase().includes(needle) ||
          sub.id.toLowerCase().includes(needle) ||
          (sub.terminationReason || '').toLowerCase().includes(needle);
        const matchesAnswers = Object.values(sub.answers || {}).some(v =>
          flattenSearchableText(v).toLowerCase().includes(needle)
        );
        return matchesMeta || matchesAnswers;
      }
      return true;
    });
  }, [submissions, filterTab, searchTerm]);

  const selectedSubmission = useMemo(
    () => submissions.find(s => s.id === selectedSubId) || null,
    [submissions, selectedSubId]
  );

  const handleSyncOfflineNow = async () => {
    setIsSyncing(true);
    setActionMessage(null);
    try {
      const lookup = new Map([[questionnaire.id, questionnaire]]);
      const res = await fieldOfflineSync.syncAllPending({
        projectId: questionnaire.projectId,
        questionnaireLookup: lookup
      });
      await Promise.all([loadPending(), onRefresh()]);
      setActionMessage({
        type: res.failedCount > 0 ? 'error' : 'success',
        text:
          res.failedCount > 0
            ? `Synced ${res.syncedSubmissions} submission(s), ${res.failedCount} failed: ${res.errors[0] || ''}`
            : `Synced ${res.syncedSubmissions} offline submission(s) cleanly.`
      });
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const approvedSubmissions = useMemo(
    () => submissions.filter(s => s.reviewStatus === 'approved'),
    [submissions]
  );

  const exportTargetSubmissions = useMemo(() => {
    if (exportScope === 'all') return submissions;
    if (exportScope === 'approved') return approvedSubmissions;
    return filteredSubmissions;
  }, [exportScope, submissions, approvedSubmissions, filteredSubmissions]);

  const exportScopeLabel =
    exportScope === 'all'
      ? 'All Submissions'
      : exportScope === 'approved'
        ? 'Approved Submissions Only'
        : 'Filtered View';

  const handleExportFormat = async (format: QuestionnaireExportFormat) => {
    if (exportTargetSubmissions.length === 0 || isExporting) return;
    setIsExporting(true);
    setActionMessage(null);
    try {
      await exportQuestionnaireData(
        format,
        questionnaire,
        exportTargetSubmissions,
        exportScopeLabel
      );
      setExportMenuOpen(false);
      const count = exportTargetSubmissions.length;
      const formatNotices: Record<QuestionnaireExportFormat, string> = {
        xlsx: `Exported ${count} submission(s) to Excel (.xlsx) with Submissions Data, Codebook, and Summary sheets.`,
        csv: `Exported ${count} submission(s) to flat UTF-8 CSV (${exportScopeLabel}).`,
        r: `Exported R bundle (.zip with data.csv and import_to_R.R) for ${count} submission(s).`,
        spss: `Exported SPSS bundle (.zip with spss_data.csv and import_to_spss.sps) for ${count} submission(s).`
      };
      setActionMessage({ type: 'success', text: formatNotices[format] });
    } catch (err: any) {
      setActionMessage({
        type: 'error',
        text: err?.message || 'Failed to generate export file.'
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handlePushToDataSheet = async () => {
    if (submissions.length === 0) {
      setActionMessage({ type: 'error', text: 'Collect at least one submission before pushing to Data Sheets.' });
      return;
    }
    setIsPushingDataset(true);
    setActionMessage(null);
    try {
      const res = await fieldStudioService.pushQuestionnaireToDataSheet({
        questionnaire,
        submissions
      });
      if (!res.success || !res.data) {
        setActionMessage({ type: 'error', text: res.error || 'Failed to push submissions to Data Sheets.' });
        return;
      }
      setActionMessage({
        type: 'success',
        text: `Synced ${res.data.rowCount} submission(s) into Data Sheet "${res.data.dataset.name}".`
      });
    } finally {
      setIsPushingDataset(false);
    }
  };

  const handleUpdateStatus = async (subId: string, status: StudioSubmissionReviewStatus) => {
    const res = await fieldStudioService.updateSubmissionReviewStatus(subId, status);
    if (res.success) {
      await onRefresh();
    } else {
      setActionMessage({ type: 'error', text: res.error || 'Failed to update status.' });
    }
  };

  const handleResolveFlag = async (flagId: string, submissionId: string) => {
    const res = await fieldStudioService.resolveSubmissionFlag(flagId, submissionId);
    if (res.success) {
      await onRefresh();
    } else {
      setActionMessage({ type: 'error', text: res.error || 'Failed to dismiss flag.' });
    }
  };

  const openPromoteStory = (sub: StudioFormSubmission) => {
    const firstLongText = allQuestions.find(q => q.type === 'long_text' && sub.answers?.[q.id]);
    const narrativeSeed = firstLongText
      ? String(sub.answers[firstLongText.id])
      : allQuestions
          .filter(q => q.type !== 'image' && q.type !== 'audio' && q.type !== 'multiple_choice_grid' && sub.answers?.[q.id])
          .slice(0, 4)
          .map(q => `${q.label}: ${flattenSearchableText(sub.answers[q.id])}`)
          .join('\n');

    setStoryTitle(`Field Story — ${questionnaire.title}`);
    setStoryNarrative(narrativeSeed);
    setStoryNarrator(sub.collectorName || '');
    setStoryLocation('');
    setIsPromotingStory(true);
  };

  const handleConfirmPromoteStory = async () => {
    if (!selectedSubmission || !storyTitle.trim() || !storyNarrative.trim()) return;
    setIsSavingStory(true);
    try {
      const res = await fieldStudioService.promoteSubmissionToSuccessStory({
        submission: selectedSubmission,
        questionnaire,
        title: storyTitle,
        narrative: storyNarrative,
        narratorName: storyNarrator,
        locationName: storyLocation
      });
      if (!res.success) {
        setActionMessage({ type: 'error', text: res.error || 'Failed to promote to Success Story.' });
        return;
      }
      setIsPromotingStory(false);
      setActionMessage({
        type: 'success',
        text: `Promoted submission to Success Stories ("${storyTitle}") with linked photos & audio.`
      });
    } finally {
      setIsSavingStory(false);
    }
  };

  // Spatial cluster preview coordinates for selected submission vs peer submissions
  const gpsScatterPoints = useMemo(() => {
    if (!selectedSubmission || selectedSubmission.gpsLat === null || selectedSubmission.gpsLng === null) {
      return null;
    }
    const peersWithGps = submissions.filter(
      s => s.gpsLat !== null && s.gpsLat !== undefined && s.gpsLng !== null && s.gpsLng !== undefined
    );
    if (peersWithGps.length === 0) return null;

    const lats = peersWithGps.map(p => Number(p.gpsLat));
    const lngs = peersWithGps.map(p => Number(p.gpsLng));
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = Math.max(0.0005, maxLat - minLat);
    const lngSpan = Math.max(0.0005, maxLng - minLng);

    return peersWithGps.map(p => ({
      id: p.id,
      isSelected: p.id === selectedSubmission.id,
      collector: p.collectorName,
      x: 16 + ((Number(p.gpsLng) - minLng) / lngSpan) * 208,
      y: 104 - ((Number(p.gpsLat) - minLat) / latSpan) * 88
    }));
  }, [selectedSubmission, submissions]);

  return (
    <div className="space-y-5">
      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Total Submissions</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpis.total}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Offline Queue</div>
          <div className={`text-2xl font-bold mt-1 tabular-nums ${kpis.pendingOffline > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
            {kpis.pendingOffline}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Approved</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{kpis.approved}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Flagged Review</div>
          <div className={`text-2xl font-bold mt-1 tabular-nums ${kpis.flagged > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
            {kpis.flagged}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Avg Duration</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpis.avgDuration}s</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-3.5">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">GPS Capture Rate</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{kpis.gpsPct}%</div>
        </div>
      </div>

      {/* Offline Queue Banner */}
      {pendingOfflineRows.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900">
            <strong>{pendingOfflineRows.length} offline submission(s)</strong> stored locally in Dexie IndexedDB awaiting sync to Supabase.
          </div>
          <Button size="sm" variant="primary" onClick={handleSyncOfflineNow} disabled={isSyncing}>
            {isSyncing ? 'Syncing...' : 'Sync Queued Submissions'}
          </Button>
        </div>
      )}

      {actionMessage && (
        <div
          className={`p-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 ${
            actionMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{actionMessage.text}</span>
          {actionMessage.type === 'success' && onNavigateView && actionMessage.text.includes('Data Sheet') && (
            <button
              type="button"
              onClick={() => onNavigateView('datasets_workspace')}
              className="underline font-semibold cursor-pointer"
            >
              Open Data Sheets
            </button>
          )}
        </div>
      )}

      {/* Filter Tabs & Export/Push Actions */}
      <div className="bg-white border border-slate-200 rounded-xl">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${submissions.length})` },
                { id: 'flagged', label: `Flagged (${kpis.flagged})` },
                { id: 'pending', label: 'Pending Review' },
                { id: 'approved', label: 'Approved' },
                { id: 'rejected', label: 'Rejected' }
              ] as Array<{ id: FilterTab; label: string }>
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  filterTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search collector or answer..."
              className="px-3 py-1.5 text-xs rounded-md border border-slate-300 bg-white focus:outline-none focus:border-primary"
            />
            <div className="relative" ref={exportMenuRef}>
              <Button
                size="sm"
                variant="secondary"
                disabled={submissions.length === 0 || isExporting}
                onClick={() => setExportMenuOpen(prev => !prev)}
                aria-expanded={exportMenuOpen}
                aria-haspopup="menu"
              >
                {isExporting ? 'Exporting...' : 'Export Data ▾'}
              </Button>

              {exportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-lg shadow-lg z-40 overflow-hidden"
                >
                  {/* Export Scope Selection */}
                  <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Export Scope
                    </div>
                    <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="export_scope"
                          checked={exportScope === 'filtered'}
                          onChange={() => setExportScope('filtered')}
                          className="accent-slate-900"
                        />
                        <span>Export Filtered View</span>
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {filteredSubmissions.length} rows
                      </span>
                    </label>
                    <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="export_scope"
                          checked={exportScope === 'all'}
                          onChange={() => setExportScope('all')}
                          className="accent-slate-900"
                        />
                        <span>Export All Submissions</span>
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {submissions.length} rows
                      </span>
                    </label>
                    <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer py-0.5">
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="export_scope"
                          checked={exportScope === 'approved'}
                          onChange={() => setExportScope('approved')}
                          className="accent-slate-900"
                        />
                        <span>Approved Submissions Only</span>
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {approvedSubmissions.length} rows
                      </span>
                    </label>
                  </div>

                  {/* Format Actions */}
                  <div className="p-1.5 divide-y divide-slate-100">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={exportTargetSubmissions.length === 0 || isExporting}
                      onClick={() => handleExportFormat('xlsx')}
                      className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <div className="text-xs font-semibold text-slate-900">
                        Export to Excel (.xlsx)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Multi-sheet workbook with Data, Codebook & Summary
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={exportTargetSubmissions.length === 0 || isExporting}
                      onClick={() => handleExportFormat('csv')}
                      className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <div className="text-xs font-semibold text-slate-900">
                        Export to CSV (.csv)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Clean flat table with grid rows expanded
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={exportTargetSubmissions.length === 0 || isExporting}
                      onClick={() => handleExportFormat('r')}
                      className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <div className="text-xs font-semibold text-slate-900">
                        Export for R (.zip)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        data.csv + import_to_R.R factor & typing script
                      </div>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={exportTargetSubmissions.length === 0 || isExporting}
                      onClick={() => handleExportFormat('spss')}
                      className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                    >
                      <div className="text-xs font-semibold text-slate-900">
                        Export for SPSS (.zip)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        spss_data.csv + import_to_spss.sps syntax & labels
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <Button size="sm" variant="primary" onClick={handlePushToDataSheet} disabled={isPushingDataset || submissions.length === 0}>
              {isPushingDataset ? 'Pushing...' : 'Push to Data Sheet'}
            </Button>
          </div>
        </div>

        {/* Submissions Table */}
        <div className="overflow-x-auto rounded-b-xl">
          {isLoading ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading field submissions...</div>
          ) : filteredSubmissions.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No submissions match the selected filter yet. Use "Collect Data" to record responses.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold">
                <tr>
                  <th className="px-4 py-2.5 text-left">Collector & Time</th>
                  <th className="px-4 py-2.5 text-left">Duration</th>
                  <th className="px-4 py-2.5 text-left">GPS</th>
                  <th className="px-4 py-2.5 text-left">Quality Flags</th>
                  <th className="px-4 py-2.5 text-left">Status</th>
                  <th className="px-4 py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubmissions.map(sub => {
                  const openFlags = (sub.flags || []).filter(f => !f.resolved);
                  const hasCritical = openFlags.some(f => f.severity === 'critical');
                  return (
                    <tr
                      key={sub.id}
                      onClick={() => {
                        setSelectedSubId(sub.id);
                        setIsPromotingStory(false);
                      }}
                      className={`cursor-pointer transition-colors ${
                        selectedSubId === sub.id ? 'bg-primary/5' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{sub.collectorName}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {new Date(sub.submittedAt).toLocaleString()}
                          {sub.collectedOffline ? ' · Offline' : ''}
                          {sub.terminatedEarly ? ' · Ended Early' : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums font-medium text-slate-700">
                        {sub.durationSeconds}s
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        {sub.gpsLat !== null && sub.gpsLng !== null ? (
                          <span>
                            {sub.gpsLat.toFixed(4)}, {sub.gpsLng.toFixed(4)}
                            {sub.gpsAccuracyMeters ? ` (±${Math.round(sub.gpsAccuracyMeters)}m)` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">No GPS</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {openFlags.length === 0 ? (
                          <span className="text-emerald-700 font-medium">Clean</span>
                        ) : (
                          <div className="space-y-0.5">
                            <span
                              className={`font-semibold ${
                                hasCritical ? 'text-rose-700' : 'text-amber-700'
                              }`}
                            >
                              {openFlags.length} Flag{openFlags.length > 1 ? 's' : ''}
                            </span>
                            <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                              {openFlags.map(f => FLAG_LABELS[f.flagType]).join(', ')}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold capitalize ${
                            sub.reviewStatus === 'approved'
                              ? 'text-emerald-700'
                              : sub.reviewStatus === 'flagged'
                                ? 'text-amber-700'
                                : sub.reviewStatus === 'rejected'
                                  ? 'text-rose-700'
                                  : 'text-slate-700'
                          }`}
                        >
                          {sub.reviewStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setSelectedSubId(sub.id);
                            setIsPromotingStory(false);
                          }}
                          className="text-primary font-semibold hover:underline cursor-pointer"
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Submission Detail Slide-Over Drawer */}
      {selectedSubmission && (
        <div className="fixed inset-0 z-[105] bg-slate-950/40 flex justify-end">
          <div className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Submission Audit · #{selectedSubmission.id.slice(0, 8)}
                </div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedSubmission.collectorName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSubId(null)}
                className="px-2.5 py-1 rounded border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Review Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => handleUpdateStatus(selectedSubmission.id, 'approved')}
                  >
                    Approve Submission
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => handleUpdateStatus(selectedSubmission.id, 'rejected')}
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openPromoteStory(selectedSubmission)}
                  >
                    Promote to Success Story
                  </Button>
                </div>
                <span className="text-xs font-semibold capitalize text-slate-600">
                  Status: {selectedSubmission.reviewStatus}
                </span>
              </div>

              {/* Inline Promote to Success Story Composer */}
              {isPromotingStory && (
                <div className="p-4 rounded-lg border border-slate-300 bg-slate-50 space-y-3">
                  <div className="text-xs font-bold text-slate-900">
                    Promote Submission to Success Stories (includes captured photos, audio & GPS)
                  </div>
                  <input
                    type="text"
                    value={storyTitle}
                    onChange={e => setStoryTitle(e.target.value)}
                    placeholder="Story headline"
                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 bg-white"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={storyNarrator}
                      onChange={e => setStoryNarrator(e.target.value)}
                      placeholder="Narrator / Collector"
                      className="px-3 py-1.5 text-xs rounded border border-slate-300 bg-white"
                    />
                    <input
                      type="text"
                      value={storyLocation}
                      onChange={e => setStoryLocation(e.target.value)}
                      placeholder="Location / Community name"
                      className="px-3 py-1.5 text-xs rounded border border-slate-300 bg-white"
                    />
                  </div>
                  <textarea
                    rows={4}
                    value={storyNarrative}
                    onChange={e => setStoryNarrative(e.target.value)}
                    placeholder="Story narrative..."
                    className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 bg-white"
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setIsPromotingStory(false)}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={isSavingStory || !storyTitle.trim() || !storyNarrative.trim()}
                      onClick={handleConfirmPromoteStory}
                    >
                      {isSavingStory ? 'Saving...' : 'Save Success Story'}
                    </Button>
                  </div>
                </div>
              )}

              {/* Automated Quality Flags */}
              {(selectedSubmission.flags || []).length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Automated Quality Flags
                  </h4>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                    {(selectedSubmission.flags || []).map(flag => (
                      <div
                        key={flag.id}
                        className={`p-3 flex items-start justify-between gap-3 text-xs ${
                          flag.resolved ? 'bg-slate-50 opacity-65' : 'bg-white'
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2 font-semibold">
                            <span
                              className={
                                flag.severity === 'critical' ? 'text-rose-700' : 'text-amber-700'
                              }
                            >
                              {FLAG_LABELS[flag.flagType]} ({flag.severity})
                            </span>
                            {flag.resolved && (
                              <span className="text-emerald-700">· Dismissed</span>
                            )}
                          </div>
                          <p className="text-slate-600 mt-0.5">{flag.message}</p>
                        </div>
                        {!flag.resolved && (
                          <button
                            type="button"
                            onClick={() => handleResolveFlag(flag.id, selectedSubmission.id)}
                            className="shrink-0 px-2.5 py-1 rounded border border-slate-300 hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                          >
                            Dismiss Flag
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Timing & GPS Metadata + Spatial Cluster Plot */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="border border-slate-200 rounded-lg p-3.5 space-y-1.5">
                  <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                    Audit Metadata
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    Started: {new Date(selectedSubmission.startedAt).toLocaleString()}
                  </div>
                  <div className="text-slate-600 tabular-nums">
                    Submitted: {new Date(selectedSubmission.submittedAt).toLocaleString()}
                  </div>
                  <div className="text-slate-800 font-semibold tabular-nums">
                    Duration: {selectedSubmission.durationSeconds} seconds
                  </div>
                  <div className="text-slate-600">
                    Capture mode: {selectedSubmission.collectedOffline ? 'Offline (Synced)' : 'Direct Online'}
                  </div>
                  {selectedSubmission.terminatedEarly && (
                    <div className="text-amber-800 font-medium">
                      Terminated Early: {selectedSubmission.terminationReason || 'Routing rule'}
                    </div>
                  )}
                </div>

                <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                    GPS Location & Peer Proximity
                  </div>
                  {selectedSubmission.gpsLat !== null && selectedSubmission.gpsLng !== null ? (
                    <>
                      <div className="text-slate-800 font-mono text-[11px] tabular-nums">
                        {selectedSubmission.gpsLat}, {selectedSubmission.gpsLng}{' '}
                        {selectedSubmission.gpsAccuracyMeters
                          ? `(±${Math.round(selectedSubmission.gpsAccuracyMeters)}m)`
                          : ''}
                      </div>
                      {gpsScatterPoints && (
                        <svg
                          viewBox="0 0 240 120"
                          className="w-full h-24 rounded border border-slate-200 bg-slate-50"
                        >
                          {gpsScatterPoints.map(pt => (
                            <circle
                              key={pt.id}
                              cx={pt.x}
                              cy={pt.y}
                              r={pt.isSelected ? 6 : 3.5}
                              fill={pt.isSelected ? '#0D47A1' : '#94a3b8'}
                              stroke="#ffffff"
                              strokeWidth={1.5}
                            >
                              <title>{pt.collector}</title>
                            </circle>
                          ))}
                        </svg>
                      )}
                    </>
                  ) : (
                    <div className="text-slate-400">No GPS coordinate recorded.</div>
                  )}
                </div>
              </div>

              {/* Full Question-by-Question Responses */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Recorded Responses
                </h4>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {allQuestions.map((q, idx) => (
                    <div key={q.id} className="p-3.5 text-xs space-y-1">
                      <div className="font-semibold text-slate-700">
                        <span className="text-slate-400 mr-1.5 tabular-nums">{idx + 1}.</span>
                        {q.label}
                      </div>
                      <div className="pl-4">
                        <MediaValueRenderer question={q} value={selectedSubmission.answers?.[q.id]} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
