import Dexie, { Table } from 'dexie';
import { supabase } from './supabaseClient';
import { fieldOfflineSync } from './fieldOfflineDb';

export type LocalEntityTable =
  | 'projects'
  | 'logframe_items'
  | 'indicators'
  | 'reporting_periods'
  | 'indicator_entries'
  | 'data_points'
  | 'frameworks'
  | 'datasets'
  | 'dataset_rows'
  | 'dataset_anomalies'
  | 'questionnaires'
  | 'form_submissions'
  | 'submission_flags'
  | 'success_stories'
  | 'lessons_learned'
  | 'ai_reports';

export const SYNC_ENTITY_ORDER: LocalEntityTable[] = [
  'projects',
  'logframe_items',
  'indicators',
  'reporting_periods',
  'indicator_entries',
  'data_points',
  'frameworks',
  'datasets',
  'dataset_rows',
  'dataset_anomalies',
  'questionnaires',
  'form_submissions',
  'submission_flags',
  'success_stories',
  'lessons_learned',
  'ai_reports'
];

export interface LocalEntityRow {
  id: string;
  organisationId?: string;
  projectId?: string;
  updatedAt: string;
  synced: boolean;
  data: Record<string, any>;
}

export interface LocalMediaBlobRow {
  id: string;
  ownerRecordId: string;
  projectId: string;
  kind: 'image' | 'audio';
  filename: string;
  mimeType: string;
  blob: Blob;
  uploadedStoragePath?: string;
  createdAt: string;
}

export interface SyncOutboxItem {
  id: string; // `${entityType}:${entityId}` for automatic write coalescing
  entityType: LocalEntityTable;
  entityId: string;
  tableName?: string;
  onConflict?: string;
  projectId?: string;
  organisationId?: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, any>;
  status: 'pending' | 'syncing' | 'error';
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SyncMetaRow {
  key: string;
  value: string;
}

export type SaveSyncState =
  | 'idle'
  | 'saving'
  | 'saved_local'
  | 'syncing'
  | 'synced_cloud'
  | 'offline_queued'
  | 'error';

export interface SaveSyncStatusSnapshot {
  state: SaveSyncState;
  pendingCount: number;
  lastSavedLocalAt: string | null;
  lastSyncedCloudAt: string | null;
  lastError: string | null;
  isOnline: boolean;
}

class MealosUnifiedDatabase extends Dexie {
  projects!: Table<LocalEntityRow, string>;
  logframe_items!: Table<LocalEntityRow, string>;
  indicators!: Table<LocalEntityRow, string>;
  reporting_periods!: Table<LocalEntityRow, string>;
  indicator_entries!: Table<LocalEntityRow, string>;
  data_points!: Table<LocalEntityRow, string>;
  frameworks!: Table<LocalEntityRow, string>;
  datasets!: Table<LocalEntityRow, string>;
  dataset_rows!: Table<LocalEntityRow, string>;
  dataset_anomalies!: Table<LocalEntityRow, string>;
  questionnaires!: Table<LocalEntityRow, string>;
  form_submissions!: Table<LocalEntityRow, string>;
  submission_flags!: Table<LocalEntityRow, string>;
  success_stories!: Table<LocalEntityRow, string>;
  lessons_learned!: Table<LocalEntityRow, string>;
  ai_reports!: Table<LocalEntityRow, string>;
  media_blobs!: Table<LocalMediaBlobRow, string>;
  sync_outbox!: Table<SyncOutboxItem, string>;
  sync_meta!: Table<SyncMetaRow, string>;

