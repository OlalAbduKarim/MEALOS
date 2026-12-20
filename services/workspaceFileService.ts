import JSZip from 'jszip';
import {
  DataPoint,
  Indicator,
  LessonLearned,
  LogFrameFramework,
  Organisation,
  Project,
  ResultsChainFramework,
  SuccessStory,
  TheoryOfChangeFramework
} from '../types';
import {
  hasIndexedDbSupport,
  localDb,
  localFirstStore,
  LocalMediaBlobRow,
  reportExternalSaveState
} from './localFirstDb';

export interface DeviceWorkspaceFile {
  format: 'mealos-workspace';
  version: 2 | 3;
  savedAt: string;
  organisation: Organisation | null;
  activeProjectId: string | null;
  projects: Project[];
  indicators: Indicator[];
  dataPoints: DataPoint[];
  successStories: SuccessStory[];
  lessonsLearned: LessonLearned[];
  frameworks: {
    theoryOfChange: TheoryOfChangeFramework | null;
    logFrame: LogFrameFramework | null;
    resultsChain: ResultsChainFramework | null;
  };
  localTables?: Record<string, any[]>;
}

interface ArchiveMediaEntry {
  id: string;
  ownerRecordId: string;
  projectId: string;
  kind: 'image' | 'audio';
  filename: string;
  mimeType: string;
  uploadedStoragePath?: string;
  createdAt: string;
  zipPath: string;
}

export interface ProjectArchiveManifest {
  format: 'mealos-project-archive';
  version: 3;
  savedAt: string;
  activeProjectId: string | null;
  projectName: string;
  organisationName: string | null;
  counts: {
    projects: number;
    indicators: number;
    dataPoints: number;
    successStories: number;
    lessonsLearned: number;
    mediaFiles: number;
  };
  mediaIndex: ArchiveMediaEntry[];
}

function buildSafeSlug(prefix: string): string {
  return (
    prefix
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 40) || 'project'
  );
}

