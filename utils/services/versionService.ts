import { DocumentVersion, DocumentVersionEntityType } from '../types';
import { mealApiClient, ApiResponse } from './apiClient';
import { accessControl } from './authService';

export interface SnapshotDiffEntry {
  field: string;
  before: string;
  after: string;
  changed: boolean;
}

function formatDiffValue(value: any): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function computeSnapshotDiff(
  olderSnapshot: Record<string, any> | null | undefined,
  newerSnapshot: Record<string, any> | null | undefined
): SnapshotDiffEntry[] {
  const oldObj = olderSnapshot || {};
  const newObj = newerSnapshot || {};
  const ignoreKeys = new Set(['lastUpdated', 'updatedAt', 'createdAt', 'id']);
  const keys = Array.from(new Set([...Object.keys(oldObj), ...Object.keys(newObj)])).filter(
    k => !ignoreKeys.has(k)
  );

  return keys.map(field => {
    const before = formatDiffValue(oldObj[field]);
    const after = formatDiffValue(newObj[field]);
    return {
      field,
      before,
      after,
      changed: before !== after
    };
  });
}

export async function recordDocumentVersion(params: {
  organisationId?: string;
  projectId?: string;
  entityType: DocumentVersionEntityType;
  entityId: string;
  changeSummary: string;
  snapshotData: Record<string, any>;
  restoredFromVersionId?: string;
}): Promise<ApiResponse<DocumentVersion>> {
  const user = accessControl.getCurrentUser();
  const orgId = params.organisationId || user.organisationId;
  if (!orgId) {
    return { success: false, error: 'Organisation context missing for document versioning.' };
  }
  return mealApiClient.createDocumentVersion({
    organisationId: orgId,
    projectId: params.projectId,
    entityType: params.entityType,
    entityId: params.entityId,
    authorId: user.id,
    authorName: user.name || user.email || 'MEAL Officer',
    changeSummary: params.changeSummary,
    snapshotData: params.snapshotData,
    restoredFromVersionId: params.restoredFromVersionId
  });
}

export async function restoreDocumentVersionSafely(
  version: DocumentVersion,
  applySnapshotToLive: (snapshot: Record<string, any>) => Promise<boolean>
): Promise<ApiResponse<DocumentVersion>> {
  const user = accessControl.getCurrentUser();
  const applied = await applySnapshotToLive(version.snapshotData);
  if (!applied) {
    return { success: false, error: 'Failed to apply version snapshot to the live record.' };
  }

  return mealApiClient.createDocumentVersion({
    organisationId: version.organisationId || user.organisationId,
    projectId: version.projectId,
    entityType: version.entityType,
    entityId: version.entityId,
    authorId: user.id,
    authorName: user.name || user.email || 'MEAL Officer',
    changeSummary: `Restored from v${version.versionNumber} (${version.changeSummary})`,
    snapshotData: version.snapshotData,
    restoredFromVersionId: version.id
  });
}
