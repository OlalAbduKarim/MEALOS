import React, { useEffect, useState } from 'react';
import { SuccessStory, ModalDataSuccessStory } from '../../types';
import Button from '../ui/Button';
import Card from '../ui/Card';
import { PlusIcon, BookOpenIcon, EditIcon, DeleteIcon } from '../../constants';
import {
  fieldOfflineSync,
  isLocalBlobToken,
  subscribeOfflineQueueChange
} from '../../services/fieldOfflineDb';
import { fieldStudioService } from '../../services/fieldStudioService';

interface SuccessStoriesRepoViewProps {
  successStories: SuccessStory[];
  activeProjectName: string | undefined;
  activeProjectId: string | null;
  onOpenModal: (type: 'ADD_SUCCESS_STORY' | 'EDIT_SUCCESS_STORY', data: ModalDataSuccessStory) => void;
  onDeleteStory: (storyId: string) => void;
  onStoriesSynced?: () => void;
}

const StoryMediaGallery: React.FC<{ story: SuccessStory }> = ({ story }) => {
  const [resolvedImages, setResolvedImages] = useState<string[]>([]);
  const [resolvedAudio, setResolvedAudio] = useState<string[]>([]);
  const [zoomedSrc, setZoomedSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const objectUrls: string[] = [];

    const resolveTokens = async (tokens: string[] = []) => {
      const out: string[] = [];
      for (const token of tokens) {
        if (!token) continue;
        if (isLocalBlobToken(token)) {
          const row = await fieldOfflineSync.getMediaBlob(token);
          if (row?.blob) {
            const url = URL.createObjectURL(row.blob);
            objectUrls.push(url);
            out.push(url);
          }
        } else {
          const signed = await fieldStudioService.getSignedMediaUrl(token);
          if (signed) out.push(signed);
        }
      }
      return out;
    };

    const run = async () => {
      const [imgs, auds] = await Promise.all([
        resolveTokens(story.imageUrls || []),
        resolveTokens(story.audioUrls || [])
      ]);
      if (active) {
        setResolvedImages(imgs);
        setResolvedAudio(auds);
      }
    };

    run();
    return () => {
      active = false;
      objectUrls.forEach(u => URL.revokeObjectURL(u));
    };
  }, [story.id, JSON.stringify(story.imageUrls || []), JSON.stringify(story.audioUrls || [])]);

  if ((story.imageUrls?.length || 0) === 0 && (story.audioUrls?.length || 0) === 0) {
    return null;
  }

  return (
    <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
      {resolvedAudio.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Audio Testimony
          </div>
          {resolvedAudio.map((src, i) => (
            <audio key={i} controls src={src} className="w-full h-9" />
          ))}
        </div>
      )}

      {resolvedImages.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Field Photography
          </div>
          <div className="flex flex-wrap gap-2">
            {resolvedImages.map((src, idx) => (
              <img
                key={idx}
                src={src}
                alt={`${story.title} evidence ${idx + 1}`}
                onClick={() => setZoomedSrc(src)}
                className="w-24 h-24 object-cover rounded-lg border border-slate-200 cursor-zoom-in"
              />
            ))}
          </div>
        </div>
      )}

      {zoomedSrc && (
        <div
          className="fixed inset-0 z-[125] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomedSrc(null)}
        >
          <img src={zoomedSrc} alt="Zoomed field photograph" className="max-h-[85vh] rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  );
};

const SuccessStoriesRepoView: React.FC<SuccessStoriesRepoViewProps> = ({
  successStories,
  activeProjectName,
  activeProjectId,
  onOpenModal,
  onDeleteStory,
  onStoriesSynced
}) => {
  const [offlineStories, setOfflineStories] = useState<SuccessStory[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  const loadOfflineStories = async () => {
    if (!activeProjectId) {
      setOfflineStories([]);
      return;
    }
    const rows = await fieldOfflineSync.listPendingSuccessStories(activeProjectId);
    setOfflineStories(rows.map(r => ({ ...r.story, pendingOfflineSync: true })));
  };

  useEffect(() => {
    loadOfflineStories();
    return subscribeOfflineQueueChange(() => {
      loadOfflineStories();
    });
  }, [activeProjectId]);

  const handleSyncOfflineStories = async () => {
    if (!activeProjectId) return;
    setIsSyncing(true);
    try {
      await fieldOfflineSync.syncAllPending({ projectId: activeProjectId });
      await loadOfflineStories();
      onStoriesSynced?.();
    } finally {
      setIsSyncing(false);
    }
  };

  if (!activeProjectId) {
    return (
      <div className="p-6 bg-white rounded-lg shadow-md text-center">
        <p className="text-neutral-600">Please select an active project to manage success stories.</p>
      </div>
    );
  }

  const serverStories = successStories.filter(story => story.projectId === activeProjectId);
  const mergedStories = [
    ...offlineStories.filter(os => !serverStories.some(ss => ss.id === os.id)),
    ...serverStories
  ].sort((a, b) => new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime());

  return (
    <div className="p-4 sm:p-6 bg-white rounded-xl border border-slate-200 max-w-5xl mx-auto my-4">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-5 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <BookOpenIcon className="w-6 h-6 text-primary" />
            Success Stories Repository
          </h2>
          {activeProjectName && (
            <p className="text-xs text-slate-500 mt-0.5">
              Project: {activeProjectName} · Written narratives, field photos & voice testimonies
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {offlineStories.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              onClick={handleSyncOfflineStories}
              disabled={isSyncing}
            >
              {isSyncing ? 'Syncing...' : `Sync ${offlineStories.length} Offline`}
            </Button>
          )}
          <Button
            onClick={() => onOpenModal('ADD_SUCCESS_STORY', { projectId: activeProjectId })}
            leftIcon={<PlusIcon />}
          >
            Add Field Story
          </Button>
        </div>
      </div>

      {mergedStories.length === 0 ? (
        <Card className="text-center py-12 border border-dashed border-slate-200 shadow-none">
          <BookOpenIcon className="mx-auto h-12 w-12 text-slate-300 mb-3" />
          <h3 className="text-base font-semibold text-slate-800">No Success Stories Yet</h3>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            Capture field stories with photos, voice audio, and GPS directly or promote any Field Studio submission.
          </p>
          <Button
            onClick={() => onOpenModal('ADD_SUCCESS_STORY', { projectId: activeProjectId })}
            leftIcon={<PlusIcon />}
          >
            Capture First Story
          </Button>
        </Card>
      ) : (
        <div className="space-y-4">
          {mergedStories.map(story => (
            <div
              key={story.id}
              className="border border-slate-200 rounded-xl p-4 sm:p-5 bg-white hover:border-slate-300 transition-colors"
            >
              <div className="flex flex-wrap justify-between items-start gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{story.title}</h3>
                    {story.pendingOfflineSync && (
                      <span className="text-[11px] font-semibold text-amber-700">
                        · Queued Offline
                      </span>
                    )}
                    {story.linkedSubmissionId && (
                      <span className="text-[11px] font-semibold text-sky-700">
                        · Promoted from Field Submission
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                    <span className="tabular-nums">
                      {new Date(story.dateAdded).toLocaleDateString()}
                    </span>
                    {story.narratorName && <span>· Narrator: {story.narratorName}</span>}
                    {story.locationName && <span>· {story.locationName}</span>}
                    {story.gpsLat !== null && story.gpsLat !== undefined && story.gpsLng !== null && story.gpsLng !== undefined && (
                      <span className="tabular-nums font-mono text-[11px]">
                        · {story.gpsLat.toFixed(4)}, {story.gpsLng.toFixed(4)}
                      </span>
                    )}
                  </div>
                </div>

                {!story.pendingOfflineSync && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        onOpenModal('EDIT_SUCCESS_STORY', { story, projectId: activeProjectId })
                      }
                      aria-label="Edit story"
                    >
                      <EditIcon className="w-4 h-4" />
                    </Button>
                    {confirmDeleteId === story.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteStory(story.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 rounded bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded border border-slate-300 text-xs cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600 hover:bg-rose-50"
                        onClick={() => setConfirmDeleteId(story.id)}
                        aria-label="Delete story"
                      >
                        <DeleteIcon className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="text-sm text-slate-700 mt-3 whitespace-pre-wrap leading-relaxed">
                {story.narrative}
              </div>

              <StoryMediaGallery story={story} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default SuccessStoriesRepoView;
