import React, { useEffect, useState } from 'react';
import { SuccessStory } from '../types';
import Modal from './ui/Modal';
import Input from './ui/Input';
import Textarea from './ui/Textarea';
import Button from './ui/Button';
import { AudioRecorderControl } from './ui/AudioRecorderControl';
import { FieldPhotoCapture } from './ui/FieldPhotoCapture';
import { fieldOfflineSync } from '../services/fieldOfflineDb';

interface SuccessStoryFormProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (storyData: Omit<SuccessStory, 'id' | 'projectId'> | SuccessStory) => Promise<void> | void;
  initialData?: SuccessStory;
  projectId: string;
}

export const SuccessStoryForm: React.FC<SuccessStoryFormProps> = ({
  isOpen,
  onClose,
  onSubmit,
  initialData,
  projectId
}) => {
  const [recordId, setRecordId] = useState<string>(() => initialData?.id || `story_${crypto.randomUUID()}`);
  const [title, setTitle] = useState('');
  const [narrative, setNarrative] = useState('');
  const [dateAdded, setDateAdded] = useState(() => new Date().toISOString().split('T')[0]);
  const [narratorName, setNarratorName] = useState('');
  const [locationName, setLocationName] = useState('');
  const [gpsLat, setGpsLat] = useState<number | null>(null);
  const [gpsLng, setGpsLng] = useState<number | null>(null);
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [audioUrls, setAudioUrls] = useState<string[]>([]);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setRecordId(initialData?.id || `story_${crypto.randomUUID()}`);
    setTitle(initialData?.title || '');
    setNarrative(initialData?.narrative || '');
    setDateAdded(initialData?.dateAdded || new Date().toISOString().split('T')[0]);
    setNarratorName(initialData?.narratorName || '');
    setLocationName(initialData?.locationName || '');
    setGpsLat(initialData?.gpsLat ?? null);
    setGpsLng(initialData?.gpsLng ?? null);
    setImageUrls(initialData?.imageUrls || []);
    setAudioUrls(initialData?.audioUrls || []);
    setGpsNotice(null);
    setFormError(null);
    setIsSubmitting(false);

    // Silent GPS check when adding a new field story
    if (!initialData && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => {
          setGpsLat(Number(pos.coords.latitude.toFixed(6)));
          setGpsLng(Number(pos.coords.longitude.toFixed(6)));
        },
        () => {},
        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
      );
    }
  }, [initialData, isOpen]);

  const handleCaptureGps = () => {
    setGpsNotice(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNotice('Geolocation is unavailable on this browser.');
      return;
    }
    setGpsNotice('Acquiring coordinates...');
    navigator.geolocation.getCurrentPosition(
      pos => {
        setGpsLat(Number(pos.coords.latitude.toFixed(6)));
        setGpsLng(Number(pos.coords.longitude.toFixed(6)));
        setGpsNotice(null);
      },
      () => setGpsNotice('Unable to lock GPS location.'),
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || (!narrative.trim() && audioUrls.length === 0)) {
      setFormError('Story title and either written narrative or an audio recording are required.');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      const payloadBase: SuccessStory = {
        id: recordId,
        projectId,
        title: title.trim(),
        narrative: narrative.trim() || '(Audio-recorded testimony)',
        dateAdded: dateAdded || new Date().toISOString().split('T')[0],
        narratorName: narratorName.trim() || undefined,
        locationName: locationName.trim() || undefined,
        gpsLat,
        gpsLng,
        imageUrls,
        audioUrls,
        linkedSubmissionId: initialData?.linkedSubmissionId || null,
        capturedAt: initialData?.capturedAt || new Date().toISOString()
      };

      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!isOnline) {
        await fieldOfflineSync.queueSuccessStory(payloadBase);
        onClose();
        return;
      }

      // Upload any local Dexie blobs before saving to Supabase
      const uploadedTokenIds: string[] = [];
      const mediaRes = await fieldOfflineSync.uploadLocalMediaReferences({
        projectId,
        recordId,
        answers: {
          imageUrls: payloadBase.imageUrls || [],
          audioUrls: payloadBase.audioUrls || []
        },
        uploadedTokenIds
      });

      if (mediaRes.error) {
        // Safely queue offline instead of failing
        await fieldOfflineSync.queueSuccessStory(payloadBase);
        onClose();
        return;
      }

      const finalStory: SuccessStory = {
        ...payloadBase,
        imageUrls: mediaRes.resolvedAnswers.imageUrls || [],
        audioUrls: mediaRes.resolvedAnswers.audioUrls || [],
        pendingOfflineSync: false
      };

      if (initialData) {
        await onSubmit(finalStory);
      } else {
        const { id: _ignoredId, projectId: _ignoredProj, ...rest } = finalStory;
        await onSubmit({
          ...rest,
          ...(finalStory as any)
        });
      }

      if (uploadedTokenIds.length > 0) {
        const { fieldOfflineDb } = await import('../services/fieldOfflineDb');
        await fieldOfflineDb.mediaBlobs.bulkDelete(uploadedTokenIds);
      }
      onClose();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save success story.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={initialData ? 'Edit Field Success Story' : 'Capture Field Success Story'}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {formError && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-md text-xs font-medium">
            {formError}
          </div>
        )}

        <Input
          label="Story Headline"
          id="storyTitle"
          name="title"
          value={title}
          onChange={e => setTitle(e.target.value)}
          required
          placeholder="e.g., Community Water Access Milestone in North District"
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Input
            label="Narrator / Contributor"
            id="storyNarrator"
            name="narratorName"
            value={narratorName}
            onChange={e => setNarratorName(e.target.value)}
            placeholder="Optional name or role"
          />
          <Input
            label="Community / Location"
            id="storyLocation"
            name="locationName"
            value={locationName}
            onChange={e => setLocationName(e.target.value)}
            placeholder="Village, district, or site"
          />
          <Input
            label="Date Documented"
            id="storyDateAdded"
            name="dateAdded"
            type="date"
            value={dateAdded}
            onChange={e => setDateAdded(e.target.value)}
            required
          />
        </div>

        <Textarea
          label="Written Story / Context"
          id="storyNarrative"
          name="narrative"
          value={narrative}
          onChange={e => setNarrative(e.target.value)}
          rows={4}
          placeholder="Describe what changed, evidence observed, or quotes from the field..."
        />

        <AudioRecorderControl
          ownerRecordId={recordId}
          label="Audio Testimony / Voice Interview (Optional · Works Offline)"
          value={audioUrls[0] || null}
          onChange={token => setAudioUrls(token ? [token] : [])}
        />

        <FieldPhotoCapture
          ownerRecordId={recordId}
          label="Field Photos (Auto-compressed · Works Offline)"
          value={imageUrls}
          onChange={setImageUrls}
          multiple={true}
        />

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-700 tabular-nums">
            {gpsLat !== null && gpsLng !== null
              ? `GPS Coordinates: ${gpsLat}, ${gpsLng}`
              : gpsNotice || 'GPS coordinates not attached'}
          </span>
          <button
            type="button"
            onClick={handleCaptureGps}
            className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-medium text-slate-700 cursor-pointer"
          >
            {gpsLat !== null ? 'Refresh GPS' : 'Attach GPS'}
          </button>
        </div>

        <div className="flex justify-end space-x-3 pt-3 border-t border-slate-200">
          <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting
              ? 'Saving...'
              : typeof navigator !== 'undefined' && !navigator.onLine
                ? 'Save Offline to Queue'
                : initialData
                  ? 'Save Changes'
                  : 'Save Story'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default SuccessStoryForm;
