import { CollectionForm, FormSubmission } from '../types';
import { mealApiClient } from './apiClient';
import { accessControl } from './authService';

export type OfflineQueueStatus = 'draft' | 'queued' | 'syncing' | 'synced' | 'failed' | 'conflict';

export interface OfflineConflictInfo {
  serverRecord: FormSubmission;
  reason: string;
  detectedAt: string;
}

export interface OfflineQueueItem {
  clientMutationId: string;
  submissionId: string;
  projectId: string;
  organisationId?: string;
  formId: string;
  formTitle: string;
  submission: FormSubmission;
  status: OfflineQueueStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: number | null;
  lastAttemptAt?: string;
  syncedAt?: string;
  lastError?: string;
  conflictData?: OfflineConflictInfo;
  createdAt: string;
  updatedAt: string;
}

export interface CachedFormRecord extends CollectionForm {
  cachedAt: string;
}

export interface SyncBatchSummary {
  processed: number;
  synced: number;
  conflicts: number;
  failed: number;
  requeued: number;
}

const DB_NAME = 'meal_insights_offline_db';
const DB_VERSION = 1;
const STORE_QUEUE = 'offline_queue';
const STORE_FORMS = 'cached_forms';
const DEFAULT_MAX_ATTEMPTS = 5;

export function generateStableId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).substring(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function computeBackoffMs(attempts: number, baseMs = 2000, maxMs = 60000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempts - 1)));
  return Math.round(exp);
}

export function isNonRetryableError(message?: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('row-level security') ||
    lower.includes('rls') ||
    lower.includes('permission denied') ||
    lower.includes('violates') ||
    lower.includes('foreign key') ||
    lower.includes('null value') ||
    lower.includes('invalid input') ||
    lower.includes('not configured') ||
    lower.includes('validation') ||
    lower.includes('jwt') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden')
  );
}

export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableSerialize(obj[k])}`).join(',')}}`;
}

export function validateSubmissionAgainstForm(
  submission: FormSubmission,
  form?: CollectionForm | null
): string | null {
  if (!submission.projectId) return 'Validation error: Missing project ID.';
  if (!submission.formId) return 'Validation error: Missing collection form ID.';
  if (!submission.enumeratorName?.trim()) return 'Validation error: Missing enumerator name.';
  if (!form) return null;

  for (const field of form.fields) {
    const val = submission.data?.[field.id];
    const isEmpty =
      val === undefined ||
      val === null ||
      val === '' ||
      (Array.isArray(val) && val.length === 0);

    if (field.required && isEmpty) {
      return `Validation error: Required field "${field.label}" is missing.`;
    }

    if (!isEmpty && field.fieldType === 'number') {
      const num = typeof val === 'number' ? val : Number(val);
      if (isNaN(num)) {
        return `Validation error: "${field.label}" must be a valid number.`;
      }
      if (field.minValue !== undefined && num < field.minValue) {
        return `Validation error: "${field.label}" (${num}) is below minimum (${field.minValue}).`;
      }
      if (field.maxValue !== undefined && num > field.maxValue) {
        return `Validation error: "${field.label}" (${num}) exceeds maximum (${field.maxValue}).`;
      }
    }
  }
  return null;
}

/**
 * Storage adapter over IndexedDB with clean in-memory fallback for non-IndexedDB environments (e.g. Node unit tests).
 */
class OfflineIndexedDbAdapter {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private memoryQueue = new Map<string, OfflineQueueItem>();
  private memoryForms = new Map<string, CachedFormRecord>();