function buildSafeFilename(prefix: string, ext: '.analytica.zip' | '.meal.json' = '.analytica.zip'): string {
  const datePart = new Date().toISOString().slice(0, 10);
  return `${buildSafeSlug(prefix)}_${datePart}${ext}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * MS-Word-style manual "Save Project to Device" helper.
 * Packages ALL local project tables, ToC, Logframe, Data Sheets, Questionnaires,
 * Submissions, Success Stories, and cached/local media blobs into a single `.analytica.zip` archive.
 * Uses File System Access API (`showSaveFilePicker`) when available and falls back to download.
 */
export async function saveWorkspaceToDevice(params: {
  organisation: Organisation | null;
  activeProject: Project | null;
  projects: Project[];
  indicators: Indicator[];
  dataPoints: DataPoint[];
  successStories: SuccessStory[];
  lessonsLearned: LessonLearned[];
  theoryOfChange: TheoryOfChangeFramework | null;
  logFrame: LogFrameFramework | null;
  resultsChain: ResultsChainFramework | null;
}): Promise<{ success: boolean; filename: string; method: 'picker' | 'download'; error?: string }> {
  try {
    reportExternalSaveState('saving');
    const localTables = await localFirstStore.exportAllTablesForDeviceSave();

    const bundle: DeviceWorkspaceFile = {
      format: 'mealos-workspace',
      version: 3,
      savedAt: new Date().toISOString(),
      organisation: params.organisation,
      activeProjectId: params.activeProject?.id || null,
      projects: params.projects,
      indicators: params.indicators,
      dataPoints: params.dataPoints,
      successStories: params.successStories,
      lessonsLearned: params.lessonsLearned,
      frameworks: {
        theoryOfChange: params.theoryOfChange,
        logFrame: params.logFrame,
        resultsChain: params.resultsChain
      },
      localTables
    };

    const zip = new JSZip();
    const mediaIndex: ArchiveMediaEntry[] = [];

    if (hasIndexedDbSupport()) {
      try {
        const allBlobs = await localDb.media_blobs.toArray();
        const targetBlobs = params.activeProject?.id
          ? allBlobs.filter(b => !b.projectId || b.projectId === params.activeProject!.id)
          : allBlobs;
        for (const media of targetBlobs) {
          const safeName = (media.filename || `${media.id}.bin`).replace(/[^a-zA-Z0-9._-]/g, '_');
          const zipPath = `media/${media.id}_${safeName}`;
          zip.file(zipPath, media.blob);
          mediaIndex.push({
            id: media.id,
            ownerRecordId: media.ownerRecordId,
            projectId: media.projectId,
            kind: media.kind,
            filename: media.filename,
            mimeType: media.mimeType || 'application/octet-stream',
            uploadedStoragePath: media.uploadedStoragePath,
            createdAt: media.createdAt,
            zipPath
          });
        }
      } catch {
        // Proceed cleanly if media store is empty or unavailable
      }
    }

    const manifest: ProjectArchiveManifest = {
      format: 'mealos-project-archive',
      version: 3,
      savedAt: bundle.savedAt,
      activeProjectId: bundle.activeProjectId,
      projectName: params.activeProject?.name || params.organisation?.name || 'Mealos Workspace',
      organisationName: params.organisation?.name || null,
      counts: {
        projects: params.projects.length,
        indicators: params.indicators.length,
        dataPoints: params.dataPoints.length,
        successStories: params.successStories.length,
        lessonsLearned: params.lessonsLearned.length,
        mediaFiles: mediaIndex.length
      },
      mediaIndex
    };

    zip.file('manifest.json', JSON.stringify(manifest, null, 2));
    zip.file('project.json', JSON.stringify(bundle, null, 2));

    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const filename = buildSafeFilename(
      params.activeProject?.name || params.organisation?.name || 'mealos_backup',
      '.analytica.zip'
    );

    const w = typeof window !== 'undefined' ? (window as any) : null;
    if (w && typeof w.showSaveFilePicker === 'function') {
      try {
        const handle = await w.showSaveFilePicker({
          suggestedName: filename,
          types: [
            {
              description: 'Analytica Project Archive (.analytica.zip)',
              accept: { 'application/zip': ['.zip'] }
            }
          ]
        });
        const writable = await handle.createWritable();
        await writable.write(zipBlob);
        await writable.close();
        reportExternalSaveState('saved_local');
        return { success: true, filename: handle.name || filename, method: 'picker' };
      } catch (pickerErr: any) {
        if (pickerErr?.name === 'AbortError') {
          reportExternalSaveState('idle');
          return { success: false, filename, method: 'picker', error: 'Save cancelled.' };
        }
        // Fall through to standard download
      }
    }

    triggerDownload(zipBlob, filename);
    reportExternalSaveState('saved_local');
    return { success: true, filename, method: 'download' };
  } catch (err: any) {
    const msg = err?.message || 'Failed to save project archive to device.';
    reportExternalSaveState('error', msg);
    return { success: false, filename: '', method: 'download', error: msg };
  }
}

export async function parseWorkspaceDeviceFile(file: File): Promise<{
  success: boolean;
  data?: DeviceWorkspaceFile;
  mediaRestored?: number;
  manifest?: ProjectArchiveManifest;
  error?: string;
}> {
  try {
    const lowerName = (file.name || '').toLowerCase();
    let parsed: any;
    let mediaRestored = 0;
    let manifest: ProjectArchiveManifest | undefined;

    if (lowerName.endsWith('.zip') || file.type === 'application/zip' || file.type === 'application/x-zip-compressed') {
      const zip = await JSZip.loadAsync(file);
      const manifestFile = zip.file('manifest.json');
      if (manifestFile) {
        manifest = JSON.parse(await manifestFile.async('string')) as ProjectArchiveManifest;
      }
      const projectEntry = zip.file('project.json');
      if (!projectEntry) {
        return { success: false, error: 'This .zip archive does not contain a valid Mealos project.json file.' };
      }
      parsed = JSON.parse(await projectEntry.async('string'));

      if (manifest?.mediaIndex?.length && hasIndexedDbSupport()) {
        for (const item of manifest.mediaIndex) {
          const mediaZipObj = zip.file(item.zipPath);
          if (!mediaZipObj) continue;
          const blobData = await mediaZipObj.async('blob');
          const typedBlob = new Blob([blobData], { type: item.mimeType || 'application/octet-stream' });
          const row: LocalMediaBlobRow = {
            id: item.id,
            ownerRecordId: item.ownerRecordId,
            projectId: item.projectId,
            kind: item.kind,
            filename: item.filename,
            mimeType: item.mimeType || 'application/octet-stream',
            blob: typedBlob,
            uploadedStoragePath: item.uploadedStoragePath,
            createdAt: item.createdAt || new Date().toISOString()
          };
          await localDb.media_blobs.put(row);
          mediaRestored += 1;
        }
      }
    } else {
      const text = await file.text();
      parsed = JSON.parse(text);
    }

    if (!parsed || typeof parsed !== 'object') {
      return { success: false, error: 'Selected file is not a valid project archive.' };
    }
    const projects = Array.isArray(parsed.projects) ? parsed.projects : [];
    const indicators = Array.isArray(parsed.indicators) ? parsed.indicators : [];
    if (parsed.format !== 'mealos-workspace' && projects.length === 0 && indicators.length === 0) {
      return {
        success: false,
        error: 'File does not look like an Analytica project backup (.analytica.zip or .meal.json).'
      };
    }

    return { success: true, data: parsed as DeviceWorkspaceFile, mediaRestored, manifest };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not open or parse project file.' };
  }
}

/**
 * Full offline-safe restore: parses `.analytica.zip` or `.meal.json`, restores all
 * local tables into IndexedDB (queued for cloud sync when online), and restores media blobs.
 */
export async function restoreProjectFromDeviceFile(file: File): Promise<{
  success: boolean;
  data?: DeviceWorkspaceFile;
  recordsRestored: number;
  mediaRestored: number;
  error?: string;
}> {
  const parsed = await parseWorkspaceDeviceFile(file);
  if (!parsed.success || !parsed.data) {
    return {
      success: false,
      recordsRestored: 0,
      mediaRestored: 0,
      error: parsed.error || 'Could not restore project file.'
    };
  }

  let recordsRestored = 0;
  if (parsed.data.localTables && typeof parsed.data.localTables === 'object') {
    recordsRestored += await localFirstStore.importDeviceSaveSnapshot(parsed.data.localTables);
  } else {
    // Backwards compatibility for JSON backups without localTables snapshot
    if (parsed.data.projects?.length) {
      recordsRestored += await localFirstStore.importDeviceSaveSnapshot({
        projects: parsed.data.projects.map(p => ({ ...p, organisation_id: p.organisationId }))
      });
    }
    if (parsed.data.indicators?.length) {
      recordsRestored += await localFirstStore.importDeviceSaveSnapshot({
        indicators: parsed.data.indicators.map(i => ({ ...i, project_id: i.projectId }))
      });
    }
    if (parsed.data.dataPoints?.length) {
      recordsRestored += await localFirstStore.importDeviceSaveSnapshot({
        data_points: parsed.data.dataPoints.map(dp => ({ ...dp, project_id: dp.projectId, indicator_id: dp.indicatorId }))
      });
    }
  }

  return {
    success: true,
    data: parsed.data,
    recordsRestored,
    mediaRestored: parsed.mediaRestored || 0
  };
}
