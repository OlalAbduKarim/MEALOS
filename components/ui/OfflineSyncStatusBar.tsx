import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fieldOfflineSync,
  subscribeOfflineQueueChange
} from '../../services/fieldOfflineDb';
import {
  localFirstStore,
  SaveSyncStatusSnapshot,
  subscribeSaveSyncStatus
} from '../../services/localFirstDb';

interface OfflineSyncStatusBarProps {
  projectId?: string;
  onSaveToDevice?: () => Promise<{ success: boolean; filename?: string; error?: string } | void>;
  onOpenProjectFile?: (file: File) => Promise<{ success: boolean; message?: string; error?: string } | void>;
}

export const OfflineSyncStatusBar: React.FC<OfflineSyncStatusBarProps> = ({
  projectId,
  onSaveToDevice,
  onOpenProjectFile
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [fieldPending, setFieldPending] = useState<number>(0);
  const [localStatus, setLocalStatus] = useState<SaveSyncStatusSnapshot>({
    state: 'idle',
    pendingCount: 0,
    lastSavedLocalAt: null,
    lastSyncedCloudAt: null,
    lastError: null,
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true
  });
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isSavingFile, setIsSavingFile] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const pendingTotal = fieldPending + localStatus.pendingCount;

  const refreshCounts = useCallback(async () => {
    const [counts, outboxCount] = await Promise.all([
      fieldOfflineSync.getPendingCounts().catch(() => ({ submissions: 0, stories: 0, total: 0 })),
      localFirstStore.getOutboxCount().catch(() => 0)
    ]);
    setFieldPending(counts.total);
    setLocalStatus(prev => ({ ...prev, pendingCount: outboxCount }));
  }, []);

  const handleSyncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncNotice('Offline — saved locally until reconnected');
      return;
    }
    setIsSyncing(true);
    setSyncNotice(null);
    try {
      const res = await localFirstStore.flushOutbox({ projectId });
      await refreshCounts();
      if (res.synced > 0) {
        setSyncNotice(`Synced ${res.synced} change${res.synced === 1 ? '' : 's'} to cloud`);
        window.setTimeout(() => setSyncNotice(null), 4000);
      } else if (res.failed > 0) {
        setSyncNotice(res.errors[0] || 'Sync error — retry when stable');
      } else {
        setSyncNotice('All changes synced');
        window.setTimeout(() => setSyncNotice(null), 2500);
      }
    } finally {
      setIsSyncing(false);
    }
  }, [projectId, refreshCounts]);

  const handleDeviceSave = useCallback(async () => {
    if (!onSaveToDevice || isSavingFile) return;
    setIsSavingFile(true);
    setSyncNotice(null);
    try {
      const res = await onSaveToDevice();
      if (res && res.success) {
        setSyncNotice(`Saved ${res.filename || 'workspace'} to device`);
        window.setTimeout(() => setSyncNotice(null), 4000);
      } else if (res && res.error && res.error !== 'Save cancelled.') {
        setSyncNotice(res.error);
      }
    } finally {
      setIsSavingFile(false);
    }
  }, [onSaveToDevice, isSavingFile]);

  const handleFileSelected = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onOpenProjectFile) return;
    setSyncNotice('Opening project file...');
    try {
      const res = await onOpenProjectFile(file);
      if (res && res.success) {
        setSyncNotice(res.message || `Restored ${file.name}`);
        window.setTimeout(() => setSyncNotice(null), 5000);
      } else if (res && res.error) {
        setSyncNotice(res.error);
      } else {
        setSyncNotice(`Restored ${file.name}`);
        window.setTimeout(() => setSyncNotice(null), 4000);
      }
    } catch (err: any) {
      setSyncNotice(err?.message || 'Failed to open project file.');
    }
  }, [onOpenProjectFile]);

  // Global MS-Word-style Ctrl+S / Cmd+S shortcut for Manual Device Save
  useEffect(() => {
    if (!onSaveToDevice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleDeviceSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSaveToDevice, handleDeviceSave]);

  useEffect(() => {
    localFirstStore.ensureAutoSyncListeners();
    void refreshCounts();

    const unsubField = subscribeOfflineQueueChange(() => {
      void refreshCounts();
    });
    const unsubLocal = subscribeSaveSyncStatus(snap => {
      setLocalStatus(snap);
      setIsOnline(snap.isOnline);
    });

    const onOnline = () => {
      setIsOnline(true);
      void handleSyncNow();
    };
    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsubField();
      unsubLocal();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshCounts, handleSyncNow]);

  const statusLabel = (() => {
    if (localStatus.state === 'saving') return 'Saving...';
    if (isSyncing || localStatus.state === 'syncing') return 'Syncing to Cloud...';
    if (!isOnline) {
      return `Offline · ${pendingTotal} Queued`;
    }
    if (localStatus.state === 'saved_local') {
      return pendingTotal > 0 ? `Saved Locally · ${pendingTotal} Pending` : 'Saved Locally';
    }
    if (pendingTotal > 0) {
      return `Online · ${pendingTotal} Queued`;
    }
    if (localStatus.state === 'synced_cloud') {
      return 'Synced to Cloud';
    }
    return 'Online · Synced';
  })();

  const pillClasses = !isOnline
    ? 'bg-rose-950/80 border-rose-700/80 text-rose-200'
    : localStatus.state === 'saving' || isSyncing || localStatus.state === 'syncing'
      ? 'bg-sky-950/80 border-sky-600/70 text-sky-200'
      : pendingTotal > 0
        ? 'bg-amber-900/60 border-amber-600/70 text-amber-200'
        : 'bg-emerald-950/70 border-emerald-700/70 text-emerald-300';

  const dotClasses = !isOnline
    ? 'bg-rose-400'
    : localStatus.state === 'saving' || isSyncing || localStatus.state === 'syncing'
      ? 'bg-sky-400 animate-pulse'
      : pendingTotal > 0
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <div
        className={`flex items-center gap-1.5 px-2 py-0.5 rounded border font-medium whitespace-nowrap ${pillClasses}`}
        title={
          localStatus.lastSyncedCloudAt
            ? `Last synced: ${new Date(localStatus.lastSyncedCloudAt).toLocaleTimeString()}`
            : localStatus.lastSavedLocalAt
              ? `Last saved locally: ${new Date(localStatus.lastSavedLocalAt).toLocaleTimeString()}`
              : 'Auto-save & offline sync active'
        }
      >
        <span className={`inline-block w-1.5 h-1.5 rounded-full ${dotClasses}`} />
        <span className="tabular-nums">{statusLabel}</span>
      </div>

      {onSaveToDevice && (
        <button
          type="button"
          onClick={handleDeviceSave}
          disabled={isSavingFile}
          title="Save full project backup (.analytica.zip) to your device (Ctrl+S / Cmd+S)"
          className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-600 text-neutral-100 font-medium cursor-pointer disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          {isSavingFile ? 'Saving...' : 'Save Project'}
        </button>
      )}

      {onOpenProjectFile && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.json,.analytica.zip,.meal.json,.mealos.json"
            onChange={handleFileSelected}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Open or restore a saved .analytica.zip or .meal.json project file (works offline)"
            className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 border border-neutral-600 text-neutral-200 font-medium cursor-pointer transition-colors whitespace-nowrap"
          >
            Open File
          </button>
        </>
      )}

      {isOnline && pendingTotal > 0 && (
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={isSyncing}
          className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          {isSyncing ? 'Syncing...' : 'Sync Now'}
        </button>
      )}

      {syncNotice && <span className="text-sky-300 hidden xl:inline truncate max-w-[200px]">{syncNotice}</span>}
    </div>
  );
};
