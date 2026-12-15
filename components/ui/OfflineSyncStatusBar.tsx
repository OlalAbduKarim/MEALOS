import React, { useCallback, useEffect, useState } from 'react';
import {
  fieldOfflineSync,
  subscribeOfflineQueueChange
} from '../../services/fieldOfflineDb';

interface OfflineSyncStatusBarProps {
  projectId?: string;
}

export const OfflineSyncStatusBar: React.FC<OfflineSyncStatusBarProps> = ({ projectId }) => {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingTotal, setPendingTotal] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const refreshCounts = useCallback(async () => {
    const counts = await fieldOfflineSync.getPendingCounts();
    setPendingTotal(counts.total);
  }, []);

  const handleSyncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncNotice('Offline — will sync when connected');
      return;
    }
    setIsSyncing(true);
    setSyncNotice(null);
    try {
      const res = await fieldOfflineSync.syncAllPending({ projectId });
      await refreshCounts();
      if (res.syncedSubmissions > 0 || res.syncedStories > 0) {
        setSyncNotice(
          `Synced ${res.syncedSubmissions + res.syncedStories} record(s)`
        );
        window.setTimeout(() => setSyncNotice(null), 4000);
      } else if (res.failedCount > 0) {
        setSyncNotice(res.errors[0] || 'Sync error — retry when stable');
      }
    } finally {
      setIsSyncing(false);
    }
  }, [projectId, refreshCounts]);

  useEffect(() => {
    refreshCounts();
    const unsub = subscribeOfflineQueueChange(() => {
      refreshCounts();
    });

    const onOnline = () => {
      setIsOnline(true);
      handleSyncNow();
    };
    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshCounts, handleSyncNow]);

  return (
    <div className="flex items-center gap-2 text-[11px]">
      <div
        className={`flex items-center gap-1.5 px-2 py-0.5 rounded border font-medium ${
          isOnline
            ? pendingTotal > 0
              ? 'bg-amber-900/60 border-amber-600/70 text-amber-200'
              : 'bg-emerald-950/70 border-emerald-700/70 text-emerald-300'
            : 'bg-rose-950/80 border-rose-700/80 text-rose-200'
        }`}
      >
        <span
          className={`inline-block w-1.5 h-1.5 rounded-full ${
            isOnline ? (pendingTotal > 0 ? 'bg-amber-400' : 'bg-emerald-400') : 'bg-rose-400'
          }`}
        />
        {isOnline ? (
          pendingTotal > 0 ? (
            <span className="tabular-nums">Online · {pendingTotal} Queued</span>
          ) : (
            <span>Online · All Synced</span>
          )
        ) : (
          <span className="tabular-nums">
            Offline · {pendingTotal} {pendingTotal === 1 ? 'Record' : 'Records'} Queued
          </span>
        )}
      </div>

      {isOnline && pendingTotal > 0 && (
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={isSyncing}
          className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold cursor-pointer disabled:opacity-60 transition-colors"
        >
          {isSyncing ? 'Syncing...' : 'Sync Now'}
        </button>
      )}

      {syncNotice && <span className="text-sky-300 hidden md:inline">{syncNotice}</span>}
    </div>
  );
};