  constructor() {
    super('mealos_unified_local_db');
    this.version(1).stores({
      projects: 'id, organisationId, updatedAt, synced',
      logframe_items: 'id, projectId, updatedAt, synced',
      indicators: 'id, projectId, updatedAt, synced',
      reporting_periods: 'id, projectId, updatedAt, synced',
      indicator_entries: 'id, projectId, updatedAt, synced',
      data_points: 'id, projectId, updatedAt, synced',
      frameworks: 'id, projectId, updatedAt, synced',
      datasets: 'id, projectId, updatedAt, synced',
      dataset_rows: 'id, projectId, updatedAt, synced',
      dataset_anomalies: 'id, projectId, updatedAt, synced',
      questionnaires: 'id, projectId, updatedAt, synced',
      form_submissions: 'id, projectId, updatedAt, synced',
      submission_flags: 'id, projectId, updatedAt, synced',
      success_stories: 'id, projectId, updatedAt, synced',
      lessons_learned: 'id, projectId, updatedAt, synced',
      ai_reports: 'id, projectId, updatedAt, synced',
      media_blobs: 'id, ownerRecordId, projectId, kind, createdAt',
      sync_outbox: 'id, entityType, entityId, projectId, status, updatedAt',
      sync_meta: 'key'
    });
  }
}

export const hasIndexedDbSupport = (): boolean => typeof indexedDB !== 'undefined';

export const localDb = new MealosUnifiedDatabase();

export function generateClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122 v4 format
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Lightweight memory mirror for headless unit-test environments without IndexedDB
const memoryStore = new Map<string, Map<string, LocalEntityRow>>();
const memoryOutbox = new Map<string, SyncOutboxItem>();
const memoryMeta = new Map<string, string>();

const getMemoryTable = (name: LocalEntityTable): Map<string, LocalEntityRow> => {
  let t = memoryStore.get(name);
  if (!t) {
    t = new Map();
    memoryStore.set(name, t);
  }
  return t;
};

type StatusListener = (snapshot: SaveSyncStatusSnapshot) => void;
const statusListeners = new Set<StatusListener>();

let statusSnapshot: SaveSyncStatusSnapshot = {
  state: 'idle',
  pendingCount: 0,
  lastSavedLocalAt: null,
  lastSyncedCloudAt: null,
  lastError: null,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true
};

let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let flushInFlight = false;
let onlineListenerAttached = false;

function emitStatus(partial?: Partial<SaveSyncStatusSnapshot>): void {
  if (partial) {
    statusSnapshot = { ...statusSnapshot, ...partial };
  }
  const snap = { ...statusSnapshot };
  statusListeners.forEach(fn => {
    try {
      fn(snap);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeSaveSyncStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  listener({ ...statusSnapshot });
  return () => {
    statusListeners.delete(listener);
  };
}

export function getSaveSyncStatus(): SaveSyncStatusSnapshot {
  return { ...statusSnapshot };
}

export function reportExternalSaveState(state: SaveSyncState, error?: string | null): void {
  const now = new Date().toISOString();
  const patch: Partial<SaveSyncStatusSnapshot> = {
    state,
    lastError: error !== undefined ? error : statusSnapshot.lastError
  };
  if (state === 'saved_local' || state === 'offline_queued') {
    patch.lastSavedLocalAt = now;
  }
  if (state === 'synced_cloud') {
    patch.lastSyncedCloudAt = now;
    patch.lastError = null;
  }
  emitStatus(patch);
}

// Map entityType -> Supabase table name
const SUPABASE_TABLE_MAP: Partial<Record<LocalEntityTable, string>> = {
  projects: 'projects',
  logframe_items: 'logframe_items',
  indicators: 'indicators',
  reporting_periods: 'reporting_periods',
  indicator_entries: 'indicator_entries',
  data_points: 'data_points',
  datasets: 'datasets',
  dataset_rows: 'dataset_rows',
  dataset_anomalies: 'dataset_anomalies',
  questionnaires: 'questionnaires',
  form_submissions: 'form_submissions',
  submission_flags: 'submission_flags',
  success_stories: 'success_stories',
  lessons_learned: 'lessons_learned',
  ai_reports: 'meal_reports'
};

function getTable(entityType: LocalEntityTable): Table<LocalEntityRow, string> {
  return (localDb as any)[entityType] as Table<LocalEntityRow, string>;
}

async function getMeta(key: string): Promise<string | null> {
  if (!hasIndexedDbSupport()) {
    return memoryMeta.get(key) ?? null;
  }
  const row = await localDb.sync_meta.get(key);
  return row?.value ?? null;
}

async function setMeta(key: string, value: string): Promise<void> {
  if (!hasIndexedDbSupport()) {
    memoryMeta.set(key, value);
    return;
  }
  await localDb.sync_meta.put({ key, value });
}

export const localFirstStore = {
  ensureAutoSyncListeners(): void {
    if (onlineListenerAttached || typeof window === 'undefined') return;
    onlineListenerAttached = true;

    window.addEventListener('online', () => {
      emitStatus({ isOnline: true });
      void localFirstStore.flushOutbox();
    });
    window.addEventListener('offline', () => {
      emitStatus({
        isOnline: false,
        state: statusSnapshot.pendingCount > 0 ? 'offline_queued' : 'idle'
      });
    });
  },

  async getOutboxItems(): Promise<SyncOutboxItem[]> {
    if (!hasIndexedDbSupport()) {
      return Array.from(memoryOutbox.values());
    }
    return localDb.sync_outbox.toArray();
  },

  async getOutboxCount(): Promise<number> {
    if (!hasIndexedDbSupport()) {
      return memoryOutbox.size;
    }
    return localDb.sync_outbox.count();
  },

  /**
   * Immediately writes a record to IndexedDB (MS-Word style auto-save)
   * and coalesces its mutation inside `sync_outbox`, then triggers a ~1s debounced cloud sync if online.
   */
  async putRecord(params: {
    entityType: LocalEntityTable;
    id?: string;
    tableName?: string;
    onConflict?: string;
    projectId?: string;
    organisationId?: string;
    data: Record<string, any>;
    queueOutbox?: boolean;
    synced?: boolean;
  }): Promise<LocalEntityRow> {
    const id = params.id || (params.data.id as string) || generateClientUuid();
    const now = new Date().toISOString();
    const queueOutbox = params.queueOutbox !== false;
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    emitStatus({ state: 'saving', isOnline });

    const row: LocalEntityRow = {
      id,
      projectId: params.projectId ?? params.data.project_id ?? params.data.projectId,
      organisationId: params.organisationId ?? params.data.organisation_id ?? params.data.organisationId,
      updatedAt: now,
      synced: queueOutbox ? false : Boolean(params.synced ?? true),
      data: { ...params.data, id }
    };

    if (!hasIndexedDbSupport()) {
      getMemoryTable(params.entityType).set(id, row);
      if (queueOutbox) {
        const outboxKey = `${params.entityType}:${id}`;
        const prev = memoryOutbox.get(outboxKey);
        memoryOutbox.set(outboxKey, {
          id: outboxKey,
          entityType: params.entityType,
          entityId: id,
          tableName: params.tableName,
          onConflict: params.onConflict,
          projectId: row.projectId,
          organisationId: row.organisationId,
          operation: 'upsert',
          payload: row.data,
          status: 'pending',
          attempts: 0,
          createdAt: prev?.createdAt || now,
          updatedAt: now
        });
      }
    } else {
      await getTable(params.entityType).put(row);
      if (queueOutbox) {
        const outboxKey = `${params.entityType}:${id}`;
        const prev = await localDb.sync_outbox.get(outboxKey);
        await localDb.sync_outbox.put({
          id: outboxKey,
          entityType: params.entityType,
          entityId: id,
          tableName: params.tableName,
          onConflict: params.onConflict,
          projectId: row.projectId,
          organisationId: row.organisationId,
          operation: 'upsert',
          payload: row.data,
          status: 'pending',
          attempts: 0,
          createdAt: prev?.createdAt || now,
          updatedAt: now
        });
      }
    }

    const pendingCount = await this.getOutboxCount();
    emitStatus({
      pendingCount,
      lastSavedLocalAt: now,
      state: isOnline ? (queueOutbox ? 'saved_local' : 'synced_cloud') : 'offline_queued'
    });

    if (queueOutbox && isOnline) {
      this.scheduleAutoSync();
    }

    return row;
  },

  async bulkCacheRemote(params: {
    entityType: LocalEntityTable;
    rows: Array<Record<string, any>>;
    organisationId?: string;
    projectId?: string;
  }): Promise<number> {
    if (!params.rows || params.rows.length === 0) return 0;

    // Protect unsynced local mutations from being overwritten by remote pulls
    const pendingItems = await this.getOutboxItems();
    const dirtyIds = new Set(
      pendingItems
        .filter(item => item.entityType === params.entityType)
        .map(item => item.entityId)
    );

    const safeRows: LocalEntityRow[] = [];
    for (const raw of params.rows) {
      const id = String(raw.id || '').trim();
      if (!id || dirtyIds.has(id)) continue;
      safeRows.push({
        id,
        organisationId: params.organisationId ?? raw.organisation_id ?? raw.organisationId,
        projectId: params.projectId ?? raw.project_id ?? raw.projectId,
        updatedAt: String(raw.updated_at || raw.updatedAt || raw.created_at || new Date().toISOString()),
        synced: true,
        data: { ...raw }
      });
    }

    if (safeRows.length === 0) return 0;

    if (!hasIndexedDbSupport()) {
      const table = getMemoryTable(params.entityType);
      safeRows.forEach(r => table.set(r.id, r));
      return safeRows.length;
    }

    await getTable(params.entityType).bulkPut(safeRows);
    return safeRows.length;
  },

  async getAll(entityType: LocalEntityTable, filter?: { projectId?: string; organisationId?: string }): Promise<LocalEntityRow[]> {
    let rows: LocalEntityRow[];
    if (!hasIndexedDbSupport()) {
      rows = Array.from(getMemoryTable(entityType).values());
    } else if (filter?.projectId && entityType !== 'projects') {
      rows = await getTable(entityType).where('projectId').equals(filter.projectId).toArray();
    } else if (filter?.organisationId && entityType === 'projects') {
      rows = await getTable(entityType).where('organisationId').equals(filter.organisationId).toArray();
    } else {
      rows = await getTable(entityType).toArray();
    }

    if (filter?.projectId) {
      rows = rows.filter(r => r.projectId === filter.projectId);
    }
    if (filter?.organisationId) {
      rows = rows.filter(r => !r.organisationId || r.organisationId === filter.organisationId);
    }
    return rows;
  },

  async deleteRecord(params: {
    entityType: LocalEntityTable;
    id: string;
    tableName?: string;
    projectId?: string;
    organisationId?: string;
    queueOutbox?: boolean;
  }): Promise<void> {
    const queueOutbox = params.queueOutbox !== false;
    const now = new Date().toISOString();
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    if (!hasIndexedDbSupport()) {
      getMemoryTable(params.entityType).delete(params.id);
      if (queueOutbox) {
        const key = `${params.entityType}:${params.id}`;
        memoryOutbox.set(key, {
          id: key,
          entityType: params.entityType,
          entityId: params.id,
          tableName: params.tableName,
          projectId: params.projectId,
          organisationId: params.organisationId,
          operation: 'delete',
          payload: { id: params.id },
          status: 'pending',
          attempts: 0,
          createdAt: now,
          updatedAt: now
        });
      }
    } else {
      await getTable(params.entityType).delete(params.id);
      if (queueOutbox) {
        const key = `${params.entityType}:${params.id}`;
        await localDb.sync_outbox.put({
          id: key,
          entityType: params.entityType,
          entityId: params.id,
          tableName: params.tableName,
          projectId: params.projectId,
          organisationId: params.organisationId,
          operation: 'delete',
          payload: { id: params.id },
          status: 'pending',
          attempts: 0,
          createdAt: now,
          updatedAt: now
        });
      }
    }

    const pendingCount = await this.getOutboxCount();
    emitStatus({
      pendingCount,
      lastSavedLocalAt: now,
      state: isOnline ? 'saved_local' : 'offline_queued'
    });

    if (queueOutbox && isOnline) {
      this.scheduleAutoSync();
    }
  },

  scheduleAutoSync(delayMs = 1000): void {
    if (autoSyncTimer) {
      clearTimeout(autoSyncTimer);
    }
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      void this.flushOutbox();
    }, delayMs);
  },

  /**
   * Flushes `sync_outbox` in strict parent-to-child foreign-key order,
   * then flushes any queued field media/submissions via fieldOfflineSync.
   */
  async flushOutbox(options?: {
    projectId?: string;
    supabaseClient?: any;
  }): Promise<{ synced: number; failed: number; errors: string[] }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const pendingCount = await this.getOutboxCount();
      emitStatus({ isOnline: false, pendingCount, state: pendingCount > 0 ? 'offline_queued' : 'idle' });
      return { synced: 0, failed: 0, errors: ['Device is offline. Changes are saved locally.'] };
    }
    if (flushInFlight) {
      return { synced: 0, failed: 0, errors: [] };
    }

    flushInFlight = true;
    emitStatus({ state: 'syncing', isOnline: true, lastError: null });

    let synced = 0;
    let failed = 0;
    const errors: string[] = [];

    try {
      const sb = options?.supabaseClient ?? supabase;
      const items = await this.getOutboxItems();

      // Strict parent-to-child ordering for upserts; reverse order for deletes
      const orderIndex = (t: LocalEntityTable) => SYNC_ENTITY_ORDER.indexOf(t);
      const upserts = items
        .filter(i => i.operation === 'upsert')
        .sort((a, b) => orderIndex(a.entityType) - orderIndex(b.entityType) || a.createdAt.localeCompare(b.createdAt));
      const deletes = items
        .filter(i => i.operation === 'delete')
        .sort((a, b) => orderIndex(b.entityType) - orderIndex(a.entityType) || a.createdAt.localeCompare(b.createdAt));

      const orderedQueue = [...upserts, ...deletes];

      for (const item of orderedQueue) {
        if (!sb) break;
        const tableName = item.tableName || SUPABASE_TABLE_MAP[item.entityType];
        if (!tableName) {
          // Virtual/local-only cache item
          await this.removeOutboxItem(item.id);
          continue;
        }

        try {
          if (item.operation === 'upsert') {
            const upsertRes = item.onConflict
              ? await sb.from(tableName).upsert(item.payload, { onConflict: item.onConflict })
              : await sb.from(tableName).upsert(item.payload);
            if (upsertRes.error) throw new Error(upsertRes.error.message);
            await this.markEntitySynced(item.entityType, item.entityId);
          } else {
            const { error } = await sb.from(tableName).delete().eq('id', item.entityId);
            if (error) throw new Error(error.message);
          }
          await this.removeOutboxItem(item.id);
          synced += 1;
        } catch (err: any) {
          failed += 1;
          const msg = err?.message || `Failed to sync ${item.entityType}:${item.entityId}`;
          errors.push(msg);
          await this.markOutboxError(item, msg);
        }
      }

      // Upload any pending blobs stored inside unified `media_blobs` table
      if (hasIndexedDbSupport() && sb?.storage) {
        try {
          const allBlobs = await localDb.media_blobs.toArray();
          const pendingBlobs = allBlobs.filter(b => !b.uploadedStoragePath);
          for (const media of pendingBlobs) {
            try {
              const safeName = media.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
              const orgPrefix =
                (await getMeta('active_org_id')) ||
                (await localDb.projects.get(media.projectId))?.organisationId ||
                'workspace';
              const storagePath = `${orgPrefix}/${media.projectId}/${media.ownerRecordId}/${safeName}`;
              const { error: uploadErr } = await sb.storage
                .from('field-media')
                .upload(storagePath, media.blob, {
                  contentType: media.mimeType || 'application/octet-stream',
                  upsert: true
                });
              if (uploadErr) {
                failed += 1;
                errors.push(`media:${media.filename}: ${uploadErr.message}`);
              } else {
                await localDb.media_blobs.update(media.id, { uploadedStoragePath: storagePath });
                synced += 1;
              }
            } catch (mediaErr: any) {
              failed += 1;
              errors.push(`media:${media.filename}: ${mediaErr?.message || 'Upload failed'}`);
            }
          }
        } catch {
          // Ignore storage scan errors if offline mid-sync
        }
      }

      // Also flush Field Studio offline submissions + Success Stories + media_blobs to Storage
      if (hasIndexedDbSupport()) {
        const fieldRes = await fieldOfflineSync.syncAllPending({ projectId: options?.projectId });
        synced += fieldRes.syncedSubmissions + fieldRes.syncedStories;
        failed += fieldRes.failedCount;
        errors.push(...fieldRes.errors);
      }

      const now = new Date().toISOString();
      if (failed === 0) {
        await setMeta('last_synced_at', now);
      }

      const remainingOutbox = await this.getOutboxCount();
      const fieldPending = hasIndexedDbSupport()
        ? (await fieldOfflineSync.getPendingCounts()).total
        : 0;
      const totalPending = remainingOutbox + fieldPending;

      emitStatus({
        pendingCount: totalPending,
        lastSyncedCloudAt: failed === 0 ? now : statusSnapshot.lastSyncedCloudAt,
        lastError: errors[0] || null,
        state: failed > 0 ? 'error' : totalPending > 0 ? 'offline_queued' : 'synced_cloud'
      });

      return { synced, failed, errors };
    } finally {
      flushInFlight = false;
    }
  },