  private hasIndexedDb(): boolean {
    return typeof indexedDB !== 'undefined';
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          const queueStore = db.createObjectStore(STORE_QUEUE, { keyPath: 'clientMutationId' });
          queueStore.createIndex('projectId', 'projectId', { unique: false });
          queueStore.createIndex('status', 'status', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_FORMS)) {
          const formsStore = db.createObjectStore(STORE_FORMS, { keyPath: 'id' });
          formsStore.createIndex('projectId', 'projectId', { unique: false });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        this.dbPromise = null;
        reject(request.error || new Error('Failed to open IndexedDB offline store.'));
      };
    });

    return this.dbPromise;
  }

  async putQueueItem(item: OfflineQueueItem): Promise<void> {
    if (!this.hasIndexedDb()) {
      this.memoryQueue.set(item.clientMutationId, { ...item });
      return;
    }
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
    });
  }

  async getQueueItem(clientMutationId: string): Promise<OfflineQueueItem | null> {
    if (!this.hasIndexedDb()) {
      return this.memoryQueue.get(clientMutationId) || null;
    }
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const req = tx.objectStore(STORE_QUEUE).get(clientMutationId);
      req.onsuccess = () => resolve((req.result as OfflineQueueItem) || null);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed.'));
    });
  }

  async getAllQueueItems(projectId?: string): Promise<OfflineQueueItem[]> {
    if (!this.hasIndexedDb()) {
      const all = Array.from(this.memoryQueue.values());
      return (projectId ? all.filter(i => i.projectId === projectId) : all)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readonly');
      const store = tx.objectStore(STORE_QUEUE);
      const req = projectId ? store.index('projectId').getAll(projectId) : store.getAll();
      req.onsuccess = () => {
        const items = (req.result as OfflineQueueItem[]) || [];
        items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('IndexedDB query failed.'));
    });
  }

  async deleteQueueItem(clientMutationId: string): Promise<void> {
    if (!this.hasIndexedDb()) {
      this.memoryQueue.delete(clientMutationId);
      return;
    }
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).delete(clientMutationId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed.'));
    });
  }

  async putCachedForms(forms: CollectionForm[]): Promise<void> {
    const now = new Date().toISOString();
    const records: CachedFormRecord[] = forms.map(f => ({ ...f, cachedAt: now }));

    if (!this.hasIndexedDb()) {
      for (const rec of records) {
        this.memoryForms.set(rec.id, rec);
      }
      return;
    }
    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FORMS, 'readwrite');
      const store = tx.objectStore(STORE_FORMS);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB cache write failed.'));
    });
  }

  async getCachedForms(projectId?: string): Promise<CachedFormRecord[]> {
    if (!this.hasIndexedDb()) {
      const all = Array.from(this.memoryForms.values());
      return projectId ? all.filter(f => f.projectId === projectId) : all;
    }
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FORMS, 'readonly');
      const store = tx.objectStore(STORE_FORMS);
      const req = projectId ? store.index('projectId').getAll(projectId) : store.getAll();
      req.onsuccess = () => resolve((req.result as CachedFormRecord[]) || []);
      req.onerror = () => reject(req.error || new Error('IndexedDB forms query failed.'));
    });
  }

  clearMemoryStoresForTests(): void {
    this.memoryQueue.clear();
    this.memoryForms.clear();
  }
}

export class OfflineSyncService {
  private storage = new OfflineIndexedDbAdapter();
  private syncInFlight = false;

  async cacheProjectForms(projectId: string): Promise<{ success: boolean; forms: CachedFormRecord[]; error?: string }> {
    const res = await mealApiClient.getCollectionForms(projectId);
    if (!res.success) {
      const existing = await this.storage.getCachedForms(projectId);
      return { success: false, forms: existing, error: res.error || 'Could not fetch forms from Supabase.' };
    }
    const published = (res.data || []).filter(f => f.status !== 'archived');
    await this.storage.putCachedForms(published);
    const cached = await this.storage.getCachedForms(projectId);
    return { success: true, forms: cached };
  }

  async getCachedForms(projectId?: string): Promise<CachedFormRecord[]> {
    return this.storage.getCachedForms(projectId);
  }

  async getQueue(projectId?: string): Promise<OfflineQueueItem[]> {
    return this.storage.getAllQueueItems(projectId);
  }

  async saveDraftOrQueue(params: {
    clientMutationId?: string;
    submissionId?: string;
    projectId: string;
    organisationId?: string;
    form: CollectionForm;
    data: Record<string, any>;
    gpsLocation?: { latitude: number; longitude: number; accuracy?: number };
    mode: 'draft' | 'queue';
    enumeratorId?: string;
    enumeratorName?: string;
  }): Promise<OfflineQueueItem> {
    const now = new Date().toISOString();
    const existing = params.clientMutationId
      ? await this.storage.getQueueItem(params.clientMutationId)
      : null;

    const currentUser = accessControl.getCurrentUser();
    const rawEnumId = params.enumeratorId || currentUser.id || 'guest';
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawEnumId);
    const validEnumId = isUuid ? rawEnumId : '00000000-0000-0000-0000-000000000001';

    const clientMutationId = existing?.clientMutationId || params.clientMutationId || generateStableId('mut');
    const submissionId = existing?.submissionId || params.submissionId || generateStableId('sub');

    const submission: FormSubmission = {
      id: submissionId,
      formId: params.form.id,
      projectId: params.projectId,
      enumeratorId: validEnumId,
      enumeratorName: params.enumeratorName || currentUser.name || 'Field Enumerator',
      submissionDate: existing?.submission.submissionDate || now,
      data: { ...params.data },
      status: params.mode === 'draft' ? 'draft' : 'submitted',
      gpsLocation: params.gpsLocation || existing?.submission.gpsLocation
    };

