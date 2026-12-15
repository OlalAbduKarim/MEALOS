import Dexie, { Table } from 'dexie';
import { Questionnaire, StudioFormSubmission, SuccessStory } from '../types';
import { fieldStudioService } from './fieldStudioService';
import { mealApiClient } from './apiClient';
import { evaluateSubmissionQualityFlags } from '../utils/questionnaireEngine';

export const LOCAL_BLOB_PREFIX = 'local_blob:';

export interface CachedQuestionnaireRow {
  id: string;
  projectId: string;
  updatedAt: string;
  questionnaire: Questionnaire;
}

export interface MediaBlobRow {
  id: string; // matches suffix after local_blob:
  ownerRecordId: string;
  kind: 'image' | 'audio';
  filename: string;
  mimeType: string;
  blob: Blob;
  createdAt: string;
}

export interface PendingSyncSubmissionRow {
  id: string;
  questionnaireId: string;
  projectId: string;
  submission: StudioFormSubmission;
  createdAt: string;
  syncStatus: 'pending' | 'syncing' | 'error';
  lastError?: string;
}

export interface PendingSuccessStoryRow {
  id: string;
  projectId: string;
  story: SuccessStory;
  createdAt: string;
  syncStatus: 'pending' | 'syncing' | 'error';
  lastError?: string;
}

class MealosFieldDatabase extends Dexie {
  cachedQuestionnaires!: Table<CachedQuestionnaireRow, string>;
  mediaBlobs!: Table<MediaBlobRow, string>;
  pendingSyncSubmissions!: Table<PendingSyncSubmissionRow, string>;
  pendingSuccessStories!: Table<PendingSuccessStoryRow, string>;

  constructor() {
    super('mealos_field_studio_db');
    this.version(1).stores({
      cachedQuestionnaires: 'id, projectId, updatedAt',
      mediaBlobs: 'id, ownerRecordId, kind, createdAt',
      pendingSyncSubmissions: 'id, questionnaireId, projectId, syncStatus, createdAt',
      pendingSuccessStories: 'id, projectId, syncStatus, createdAt'
    });
  }
}

export const fieldOfflineDb = new MealosFieldDatabase();

type QueueChangeListener = () => void;
const listeners = new Set<QueueChangeListener>();