  async pullRemoteDelta(params: { organisationId: string; projectId?: string }): Promise<{ pulled: number; errors: string[] }> {
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return { pulled: 0, errors: [] };
    }
    const lastSyncedAt = await getMeta(`last_synced_at:${params.organisationId}`);
    let pulled = 0;
    const errors: string[] = [];

    const pullTable = async (entityType: LocalEntityTable, queryBuilder: any) => {
      try {
        const { data, error } = await queryBuilder;
        if (error) {
          errors.push(`${entityType}: ${error.message}`);
          return;
        }
        if (Array.isArray(data) && data.length > 0) {
          pulled += await this.bulkCacheRemote({
            entityType,
            rows: data,
            organisationId: params.organisationId,
            projectId: params.projectId
          });
        }
      } catch (e: any) {
        errors.push(`${entityType}: ${e?.message || 'Pull failed'}`);
      }
    };

    let projQuery = supabase.from('projects').select('*').eq('organisation_id', params.organisationId);
    if (lastSyncedAt) projQuery = projQuery.gt('updated_at', lastSyncedAt);
    await pullTable('projects', projQuery);

    if (params.projectId) {
      const projectTables: Array<[LocalEntityTable, string]> = [
        ['logframe_items', 'logframe_items'],
        ['indicators', 'indicators'],
        ['reporting_periods', 'reporting_periods'],
        ['datasets', 'datasets'],
        ['questionnaires', 'questionnaires'],
        ['success_stories', 'success_stories'],
        ['lessons_learned', 'lessons_learned'],
        ['ai_reports', 'meal_reports']
      ];

      for (const [entityType, tableName] of projectTables) {
        let q = supabase.from(tableName).select('*').eq('project_id', params.projectId);
        if (lastSyncedAt) q = q.gt('updated_at', lastSyncedAt);
        await pullTable(entityType, q);
      }
    }

