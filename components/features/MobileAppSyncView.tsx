import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Project, FormField, CollectionForm } from '../../types';
import {
  DevicePhoneMobileIcon,
  ArrowUpTrayIcon,
  ArrowDownTrayIcon,
  CheckCircleIcon,
  ExclamationCircleIcon,
  XCircleIcon,
  MapIcon,
  ClipboardListIcon,
  EditIcon,
  DeleteIcon,
  ShieldCheckIcon
} from '../../constants';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { accessControl } from '../../services/authService';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import {
  offlineSyncService,
  CachedFormRecord,
  OfflineQueueItem,
  validateSubmissionAgainstForm
} from '../../services/offlineSyncService';

interface MobileAppSyncViewProps {
  activeProject: Project | null;
}

type SyncWorkspaceTab = 'runner' | 'queue' | 'conflicts';

const STATUS_BADGES: Record<OfflineQueueItem['status'], string> = {
  draft: 'bg-neutral-100 text-neutral-700 border-neutral-300',
  queued: 'bg-amber-50 text-amber-800 border-amber-300',
  syncing: 'bg-sky-50 text-sky-800 border-sky-300',
  synced: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  failed: 'bg-rose-50 text-rose-800 border-rose-300',
  conflict: 'bg-purple-50 text-purple-800 border-purple-300'
};