export const subscribeOfflineQueueChange = (fn: QueueChangeListener): (() => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const notifyQueueChange = () => {
  listeners.forEach(fn => {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  });
};

export const isLocalBlobToken = (val: unknown): val is string =>
  typeof val === 'string' && val.startsWith(LOCAL_BLOB_PREFIX);

export const extractBlobIdFromToken = (token: string): string =>
  token.startsWith(LOCAL_BLOB_PREFIX) ? token.slice(LOCAL_BLOB_PREFIX.length) : token;

export const fieldOfflineSync = {
  async saveMediaBlob(params: {
    ownerRecordId: string;
    kind: 'image' | 'audio';
    filename: string;
    blob: Blob;
  }): Promise<string> {
    const id = crypto.randomUUID();
    await fieldOfflineDb.mediaBlobs.put({
      id,
      ownerRecordId: params.ownerRecordId,
      kind: params.kind,
      filename: params.filename,
      mimeType: params.blob.type || (params.kind === 'audio' ? 'audio/webm' : 'image/jpeg'),
      blob: params.blob,
      createdAt: new Date().toISOString()
    });
    return `${LOCAL_BLOB_PREFIX}${id}`;
  },

  async getMediaBlob(tokenOrId: string): Promise<MediaBlobRow | undefined> {
    const id = extractBlobIdFromToken(tokenOrId);
    return fieldOfflineDb.mediaBlobs.get(id);
  },

  async deleteMediaBlob(tokenOrId: string): Promise<void> {
    const id = extractBlobIdFromToken(tokenOrId);
    await fieldOfflineDb.mediaBlobs.delete(id);
  },

  async cacheQuestionnaires(projectId: string, questionnaires: Questionnaire[]): Promise<void> {
    const activeOnes = questionnaires.filter(q => q.status === 'active' || q.status === 'draft');
    await fieldOfflineDb.transaction('rw', fieldOfflineDb.cachedQuestionnaires, async () => {
      await fieldOfflineDb.cachedQuestionnaires.where('projectId').equals(projectId).delete();
      if (activeOnes.length > 0) {
        await fieldOfflineDb.cachedQuestionnaires.bulkPut(
          activeOnes.map(q => ({
            id: q.id,
            projectId: q.projectId,
            updatedAt: q.updatedAt || new Date().toISOString(),
            questionnaire: q
          }))
        );
      }
    });
  },

  async getCachedQuestionnaires(projectId: string): Promise<Questionnaire[]> {
    const rows = await fieldOfflineDb.cachedQuestionnaires.where('projectId').equals(projectId).toArray();
    return rows.map(r => r.questionnaire);
  },

  async getCachedQuestionnaireById(questionnaireId: string): Promise<Questionnaire | undefined> {
    const row = await fieldOfflineDb.cachedQuestionnaires.get(questionnaireId);
    return row?.questionnaire;
  },

  async queueSubmission(submission: StudioFormSubmission): Promise<PendingSyncSubmissionRow> {
    const row: PendingSyncSubmissionRow = {
      id: submission.id,
      questionnaireId: submission.questionnaireId,
      projectId: submission.projectId,
      submission: {
        ...submission,
        collectedOffline: true,
        syncedAt: null
      },
      createdAt: submission.submittedAt || new Date().toISOString(),
      syncStatus: 'pending'
    };
    await fieldOfflineDb.pendingSyncSubmissions.put(row);
    notifyQueueChange();
    return row;
  },

  async queueSuccessStory(story: SuccessStory): Promise<PendingSuccessStoryRow> {
    const row: PendingSuccessStoryRow = {
      id: story.id,
      projectId: story.projectId,
      story: {
        ...story,
        pendingOfflineSync: true
      },
      createdAt: story.capturedAt || new Date().toISOString(),
      syncStatus: 'pending'
    };
    await fieldOfflineDb.pendingSuccessStories.put(row);
    notifyQueueChange();
    return row;
  },

  async getPendingCounts(projectId?: string): Promise<{
    submissions: number;
    stories: number;
    total: number;
  }> {
    const [submissions, stories] = await Promise.all([
      projectId
        ? fieldOfflineDb.pendingSyncSubmissions.where('projectId').equals(projectId).count()
        : fieldOfflineDb.pendingSyncSubmissions.count(),
      projectId
        ? fieldOfflineDb.pendingSuccessStories.where('projectId').equals(projectId).count()
        : fieldOfflineDb.pendingSuccessStories.count()
    ]);
    return {
      submissions,
      stories,
      total: submissions + stories
    };
  },

  async listPendingSubmissions(
    projectId?: string,
    questionnaireId?: string
  ): Promise<PendingSyncSubmissionRow[]> {
    let rows = projectId
      ? await fieldOfflineDb.pendingSyncSubmissions.where('projectId').equals(projectId).toArray()
      : await fieldOfflineDb.pendingSyncSubmissions.toArray();
    if (questionnaireId) {
      rows = rows.filter(r => r.questionnaireId === questionnaireId);
    }
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async listPendingSuccessStories(projectId?: string): Promise<PendingSuccessStoryRow[]> {
    const rows = projectId
      ? await fieldOfflineDb.pendingSuccessStories.where('projectId').equals(projectId).toArray()
      : await fieldOfflineDb.pendingSuccessStories.toArray();
    return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  /**
   * Resolves any local_blob:<id> entries inside an answer map or media array by uploading to Supabase Storage
   * and returning the persisted storage path.
   */
  async uploadLocalMediaReferences(params: {
    projectId: string;
    recordId: string;
    answers: Record<string, any>;
    uploadedTokenIds: string[];
  }): Promise<{ resolvedAnswers: Record<string, any>; error?: string }> {
    const nextAnswers: Record<string, any> = { ...params.answers };

    const resolveSingleToken = async (val: string): Promise<{ value: string; error?: string }> => {
      if (!isLocalBlobToken(val)) return { value: val };
      const blobId = extractBlobIdFromToken(val);
      const blobRow = await fieldOfflineDb.mediaBlobs.get(blobId);
      if (!blobRow) {
        return { value: val };
      }
      const uploadRes = await fieldStudioService.uploadFieldMediaBlob({
        projectId: params.projectId,
        recordId: params.recordId,
        blob: blobRow.blob,
        filename: blobRow.filename
      });
      if (!uploadRes.success || !uploadRes.storagePath) {
        return { value: val, error: uploadRes.error || `Media upload failed for ${blobRow.filename}` };
      }
      params.uploadedTokenIds.push(blobId);
      return { value: uploadRes.storagePath };
    };

    for (const [key, val] of Object.entries(nextAnswers)) {
      if (isLocalBlobToken(val)) {
        const res = await resolveSingleToken(val);
        if (res.error) return { resolvedAnswers: nextAnswers, error: res.error };
        nextAnswers[key] = res.value;
      } else if (Array.isArray(val) && val.some(item => isLocalBlobToken(item))) {
        const mappedArr: any[] = [];
        for (const item of val) {
          if (isLocalBlobToken(item)) {
            const res = await resolveSingleToken(item);
            if (res.error) return { resolvedAnswers: nextAnswers, error: res.error };
            mappedArr.push(res.value);
          } else {
            mappedArr.push(item);
          }
        }
        nextAnswers[key] = mappedArr;
      }
    }

    return { resolvedAnswers: nextAnswers };
  },

  /**
   * Synchronizes all pending offline submissions and offline success stories to Supabase.
   * Only removes a Dexie record AFTER confirmed Supabase DB + Storage writes succeed.
   */
  async syncAllPending(params?: {
    projectId?: string;
    questionnaireLookup?: Map<string, Questionnaire>;
  }): Promise<{
    syncedSubmissions: number;
    syncedStories: number;
    failedCount: number;
    errors: string[];
  }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return {
        syncedSubmissions: 0,
        syncedStories: 0,
        failedCount: 0,
        errors: ['Device is currently offline. Records remain safely queued locally.']
      };
    }

    let syncedSubmissions = 0;
    let syncedStories = 0;
    let failedCount = 0;
    const errors: string[] = [];

    const pendingSubs = await this.listPendingSubmissions(params?.projectId);
    for (const row of pendingSubs) {
      try {
        await fieldOfflineDb.pendingSyncSubmissions.update(row.id, {
          syncStatus: 'syncing',
          lastError: undefined
        });

        const uploadedBlobIds: string[] = [];
        const mediaRes = await this.uploadLocalMediaReferences({
          projectId: row.projectId,
          recordId: row.id,
          answers: row.submission.answers || {},
          uploadedTokenIds: uploadedBlobIds
        });

        if (mediaRes.error) {
          throw new Error(mediaRes.error);
        }

        const syncedAt = new Date().toISOString();
        const readySubmission: StudioFormSubmission = {
          ...row.submission,
          answers: mediaRes.resolvedAnswers,
          syncedAt
        };

        // Load questionnaire & peer submissions to compute quality flags accurately
        let questionnaire = params?.questionnaireLookup?.get(row.questionnaireId);
        if (!questionnaire) {
          questionnaire = await this.getCachedQuestionnaireById(row.questionnaireId);
        }
        if (!questionnaire) {
          const qListRes = await fieldStudioService.listQuestionnaires(row.projectId);
          questionnaire = qListRes.data?.find(q => q.id === row.questionnaireId);
        }

        let flags: ReturnType<typeof evaluateSubmissionQualityFlags> = [];
        if (questionnaire) {
          const existingRes = await fieldStudioService.listSubmissionsWithFlags(row.questionnaireId);
          flags = evaluateSubmissionQualityFlags({
            submission: readySubmission,
            questionnaire,
            existingSubmissions: existingRes.data || []
          });
        }

        const saveRes = await fieldStudioService.saveSubmissionWithFlags(readySubmission, flags);
        if (!saveRes.success) {
          throw new Error(saveRes.error || 'Failed to save submission to Supabase.');
        }

        // Confirmed DB write -> delete local queue item and uploaded media blobs
        await fieldOfflineDb.pendingSyncSubmissions.delete(row.id);
        if (uploadedBlobIds.length > 0) {
          await fieldOfflineDb.mediaBlobs.bulkDelete(uploadedBlobIds);
        }
        syncedSubmissions += 1;
      } catch (e: any) {
        failedCount += 1;
        const msg = e?.message || 'Unknown sync failure';
        errors.push(`Submission ${row.id.slice(0, 8)}: ${msg}`);
        await fieldOfflineDb.pendingSyncSubmissions.update(row.id, {
          syncStatus: 'error',
          lastError: msg
        });
      }
    }

    const pendingStories = await this.listPendingSuccessStories(params?.projectId);
    for (const row of pendingStories) {
      try {
        await fieldOfflineDb.pendingSuccessStories.update(row.id, {
          syncStatus: 'syncing',
          lastError: undefined
        });

        const uploadedBlobIds: string[] = [];
        const mediaRes = await this.uploadLocalMediaReferences({
          projectId: row.projectId,
          recordId: row.id,
          answers: {
            imageUrls: row.story.imageUrls || [],
            audioUrls: row.story.audioUrls || []
          },
          uploadedTokenIds: uploadedBlobIds
        });

        if (mediaRes.error) {
          throw new Error(mediaRes.error);
        }

        const readyStory: SuccessStory = {
          ...row.story,
          imageUrls: mediaRes.resolvedAnswers.imageUrls || [],
          audioUrls: mediaRes.resolvedAnswers.audioUrls || [],
          pendingOfflineSync: false
        };

        const saveRes = await mealApiClient.saveSuccessStory(readyStory);
        if (!saveRes.success) {
          throw new Error(saveRes.error || 'Failed to save Success Story to Supabase.');
        }

        await fieldOfflineDb.pendingSuccessStories.delete(row.id);
        if (uploadedBlobIds.length > 0) {
          await fieldOfflineDb.mediaBlobs.bulkDelete(uploadedBlobIds);
        }
        syncedStories += 1;
      } catch (e: any) {
        failedCount += 1;
        const msg = e?.message || 'Unknown story sync failure';
        errors.push(`Story "${row.story.title}": ${msg}`);
        await fieldOfflineDb.pendingSuccessStories.update(row.id, {
          syncStatus: 'error',
          lastError: msg
        });
      }
    }

    notifyQueueChange();
    return { syncedSubmissions, syncedStories, failedCount, errors };
  }
};