    if (errors.length === 0) {
      await setMeta(`last_synced_at:${params.organisationId}`, new Date().toISOString());
    }
    return { pulled, errors };
  },

  async removeOutboxItem(key: string): Promise<void> {
    if (!hasIndexedDbSupport()) {
      memoryOutbox.delete(key);
      return;
    }
    await localDb.sync_outbox.delete(key);
  },

  async markEntitySynced(entityType: LocalEntityTable, entityId: string): Promise<void> {
    if (!hasIndexedDbSupport()) {
      const t = getMemoryTable(entityType);
      const row = t.get(entityId);
      if (row) t.set(entityId, { ...row, synced: true });
      return;
    }
    await getTable(entityType).update(entityId, { synced: true });
  },

  async markOutboxError(item: SyncOutboxItem, errorMsg: string): Promise<void> {
    const updated: SyncOutboxItem = {
      ...item,
      status: 'error',
      attempts: item.attempts + 1,
      lastError: errorMsg,
      updatedAt: new Date().toISOString()
    };
    if (!hasIndexedDbSupport()) {
      memoryOutbox.set(item.id, updated);
      return;
    }
    await localDb.sync_outbox.put(updated);
  },

  async exportAllTablesForDeviceSave(): Promise<Record<LocalEntityTable, Record<string, any>[]>> {
    const snapshot = {} as Record<LocalEntityTable, Record<string, any>[]>;
    for (const table of SYNC_ENTITY_ORDER) {
      const rows = await this.getAll(table);
      snapshot[table] = rows.map(r => r.data);
    }
    return snapshot;
  },

  async importDeviceSaveSnapshot(snapshot: Partial<Record<LocalEntityTable, Record<string, any>[]>>): Promise<number> {
    let imported = 0;
    for (const table of SYNC_ENTITY_ORDER) {
      const rows = snapshot[table];
      if (!Array.isArray(rows) || rows.length === 0) continue;
      for (const rec of rows) {
        if (!rec || typeof rec !== 'object') continue;
        await this.putRecord({
          entityType: table,
          id: typeof rec.id === 'string' && rec.id ? rec.id : generateClientUuid(),
          projectId: rec.project_id || rec.projectId,
          organisationId: rec.organisation_id || rec.organisationId,
          data: rec,
          queueOutbox: true
        });
        imported += 1;
      }
    }
    return imported;
  },

  async getLastSyncedAt(): Promise<string | null> {
    return getMeta('last_synced_at');
  },

  resetMemoryForTests(): void {
    memoryStore.clear();
    memoryOutbox.clear();
    memoryMeta.clear();
    statusSnapshot = {
      state: 'idle',
      pendingCount: 0,
      lastSavedLocalAt: null,
      lastSyncedCloudAt: null,
      lastError: null,
      isOnline: true
    };
  }
};