export const MobileAppSyncView: React.FC<MobileAppSyncViewProps> = ({ activeProject }) => {
  const { setIsDirty } = useUnsavedChanges();
  const isReadOnly = accessControl.isReadOnly();
  const currentUser = accessControl.getCurrentUser();

  const [browserOnline, setBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [fieldOfflineMode, setFieldOfflineMode] = useState<boolean>(false);
  const effectivelyOnline = browserOnline && !fieldOfflineMode;

  const [activeTab, setActiveTab] = useState<SyncWorkspaceTab>('runner');
  const [cachedForms, setCachedForms] = useState<CachedFormRecord[]>([]);
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>([]);
  const [isCachingForms, setIsCachingForms] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);

  // Active Mobile Survey Runner State
  const [activeForm, setActiveForm] = useState<CollectionForm | null>(null);
  const [editingMutationId, setEditingMutationId] = useState<string | undefined>(undefined);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [gpsLocation, setGpsLocation] = useState<{ latitude: number; longitude: number; accuracy?: number } | undefined>(
    undefined
  );
  const [isCapturingGps, setIsCapturingGps] = useState(false);
  const [runnerError, setRunnerError] = useState<string | null>(null);
  const [isSubmittingSurvey, setIsSubmittingSurvey] = useState(false);

  const loadLocalStores = useCallback(async () => {
    if (!activeProject?.id) {
      setCachedForms([]);
      setQueueItems([]);
      return;
    }
    const [forms, items] = await Promise.all([
      offlineSyncService.getCachedForms(activeProject.id),
      offlineSyncService.getQueue(activeProject.id)
    ]);
    setCachedForms(forms);
    setQueueItems(items);
  }, [activeProject?.id]);

  const handleDownloadFormsForOffline = useCallback(
    async (silent = false) => {
      if (!activeProject?.id) return;
      if (!effectivelyOnline) {
        if (!silent) {
          setStatusMessage({
            type: 'error',
            text: 'Cannot download updated forms while offline. Showing previously cached IndexedDB forms.'
          });
        }
        return;
      }
      setIsCachingForms(true);
      try {
        const res = await offlineSyncService.cacheProjectForms(activeProject.id);
        setCachedForms(res.forms);
        if (!res.success && !silent) {
          setStatusMessage({
            type: 'error',
            text: res.error || 'Could not refresh forms from Supabase; using cached offline forms.'
          });
        } else if (res.success && !silent) {
          setStatusMessage({
            type: 'success',
            text: `Downloaded and cached ${res.forms.length} form(s) in IndexedDB for offline field collection.`
          });
        }
      } finally {
        setIsCachingForms(false);
      }
    },
    [activeProject?.id, effectivelyOnline]
  );

  const handleSyncAll = useCallback(
    async (ignoreBackoff = true) => {
      if (!activeProject?.id) return;
      if (!effectivelyOnline) {
        setStatusMessage({
          type: 'error',
          text: 'Sync paused: device is currently offline or Field Offline Mode is enabled.'
        });
        return;
      }
      setIsSyncingAll(true);
      try {
        const summary = await offlineSyncService.syncQueue(activeProject.id, { ignoreBackoff });
        await loadLocalStores();
        if (summary.processed === 0) {
          setStatusMessage({ type: 'info', text: 'No queued offline records ready for sync.' });
        } else {
          setStatusMessage({
            type: summary.conflicts > 0 || summary.failed > 0 ? 'error' : 'success',
            text: `Sync complete: ${summary.synced} synced, ${summary.conflicts} conflict(s), ${summary.requeued} scheduled for retry, ${summary.failed} failed.`
          });
        }
      } finally {
        setIsSyncingAll(false);
      }
    },
    [activeProject?.id, effectivelyOnline, loadLocalStores]
  );

  // Initial load + auto-cache when online
  useEffect(() => {
    loadLocalStores();
    if (effectivelyOnline && activeProject?.id) {
      handleDownloadFormsForOffline(true);
    }
  }, [activeProject?.id, effectivelyOnline, loadLocalStores, handleDownloadFormsForOffline]);

  // Real browser connectivity listeners + automatic resume on reconnect
  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      if (!fieldOfflineMode && activeProject?.id) {
        handleSyncAll(false);
      }
    };
    const onOffline = () => {
      setBrowserOnline(false);
      setStatusMessage({
        type: 'info',
        text: 'Network connection lost. Surveys will be queued safely in IndexedDB until connectivity returns.'
      });
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [fieldOfflineMode, activeProject?.id, handleSyncAll]);

  // Periodic backoff retry scheduler when online & queued items exist
  useEffect(() => {
    if (!effectivelyOnline || !activeProject?.id) return;
    const hasPendingRetry = queueItems.some(i => i.status === 'queued');
    if (!hasPendingRetry) return;

    const timer = window.setInterval(() => {
      offlineSyncService.syncQueue(activeProject.id, { ignoreBackoff: false }).then(summary => {
        if (summary.processed > 0) {
          loadLocalStores();
        }
      });
    }, 5000);

    return () => window.clearInterval(timer);
  }, [effectivelyOnline, activeProject?.id, queueItems, loadLocalStores]);

  useEffect(() => {
    return () => setIsDirty(false);
  }, [setIsDirty]);

  const counts = useMemo(() => {
    return {
      draft: queueItems.filter(i => i.status === 'draft').length,
      queued: queueItems.filter(i => i.status === 'queued' || i.status === 'syncing').length,
      conflict: queueItems.filter(i => i.status === 'conflict').length,
      failed: queueItems.filter(i => i.status === 'failed').length,
      synced: queueItems.filter(i => i.status === 'synced').length
    };
  }, [queueItems]);

  const conflictItems = useMemo(() => queueItems.filter(i => i.status === 'conflict'), [queueItems]);

  const handleOpenSurvey = (form: CollectionForm, existingItem?: OfflineQueueItem) => {
    setActiveForm(form);
    setEditingMutationId(existingItem?.clientMutationId);
    setAnswers(existingItem ? { ...existingItem.submission.data } : {});
    setGpsLocation(existingItem?.submission.gpsLocation);
    setRunnerError(null);
    setActiveTab('runner');
  };

  const handleCloseSurvey = () => {
    setActiveForm(null);
    setEditingMutationId(undefined);
    setAnswers({});
    setGpsLocation(undefined);
    setRunnerError(null);
    setIsDirty(false);
  };

  const handleFieldChange = (fieldId: string, value: any) => {
    setAnswers(prev => ({ ...prev, [fieldId]: value }));
    setIsDirty(true);
  };

  const handleCaptureGps = (fieldId?: string) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setRunnerError('Device Geolocation API is unavailable in this browser.');
      return;
    }
    setIsCapturingGps(true);
    setRunnerError(null);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const coords = {
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy)
        };
        setGpsLocation(coords);
        if (fieldId) {
          handleFieldChange(fieldId, `${coords.latitude}, ${coords.longitude} (±${coords.accuracy}m)`);
        }
        setIsCapturingGps(false);
      },
      err => {
        setRunnerError(`GPS capture failed: ${err.message}. You may enter coordinates manually if permitted.`);
        setIsCapturingGps(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleSaveSurvey = async (mode: 'draft' | 'queue') => {
    if (!activeProject || !activeForm) return;
    setRunnerError(null);

    if (mode === 'queue') {
      const validationErr = validateSubmissionAgainstForm(
        {
          id: 'pending',
          formId: activeForm.id,
          projectId: activeProject.id,
          enumeratorId: currentUser.id,
          enumeratorName: currentUser.name || 'Field Enumerator',
          submissionDate: new Date().toISOString(),
          data: answers,
          status: 'submitted'
        },
        activeForm
      );
      if (validationErr) {
        setRunnerError(validationErr);
        return;
      }
    }

    setIsSubmittingSurvey(true);
    try {
      const savedItem = await offlineSyncService.saveDraftOrQueue({
        clientMutationId: editingMutationId,
        projectId: activeProject.id,
        organisationId: activeProject.organisationId,
        form: activeForm,
        data: answers,
        gpsLocation,
        mode
      });

      if (mode === 'queue' && effectivelyOnline) {
        const synced = await offlineSyncService.syncSingleItem(savedItem.clientMutationId, {
          ignoreBackoff: true
        });
        await loadLocalStores();
        if (synced?.status === 'synced') {
          setStatusMessage({
            type: 'success',
            text: `Survey "${activeForm.title}" synced directly to Supabase (${synced.submissionId}).`
          });
        } else if (synced?.status === 'conflict') {
          setStatusMessage({
            type: 'error',
            text: `Sync conflict detected for "${activeForm.title}". Please resolve it in the Conflicts tab.`
          });
          setActiveTab('conflicts');
        } else {
          setStatusMessage({
            type: 'info',
            text: `Survey saved to IndexedDB queue (${synced?.status || 'queued'}). ${synced?.lastError || 'Will retry automatically.'}`
          });
          setActiveTab('queue');
        }
      } else {
        await loadLocalStores();
        setStatusMessage({
          type: 'success',
          text:
            mode === 'draft'
              ? `Draft saved offline in IndexedDB (${savedItem.submissionId}).`
              : `Survey queued offline in IndexedDB (${savedItem.submissionId}). Will sync when online.`
        });
      }

      handleCloseSurvey();
    } catch (e: any) {
      setRunnerError(e.message || 'Failed to persist survey in IndexedDB.');
    } finally {
      setIsSubmittingSurvey(false);
    }
  };

  const handleRetrySingle = async (clientMutationId: string) => {
    if (!effectivelyOnline) {
      setStatusMessage({ type: 'error', text: 'Cannot retry sync while offline.' });
      return;
    }
    const item = queueItems.find(i => i.clientMutationId === clientMutationId);
    if (!item) return;

    // If failed previously, reset attempts to queued before forcing retry
    if (item.status === 'failed') {
      const form = cachedForms.find(f => f.id === item.formId);
      if (form) {
        await offlineSyncService.saveDraftOrQueue({
          clientMutationId: item.clientMutationId,
          submissionId: item.submissionId,
          projectId: item.projectId,
          organisationId: item.organisationId,
          form,
          data: item.submission.data,
          gpsLocation: item.submission.gpsLocation,
          mode: 'queue'
        });
      }
    }

    const res = await offlineSyncService.syncSingleItem(clientMutationId, { ignoreBackoff: true });
    await loadLocalStores();
    if (res?.status === 'synced') {
      setStatusMessage({ type: 'success', text: `Record ${res.submissionId} synced to Supabase.` });
    } else if (res?.status === 'conflict') {
      setStatusMessage({ type: 'error', text: `Conflict detected for ${res.submissionId}.` });
      setActiveTab('conflicts');
    } else if (res) {
      setStatusMessage({ type: 'error', text: res.lastError || 'Sync attempt failed.' });
    }
  };

  const handleResolveConflict = async (
    clientMutationId: string,
    strategy: 'keep_server' | 'overwrite_local' | 'save_as_new'
  ) => {
    if (strategy !== 'keep_server' && !effectivelyOnline) {
      setStatusMessage({ type: 'error', text: 'Network connection is required to push conflict resolution to Supabase.' });
      return;
    }
    const res = await offlineSyncService.resolveConflict(clientMutationId, strategy);
    await loadLocalStores();
    if (res?.status === 'synced') {
      setStatusMessage({
        type: 'success',
        text: `Conflict resolved (${strategy.replace(/_/g, ' ')}) and synchronized with Supabase.`
      });
    } else if (res?.lastError) {
      setStatusMessage({ type: 'error', text: res.lastError });
    }
  };

  const renderFieldInput = (field: FormField) => {
    const val = answers[field.id];
    const baseInputClass =
      'w-full px-3 py-2.5 border border-neutral-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-primary focus:outline-hidden';

    switch (field.fieldType) {
      case 'textarea':
        return (
          <textarea
            rows={3}
            className={baseInputClass}
            value={val || ''}
            placeholder={field.placeholder}
            onChange={e => handleFieldChange(field.id, e.target.value)}
            disabled={isReadOnly}
          />
        );
      case 'number':
        return (
          <input
            type="number"
            className={baseInputClass}
            value={val ?? ''}
            min={field.minValue}
            max={field.maxValue}
            placeholder={field.placeholder}
            onChange={e => handleFieldChange(field.id, e.target.value === '' ? '' : Number(e.target.value))}
            disabled={isReadOnly}
          />
        );
      case 'date':
        return (
          <input
            type="date"
            className={baseInputClass}
            value={val || ''}
            onChange={e => handleFieldChange(field.id, e.target.value)}
            disabled={isReadOnly}
          />
        );
      case 'select':
        return (
          <select
            className={baseInputClass}
            value={val || ''}
            onChange={e => handleFieldChange(field.id, e.target.value)}
            disabled={isReadOnly}
          >
            <option value="">-- Select option --</option>
            {(field.options || []).map(opt => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        );
      case 'radio':
        return (
          <div className="space-y-2 pt-1">
            {(field.options || []).map(opt => (
              <label
                key={opt}
                className="flex items-center gap-2.5 p-2.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 cursor-pointer text-sm"
              >
                <input
                  type="radio"
                  name={`field_${field.id}`}
                  value={opt}
                  checked={val === opt}
                  onChange={() => handleFieldChange(field.id, opt)}
                  disabled={isReadOnly}
                />
                <span>{opt}</span>
              </label>
            ))}
          </div>
        );
      case 'checkbox': {
        const selectedArr: string[] = Array.isArray(val) ? val : [];
        return (
          <div className="space-y-2 pt-1">
            {(field.options || []).map(opt => {
              const checked = selectedArr.includes(opt);
              return (
                <label
                  key={opt}
                  className="flex items-center gap-2.5 p-2.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 cursor-pointer text-sm"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      const next = checked ? selectedArr.filter(x => x !== opt) : [...selectedArr, opt];
                      handleFieldChange(field.id, next);
                    }}
                    disabled={isReadOnly}
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
          </div>
        );
      }
      case 'gps':
        return (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              className={`${baseInputClass} font-mono`}
              value={val || ''}
              placeholder="lat, lng"
              onChange={e => handleFieldChange(field.id, e.target.value)}
              disabled={isReadOnly}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => handleCaptureGps(field.id)}
              disabled={isCapturingGps || isReadOnly}
              leftIcon={<MapIcon className="w-4 h-4" />}
            >
              {isCapturingGps ? 'Locating...' : 'Capture GPS'}
            </Button>
          </div>
        );
      case 'photo':
        return (
          <div className="space-y-2">
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="block w-full text-xs text-neutral-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-primary hover:file:bg-blue-100"
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) {
                  handleFieldChange(field.id, `${file.name} (${Math.round(file.size / 1024)} KB)`);
                }
              }}
              disabled={isReadOnly}
            />
            {val && <p className="text-xs font-mono text-emerald-700">Attached: {String(val)}</p>}
          </div>
        );
      default:
        return (
          <input
            type="text"
            className={baseInputClass}
            value={val || ''}
            placeholder={field.placeholder}
            onChange={e => handleFieldChange(field.id, e.target.value)}
            disabled={isReadOnly}
          />
        );
    }
  };

  if (!activeProject) {
    return (
      <div className="p-8 text-center bg-white rounded-lg border border-neutral-200">
        <DevicePhoneMobileIcon className="w-12 h-12 text-neutral-400 mx-auto mb-2" />
        <h3 className="text-base font-bold text-neutral-700">No Active Project Selected</h3>
        <p className="text-xs text-neutral-500 mt-1">
          Select a project to cache its surveys in IndexedDB and collect field data offline.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Connectivity & Sync Status Header */}
      <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="p-2.5 bg-blue-50 text-primary rounded-lg">
            <DevicePhoneMobileIcon className="w-6 h-6" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-neutral-800">Mobile Field Collection & Offline Sync</h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${
                  effectivelyOnline
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-300'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${effectivelyOnline ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`}
                />
                {!browserOnline
                  ? 'Offline (No Network)'
                  : fieldOfflineMode
                  ? 'Field Offline Mode Active'
                  : 'Online (Supabase Ready)'}
              </span>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              IndexedDB-backed offline surveys, automatic retry with exponential backoff, duplicate protection, and conflict resolution for{' '}
              <strong>{activeProject.name}</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 bg-neutral-50 text-xs font-medium text-neutral-700 cursor-pointer">
            <input
              type="checkbox"
              checked={fieldOfflineMode}
              onChange={e => setFieldOfflineMode(e.target.checked)}
            />
            <span>Work Offline (Queue Locally)</span>
          </label>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => handleDownloadFormsForOffline(false)}
            disabled={isCachingForms || !effectivelyOnline}
            leftIcon={<ArrowDownTrayIcon className="w-4 h-4" />}
          >
            {isCachingForms ? 'Caching...' : 'Cache Forms Offline'}
          </Button>

          <Button
            size="sm"
            onClick={() => handleSyncAll(true)}
            disabled={isSyncingAll || !effectivelyOnline || counts.queued === 0}
            leftIcon={<ArrowUpTrayIcon className="w-4 h-4" />}
          >
            {isSyncingAll ? 'Syncing...' : `Sync Now (${counts.queued})`}
          </Button>
        </div>
      </div>

      {/* Status Notification */}
      {statusMessage && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-center justify-between ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : statusMessage.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span>{statusMessage.text}</span>
          <button onClick={() => setStatusMessage(null)} className="font-bold px-2 hover:opacity-75">
            ×
          </button>
        </div>
      )}

      {/* Telemetry Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Card className="p-3 border border-neutral-200">
          <span className="text-[11px] font-semibold text-neutral-500 uppercase block">Offline Forms</span>
          <span className="text-xl font-bold text-primary">{cachedForms.length}</span>
        </Card>
        <Card className="p-3 border border-neutral-200">
          <span className="text-[11px] font-semibold text-neutral-500 uppercase block">Saved Drafts</span>
          <span className="text-xl font-bold text-neutral-800">{counts.draft}</span>
        </Card>
        <Card className="p-3 border border-neutral-200">
          <span className="text-[11px] font-semibold text-neutral-500 uppercase block">Queued / Retrying</span>
          <span className="text-xl font-bold text-amber-600">{counts.queued}</span>
        </Card>
        <Card className="p-3 border border-neutral-200">
          <span className="text-[11px] font-semibold text-neutral-500 uppercase block">Conflicts</span>
          <span className={`text-xl font-bold ${counts.conflict > 0 ? 'text-purple-700' : 'text-neutral-700'}`}>
            {counts.conflict}
          </span>
        </Card>
        <Card className="p-3 border border-neutral-200">
          <span className="text-[11px] font-semibold text-neutral-500 uppercase block">Synced to DB</span>
          <span className="text-xl font-bold text-emerald-600">{counts.synced}</span>
        </Card>
      </div>

      {/* Navigation Tabs */}
      <div className="flex border-b border-neutral-200 bg-white rounded-t-lg px-4 pt-2 gap-4">
        <button
          onClick={() => setActiveTab('runner')}
          className={`pb-2.5 text-xs font-bold border-b-2 transition ${
            activeTab === 'runner' ? 'border-primary text-primary' : 'border-transparent text-neutral-500 hover:text-neutral-800'
          }`}
        >
          Mobile Survey Runner ({cachedForms.length})
        </button>
        <button
          onClick={() => setActiveTab('queue')}
          className={`pb-2.5 text-xs font-bold border-b-2 transition ${
            activeTab === 'queue' ? 'border-primary text-primary' : 'border-transparent text-neutral-500 hover:text-neutral-800'
          }`}
        >
          Offline Queue & Retries ({queueItems.length})
        </button>
        <button
          onClick={() => setActiveTab('conflicts')}
          className={`pb-2.5 text-xs font-bold border-b-2 transition flex items-center gap-1.5 ${
            activeTab === 'conflicts'
              ? 'border-purple-600 text-purple-700'
              : 'border-transparent text-neutral-500 hover:text-neutral-800'
          }`}
        >
          <span>Conflict Resolution</span>
          {counts.conflict > 0 && (
            <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
              {counts.conflict}
            </span>
          )}
        </button>
      </div>

      {/* TAB 1: MOBILE SURVEY RUNNER */}
      {activeTab === 'runner' && (
        <div>
          {activeForm ? (
            <div className="max-w-xl mx-auto bg-white rounded-2xl border border-neutral-200 shadow-md overflow-hidden">
              <div className="bg-slate-900 text-white p-4 flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-emerald-400 font-bold block">
                    Mobile Survey Runner · {effectivelyOnline ? 'Direct + Queue Backup' : 'Offline IndexedDB Mode'}
                  </span>
                  <h3 className="text-base font-bold">{activeForm.title}</h3>
                </div>
                <button
                  onClick={handleCloseSurvey}
                  className="text-xs px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  Back to Forms
                </button>
              </div>

              <div className="p-5 space-y-4">
                {isReadOnly && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                    Read-only viewer accounts can preview forms, but cannot submit field surveys.
                  </div>
                )}

                {runnerError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
                    {runnerError}
                  </div>
                )}

                {/* GPS Location Capture Header */}
                <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="font-semibold text-neutral-700 block">Survey GPS Coordinates</span>
                    {gpsLocation ? (
                      <span className="font-mono text-emerald-700">
                        {gpsLocation.latitude}, {gpsLocation.longitude}{' '}
                        {gpsLocation.accuracy ? `(±${gpsLocation.accuracy}m)` : ''}
                      </span>
                    ) : (
                      <span className="text-neutral-400">No GPS coordinates captured yet</span>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => handleCaptureGps()}
                    disabled={isCapturingGps || isReadOnly}
                    leftIcon={<MapIcon className="w-3.5 h-3.5" />}
                  >
                    {isCapturingGps ? 'Locating...' : 'Tag GPS'}
                  </Button>
                </div>

                {/* Dynamic Form Fields */}
                {activeForm.fields.map(field => (
                  <div key={field.id} className="space-y-1">
                    <label className="block text-xs font-bold text-neutral-800">
                      {field.label}
                      {field.required && <span className="text-rose-600 ml-1">*</span>}
                    </label>
                    {field.helpText && <p className="text-[11px] text-neutral-500">{field.helpText}</p>}
                    {renderFieldInput(field)}
                    {field.fieldType === 'number' && (field.minValue !== undefined || field.maxValue !== undefined) && (
                      <p className="text-[10px] text-neutral-400">
                        Allowed range: {field.minValue ?? '-∞'} to {field.maxValue ?? '+∞'}
                      </p>
                    )}
                  </div>
                ))}

                <div className="flex flex-col sm:flex-row justify-between gap-2 pt-4 border-t border-neutral-200">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => handleSaveSurvey('draft')}
                    disabled={isSubmittingSurvey || isReadOnly}
                  >
                    Save Draft Offline
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleSaveSurvey('queue')}
                    disabled={isSubmittingSurvey || isReadOnly}
                  >
                    {isSubmittingSurvey
                      ? 'Saving...'
                      : effectivelyOnline
                      ? 'Submit & Sync to Supabase'
                      : 'Queue Offline in IndexedDB'}
                  </Button>
                </div>
              </div>
            </div>
          ) : cachedForms.length === 0 ? (
            <Card className="p-10 text-center">
              <ClipboardListIcon className="w-12 h-12 text-neutral-300 mx-auto mb-2" />
              <h3 className="text-base font-bold text-neutral-700">No Offline Surveys Cached Yet</h3>
              <p className="text-xs text-neutral-500 max-w-md mx-auto mt-1 mb-4">
                Create a published form in Form Builder first, then click "Cache Forms Offline" while connected to download it to IndexedDB for field use.
              </p>
              <Button
                size="sm"
                onClick={() => handleDownloadFormsForOffline(false)}
                disabled={!effectivelyOnline || isCachingForms}
                leftIcon={<ArrowDownTrayIcon className="w-4 h-4" />}
              >
                Download Forms from Supabase
              </Button>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {cachedForms.map(form => (
                <Card key={form.id} className="p-5 border border-neutral-200 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Cached Offline
                      </span>
                      <span className="text-[11px] text-neutral-400">v{form.version}</span>
                    </div>
                    <h3 className="text-base font-bold text-neutral-800">{form.title}</h3>
                    <p className="text-xs text-neutral-500 mt-1 line-clamp-2">
                      {form.description || 'Field collection instrument ready for offline capture.'}
                    </p>
                    <p className="text-[11px] text-neutral-400 mt-2">
                      {form.fields.length} field(s) · Cached {new Date(form.cachedAt).toLocaleString()}
                    </p>
                  </div>

                  <Button
                    size="sm"
                    onClick={() => handleOpenSurvey(form)}
                    leftIcon={<DevicePhoneMobileIcon className="w-4 h-4" />}
                  >
                    Open Mobile Survey
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: OFFLINE QUEUE & RETRIES */}
      {activeTab === 'queue' && (
        <div className="bg-white rounded-xl border border-neutral-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-neutral-50 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-neutral-800">Persistent IndexedDB Queue</h3>
              <p className="text-xs text-neutral-500">
                Every record uses a stable client mutation ID and submission ID to prevent duplicates across retries.
              </p>
            </div>
            {counts.synced > 0 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await offlineSyncService.clearSyncedItems(activeProject.id);
                  await loadLocalStores();
                }}
              >
                Clear Synced ({counts.synced})
              </Button>
            )}
          </div>

          {queueItems.length === 0 ? (
            <div className="p-10 text-center text-xs text-neutral-500">
              Offline queue is empty. Surveys saved or queued offline will persist here across reloads.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100">
              {queueItems.map(item => {
                const matchingForm = cachedForms.find(f => f.id === item.formId);
                return (
                  <div key={item.clientMutationId} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${STATUS_BADGES[item.status]}`}
                        >
                          {item.status}
                        </span>
                        <span className="font-bold text-sm text-neutral-800">{item.formTitle}</span>
                        <span className="font-mono text-[11px] text-neutral-400">{item.submissionId}</span>
                      </div>

                      <div className="text-xs text-neutral-500 flex flex-wrap gap-x-4 gap-y-1">
                        <span>Captured: {new Date(item.createdAt).toLocaleString()}</span>
                        <span>
                          Attempts: {item.attempts}/{item.maxAttempts}
                        </span>
                        {item.nextRetryAt && item.status === 'queued' && (
                          <span>Next retry: {new Date(item.nextRetryAt).toLocaleTimeString()}</span>
                        )}
                        {item.syncedAt && <span className="text-emerald-700">Synced: {new Date(item.syncedAt).toLocaleString()}</span>}
                      </div>

                      {item.lastError && (
                        <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1 mt-1">
                          {item.lastError}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(item.status === 'draft' || item.status === 'failed' || item.status === 'queued') && matchingForm && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleOpenSurvey(matchingForm, item)}
                          leftIcon={<EditIcon className="w-3.5 h-3.5" />}
                        >
                          Edit
                        </Button>
                      )}
                      {(item.status === 'queued' || item.status === 'failed') && (
                        <Button
                          size="sm"
                          onClick={() => handleRetrySingle(item.clientMutationId)}
                          disabled={!effectivelyOnline}
                        >
                          Retry Sync
                        </Button>
                      )}
                      {item.status === 'conflict' && (
                        <Button size="sm" onClick={() => setActiveTab('conflicts')}>
                          Inspect Conflict
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await offlineSyncService.deleteItem(item.clientMutationId);
                          await loadLocalStores();
                        }}
                        leftIcon={<DeleteIcon className="w-3.5 h-3.5" />}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: CONFLICT RESOLUTION */}
      {activeTab === 'conflicts' && (
        <div className="space-y-4">
          {conflictItems.length === 0 ? (
            <Card className="p-10 text-center">
              <CheckCircleIcon className="w-12 h-12 text-emerald-500 mx-auto mb-2" />
              <h3 className="text-base font-bold text-neutral-800">No Synchronisation Conflicts</h3>
              <p className="text-xs text-neutral-500 mt-1">
                If an offline submission collides with an edited or reviewed Supabase record, you can compare and resolve both copies here.
              </p>
            </Card>
          ) : (
            conflictItems.map(item => {
              const server = item.conflictData?.serverRecord;
              const form = cachedForms.find(f => f.id === item.formId);
              const allKeys = Array.from(
                new Set([
                  ...Object.keys(item.submission.data || {}),
                  ...Object.keys(server?.data || {})
                ])
              );
              const serverIsApproved = server?.status === 'approved';

              return (
                <Card key={item.clientMutationId} className="p-5 border-2 border-purple-200 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-neutral-200">
                    <div>
                      <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded bg-purple-100 text-purple-800">
                        Sync Conflict
                      </span>
                      <h3 className="text-base font-bold text-neutral-900 mt-1">
                        {item.formTitle} ({item.submissionId})
                      </h3>
                      <p className="text-xs text-purple-800 mt-0.5">{item.conflictData?.reason}</p>
                    </div>
                    <ShieldCheckIcon className="w-7 h-7 text-purple-600 shrink-0" />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-1">
                      <span className="font-bold text-amber-900 uppercase text-[10px] block">Local Offline Copy</span>
                      <div>Enumerator: {item.submission.enumeratorName}</div>
                      <div>Captured: {new Date(item.submission.submissionDate).toLocaleString()}</div>
                      <div>Status: {item.submission.status}</div>
                    </div>
                    <div className="p-3 bg-sky-50 border border-sky-200 rounded-lg space-y-1">
                      <span className="font-bold text-sky-900 uppercase text-[10px] block">Existing Supabase Record</span>
                      <div>Enumerator: {server?.enumeratorName || 'Unknown'}</div>
                      <div>Date: {server?.submissionDate ? new Date(server.submissionDate).toLocaleString() : 'N/A'}</div>
                      <div>
                        Status: <strong>{server?.status || 'unknown'}</strong>
                        {server?.reviewerName ? ` (Reviewed by ${server.reviewerName})` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-neutral-100 text-neutral-600 font-semibold border-b">
                        <tr>
                          <th className="p-2">Field</th>
                          <th className="p-2">Local Value</th>
                          <th className="p-2">Server Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {allKeys.map(key => {
                          const label = form?.fields.find(f => f.id === key)?.label || key;
                          const localVal = item.submission.data?.[key];
                          const serverVal = server?.data?.[key];
                          const differs = JSON.stringify(localVal) !== JSON.stringify(serverVal);
                          return (
                            <tr key={key} className={differs ? 'bg-amber-50/40' : ''}>
                              <td className="p-2 font-semibold text-neutral-700">{label}</td>
                              <td className="p-2 font-mono text-neutral-900">
                                {localVal !== undefined ? String(localVal) : '—'}
                              </td>
                              <td className="p-2 font-mono text-neutral-700">
                                {serverVal !== undefined ? String(serverVal) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleResolveConflict(item.clientMutationId, 'keep_server')}
                    >
                      Keep Server Copy
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleResolveConflict(item.clientMutationId, 'save_as_new')}
                      disabled={!effectivelyOnline}
                    >
                      Submit Local as New Record
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleResolveConflict(item.clientMutationId, 'overwrite_local')}
                      disabled={!effectivelyOnline || serverIsApproved}
                    >
                      {serverIsApproved ? 'Server Approved (Locked)' : 'Overwrite Server with Local'}
                    </Button>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};

export default MobileAppSyncView;
