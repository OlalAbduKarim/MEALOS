import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { DocumentVersion, DocumentVersionEntityType } from '../../types';
import { mealApiClient } from '../../services/apiClient';
import { computeSnapshotDiff, restoreDocumentVersionSafely } from '../../services/versionService';
import Button from './Button';

interface DocumentVersionHistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  entityType: DocumentVersionEntityType;
  entityId: string;
  entityTitle: string;
  currentLiveSnapshot?: Record<string, any> | null;
  canRestore?: boolean;
  onRestoreSnapshot?: (snapshot: Record<string, any>) => Promise<boolean>;
}

export const DocumentVersionHistoryDrawer: React.FC<DocumentVersionHistoryDrawerProps> = ({
  isOpen,
  onClose,
  entityType,
  entityId,
  entityTitle,
  currentLiveSnapshot,
  canRestore = false,
  onRestoreSnapshot
}) => {
  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<DocumentVersion | null>(null);
  const [compareAgainstLive, setCompareAgainstLive] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadVersions = useCallback(async () => {
    if (!isOpen || !entityId) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await mealApiClient.getDocumentVersions(entityType, entityId);
      if (!res.success) {
        setError(res.error || 'Failed to retrieve version history.');
      } else {
        const list = res.data || [];
        setVersions(list);
        setSelectedVersion(prev => (prev && list.find(v => v.id === prev.id)) || list[0] || null);
      }
    } catch (e: any) {
      setError(e?.message || 'Error loading version history.');
    } finally {
      setIsLoading(false);
    }
  }, [isOpen, entityType, entityId]);

  useEffect(() => {
    if (isOpen) {
      setStatusMessage(null);
      setConfirmRestoreId(null);
      loadVersions();
    }
  }, [isOpen, loadVersions]);

  const diffEntries = useMemo(() => {
    if (!selectedVersion) return [];
    const baseline = compareAgainstLive
      ? currentLiveSnapshot || versions[0]?.snapshotData || {}
      : versions[versions.findIndex(v => v.id === selectedVersion.id) + 1]?.snapshotData || {};
    return computeSnapshotDiff(baseline, selectedVersion.snapshotData);
  }, [selectedVersion, compareAgainstLive, currentLiveSnapshot, versions]);

  const changedCount = useMemo(() => diffEntries.filter(d => d.changed).length, [diffEntries]);

  const handleRestore = async (ver: DocumentVersion) => {
    if (!onRestoreSnapshot) return;
    setIsRestoring(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await restoreDocumentVersionSafely(ver, onRestoreSnapshot);
      if (!res.success) {
        setError(res.error || 'Failed to restore selected version.');
      } else {
        setConfirmRestoreId(null);
        setStatusMessage(`Restored snapshot from v${ver.versionNumber} as new version v${res.data?.versionNumber || ''}.`);
        await loadVersions();
      }
    } catch (e: any) {
      setError(e?.message || 'Unexpected error during version restore.');
    } finally {
      setIsRestoring(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[110] bg-neutral-950/60 backdrop-blur-xs flex justify-end">
      <div className="bg-white w-full max-w-4xl h-full flex flex-col border-l border-neutral-200 shadow-2xl">
        {/* Top Bar */}
        <div className="px-6 py-4 border-b border-neutral-200 flex items-center justify-between gap-4 shrink-0 bg-neutral-50">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-wider text-neutral-500">
              Document Version History · {entityType.replace(/_/g, ' ')}
            </p>
            <h3 className="text-lg font-bold text-neutral-900 truncate">{entityTitle}</h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" variant="secondary" onClick={loadVersions} disabled={isLoading}>
              Refresh
            </Button>
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>

        {/* Alerts */}
        {error && (
          <div className="mx-6 mt-4 p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
            <span className="font-semibold">Notice: </span>{error}
          </div>
        )}
        {statusMessage && (
          <div className="mx-6 mt-4 p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 font-medium">
            {statusMessage}
          </div>
        )}

        {/* Split Content */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-12">
          {/* Versions Timeline */}
          <div className="md:col-span-5 border-r border-neutral-200 overflow-y-auto p-4 space-y-2.5 bg-neutral-50/40">
            <div className="flex items-center justify-between px-1 mb-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Recorded Revisions ({versions.length})
              </span>
            </div>

            {isLoading ? (
              <div className="py-10 text-center text-xs text-neutral-500">Loading version trail...</div>
            ) : versions.length === 0 ? (
              <div className="p-6 bg-white border border-neutral-200 rounded text-center space-y-2">
                <p className="text-xs font-semibold text-neutral-700">No historical revisions recorded yet</p>
                <p className="text-[11px] text-neutral-500">
                  Revisions are automatically captured whenever this record is saved or updated.
                </p>
              </div>
            ) : (
              versions.map((ver, index) => {
                const isSelected = selectedVersion?.id === ver.id;
                return (
                  <div
                    key={ver.id}
                    onClick={() => {
                      setSelectedVersion(ver);
                      setConfirmRestoreId(null);
                    }}
                    className={`p-3.5 rounded border cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-primary-50/60 border-primary-400'
                        : 'bg-white border-neutral-200 hover:border-neutral-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono text-xs font-bold text-primary-700">
                        v{ver.versionNumber}
                        {index === 0 && ' (Latest)'}
                      </span>
                      <span className="font-mono text-[11px] text-neutral-500">
                        {new Date(ver.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-neutral-800">{ver.changeSummary}</p>
                    <div className="flex items-center justify-between mt-2 text-[11px] text-neutral-500">
                      <span>Author: {ver.authorName}</span>
                      {ver.restoredFromVersionId && (
                        <span className="text-amber-700 font-medium">Restore Revision</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Diff & Snapshot Preview */}
          <div className="md:col-span-7 overflow-y-auto p-5 space-y-4">
            {selectedVersion ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200">
                  <div>
                    <h4 className="text-sm font-bold text-neutral-900">
                      Revision v{selectedVersion.versionNumber} Snapshot & Comparison
                    </h4>
                    <p className="text-xs text-neutral-500">
                      Saved by {selectedVersion.authorName} on{' '}
                      <span className="font-mono">{new Date(selectedVersion.createdAt).toLocaleString()}</span>
                    </p>
                  </div>

                  {canRestore && onRestoreSnapshot && (
                    confirmRestoreId === selectedVersion.id ? (
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setConfirmRestoreId(null)} disabled={isRestoring}>
                          Cancel
                        </Button>
                        <Button size="sm" variant="primary" onClick={() => handleRestore(selectedVersion)} disabled={isRestoring}>
                          {isRestoring ? 'Restoring...' : `Confirm Restore v${selectedVersion.versionNumber}`}
                        </Button>
                      </div>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => setConfirmRestoreId(selectedVersion.id)}>
                        Restore as New Version
                      </Button>
                    )
                  )}
                </div>

                <div className="flex items-center justify-between text-xs bg-neutral-50 border border-neutral-200 rounded px-3 py-2">
                  <span className="text-neutral-600">
                    Differences detected: <strong className="font-mono text-neutral-900">{changedCount}</strong> fields
                  </span>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 cursor-pointer text-neutral-700">
                      <input
                        type="radio"
                        checked={compareAgainstLive}
                        onChange={() => setCompareAgainstLive(true)}
                      />
                      Compare vs Live Record
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer text-neutral-700">
                      <input
                        type="radio"
                        checked={!compareAgainstLive}
                        onChange={() => setCompareAgainstLive(false)}
                      />
                      Compare vs Prior Version
                    </label>
                  </div>
                </div>

                <div className="border border-neutral-200 rounded overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-neutral-100 text-neutral-600 border-b border-neutral-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold w-1/4">Field</th>
                        <th className="py-2 px-3 font-semibold w-3/8">Comparison Baseline</th>
                        <th className="py-2 px-3 font-semibold w-3/8">v{selectedVersion.versionNumber} Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {diffEntries.map(entry => (
                        <tr key={entry.field} className={entry.changed ? 'bg-amber-50/60' : 'bg-white'}>
                          <td className="py-2 px-3 font-mono text-[11px] font-semibold text-neutral-700 align-top">
                            {entry.field}
                          </td>
                          <td className="py-2 px-3 text-neutral-500 whitespace-pre-wrap break-words align-top max-w-[220px]">
                            {entry.before}
                          </td>
                          <td className={`py-2 px-3 whitespace-pre-wrap break-words align-top max-w-[220px] ${
                            entry.changed ? 'text-neutral-900 font-semibold' : 'text-neutral-700'
                          }`}>
                            {entry.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-xs text-neutral-500">
                Select a revision from the timeline to inspect field values and restore if needed.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DocumentVersionHistoryDrawer;