    const item: OfflineQueueItem = {
      clientMutationId,
      submissionId,
      projectId: params.projectId,
      organisationId: params.organisationId,
      formId: params.form.id,
      formTitle: params.form.title,
      submission,
      status: params.mode === 'draft' ? 'draft' : 'queued',
      attempts: existing?.status === 'failed' ? 0 : (existing?.attempts || 0),
      maxAttempts: existing?.maxAttempts || DEFAULT_MAX_ATTEMPTS,
      nextRetryAt: null,
      lastError: undefined,
      conflictData: undefined,
      createdAt: existing?.createdAt || now,
      updatedAt: now
    };

    await this.storage.putQueueItem(item);
    return item;
  }

  async deleteItem(clientMutationId: string): Promise<void> {
    await this.storage.deleteQueueItem(clientMutationId);
  }

  async clearSyncedItems(projectId?: string): Promise<number> {
    const items = await this.storage.getAllQueueItems(projectId);
    const synced = items.filter(i => i.status === 'synced');
    for (const item of synced) {
      await this.storage.deleteQueueItem(item.clientMutationId);
    }
    return synced.length;
  }

  async syncSingleItem(
    clientMutationId: string,
    options?: { forceOverwrite?: boolean; ignoreBackoff?: boolean }
  ): Promise<OfflineQueueItem | null> {
    const item = await this.storage.getQueueItem(clientMutationId);
    if (!item) return null;
    if (item.status === 'draft' || item.status === 'synced') return item;
    if (item.status === 'conflict' && !options?.forceOverwrite) return item;

    if (!options?.ignoreBackoff && item.nextRetryAt && Date.now() < item.nextRetryAt) {
      return item;
    }

    const cachedForms = await this.storage.getCachedForms(item.projectId);
    const matchingForm = cachedForms.find(f => f.id === item.formId) || null;
    const validationErr = validateSubmissionAgainstForm(item.submission, matchingForm);
    if (validationErr) {
      const failedItem: OfflineQueueItem = {
        ...item,
        status: 'failed',
        lastAttemptAt: new Date().toISOString(),
        lastError: validationErr,
        nextRetryAt: null,
        updatedAt: new Date().toISOString()
      };
      await this.storage.putQueueItem(failedItem);
      return failedItem;
    }

    const syncingItem: OfflineQueueItem = {
      ...item,
      status: 'syncing',
      lastAttemptAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    await this.storage.putQueueItem(syncingItem);

    // Step 1: Idempotency & Conflict Check against Supabase
    if (!options?.forceOverwrite) {
      const existingCheck = await mealApiClient.getFormSubmissionById(item.submissionId);
      if (!existingCheck.success) {
        return this.handleSyncFailure(syncingItem, existingCheck.error || 'Failed to verify existing server record.');
      }

      if (existingCheck.data) {
        const serverRecord = existingCheck.data;
        const localDataSerialized = stableSerialize(item.submission.data || {});
        const serverDataSerialized = stableSerialize(serverRecord.data || {});

        // Case A: Exact same payload already landed on Supabase (e.g., response dropped on prior attempt)
        if (
          serverRecord.formId === item.formId &&
          localDataSerialized === serverDataSerialized &&
          serverRecord.status !== 'returned'
        ) {
          const syncedItem: OfflineQueueItem = {
            ...syncingItem,
            status: 'synced',
            syncedAt: new Date().toISOString(),
            lastError: undefined,
            nextRetryAt: null,
            conflictData: undefined,
            updatedAt: new Date().toISOString()
          };
          await this.storage.putQueueItem(syncedItem);
          return syncedItem;
        }

        // Case B: Conflicting edits or record already under review / approved on server
        const reason =
          serverRecord.status === 'approved' || serverRecord.status === 'under_review'
            ? `Server record is already marked "${serverRecord.status}"${serverRecord.reviewerName ? ` by ${serverRecord.reviewerName}` : ''}.`
            : 'A submission with this ID already exists on Supabase with different response values.';

        const conflictItem: OfflineQueueItem = {
          ...syncingItem,
          status: 'conflict',
          conflictData: {
            serverRecord,
            reason,
            detectedAt: new Date().toISOString()
          },
          lastError: reason,
          nextRetryAt: null,
          updatedAt: new Date().toISOString()
        };
        await this.storage.putQueueItem(conflictItem);
        return conflictItem;
      }
    }

    // Step 2: Persist to Supabase
    const payload: FormSubmission = {
      ...item.submission,
      status: item.submission.status === 'draft' ? 'submitted' : item.submission.status
    };
    const saveRes = await mealApiClient.saveFormSubmission(payload);
    if (!saveRes.success) {
      return this.handleSyncFailure(syncingItem, saveRes.error || 'Supabase rejected submission.');
    }

    // Step 3: Record audit trail asynchronously
    const currentUser = accessControl.getCurrentUser();
    mealApiClient
      .logAudit({
        organisationId: item.organisationId || currentUser.organisationId || '',
        projectId: item.projectId,
        actorName: currentUser.name || item.submission.enumeratorName,
        actorRole: currentUser.role,
        action: 'Offline Survey Synced',
        entityType: 'FormSubmission',
        entityId: item.submissionId,
        details: `Synced offline submission for "${item.formTitle}" (mutation ${item.clientMutationId})`
      })
      .catch(() => {});

    const syncedItem: OfflineQueueItem = {
      ...syncingItem,
      submission: payload,
      status: 'synced',
      syncedAt: new Date().toISOString(),
      lastError: undefined,
      nextRetryAt: null,
      conflictData: undefined,
      updatedAt: new Date().toISOString()
    };
    await this.storage.putQueueItem(syncedItem);
    return syncedItem;
  }

  private async handleSyncFailure(item: OfflineQueueItem, errorMsg: string): Promise<OfflineQueueItem> {
    const nextAttempts = item.attempts + 1;
    const permanent = isNonRetryableError(errorMsg) || nextAttempts >= item.maxAttempts;
    const nextRetryAt = permanent ? null : Date.now() + computeBackoffMs(nextAttempts);

    const updated: OfflineQueueItem = {
      ...item,
      status: permanent ? 'failed' : 'queued',
      attempts: nextAttempts,
      nextRetryAt,
      lastError: errorMsg,
      updatedAt: new Date().toISOString()
    };
    await this.storage.putQueueItem(updated);
    return updated;
  }

  async syncQueue(
    projectId?: string,
    options?: { ignoreBackoff?: boolean }
  ): Promise<SyncBatchSummary> {
    if (this.syncInFlight) {
      return { processed: 0, synced: 0, conflicts: 0, failed: 0, requeued: 0 };
    }
    this.syncInFlight = true;

    const summary: SyncBatchSummary = { processed: 0, synced: 0, conflicts: 0, failed: 0, requeued: 0 };
    try {
      const items = await this.storage.getAllQueueItems(projectId);
      const pending = items.filter(i => i.status === 'queued');

      for (const item of pending) {
        if (!options?.ignoreBackoff && item.nextRetryAt && Date.now() < item.nextRetryAt) {
          continue;
        }
        summary.processed++;
        const result = await this.syncSingleItem(item.clientMutationId, {
          ignoreBackoff: options?.ignoreBackoff
        });
        if (!result) continue;
        if (result.status === 'synced') summary.synced++;
        else if (result.status === 'conflict') summary.conflicts++;
        else if (result.status === 'failed') summary.failed++;
        else if (result.status === 'queued') summary.requeued++;
      }
      return summary;
    } finally {
      this.syncInFlight = false;
    }
  }

  async resolveConflict(
    clientMutationId: string,
    strategy: 'keep_server' | 'overwrite_local' | 'save_as_new'
  ): Promise<OfflineQueueItem | null> {
    const item = await this.storage.getQueueItem(clientMutationId);
    if (!item) return null;

    if (strategy === 'keep_server') {
      const serverCopy = item.conflictData?.serverRecord || item.submission;
      const resolved: OfflineQueueItem = {
        ...item,
        submission: serverCopy,
        status: 'synced',
        syncedAt: new Date().toISOString(),
        lastError: undefined,
        conflictData: undefined,
        updatedAt: new Date().toISOString()
      };
      await this.storage.putQueueItem(resolved);
      return resolved;
    }

    if (strategy === 'overwrite_local') {
      return this.syncSingleItem(clientMutationId, { forceOverwrite: true, ignoreBackoff: true });
    }

    // save_as_new: mint a fresh submission ID so both server & local records are preserved
    const newSubmissionId = generateStableId('sub');
    const updatedItem: OfflineQueueItem = {
      ...item,
      submissionId: newSubmissionId,
      submission: {
        ...item.submission,
        id: newSubmissionId,
        submissionDate: new Date().toISOString()
      },
      status: 'queued',
      attempts: 0,
      nextRetryAt: null,
      lastError: undefined,
      conflictData: undefined,
      updatedAt: new Date().toISOString()
    };
    await this.storage.putQueueItem(updatedItem);
    return this.syncSingleItem(clientMutationId, { ignoreBackoff: true });
  }

  resetForTests(): void {
    this.storage.clearMemoryStoresForTests();
    this.syncInFlight = false;
  }
}

export const offlineSyncService = new OfflineSyncService();
