import { supabase } from './supabaseClient';
import { mealApiClient, ApiResponse } from './apiClient';
import { accessControl } from './authService';
import {
  Dataset,
  DatasetColumnSchema,
  DatasetColumnType,
  Questionnaire,
  QuestionnaireQuestion,
  QuestionnaireSchema,
  QuestionnaireSettings,
  StudioFormSubmission,
  StudioSubmissionReviewStatus,
  SubmissionFlag,
  SuccessStory
} from '../types';
import {
  computeQuestionnaireFlow,
  formatGridCellValue
} from '../utils/questionnaireEngine';

export const DEFAULT_QUESTIONNAIRE_SETTINGS: QuestionnaireSettings = {
  capture_gps: true,
  min_expected_seconds_per_question: 4,
  flag_odd_hours: true,
  odd_hours_start: 23,
  odd_hours_end: 5,
  allow_duplicate_gps: false,
  gps_low_accuracy_threshold_meters: 50,
  gps_cluster_radius_meters: 15,
  gps_cluster_window_minutes: 10,
  require_collector_name: true
};

export const FIELD_MEDIA_BUCKET = 'field-media';

const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();

const mapQuestionnaireRow = (row: any): Questionnaire => ({
  id: String(row.id),
  projectId: String(row.project_id),
  title: String(row.title || 'Untitled Questionnaire'),
  description: String(row.description || ''),
  status: (row.status === 'active' || row.status === 'archived' ? row.status : 'draft') as Questionnaire['status'],
  schema:
    row.schema && Array.isArray(row.schema.sections)
      ? (row.schema as QuestionnaireSchema)
      : { sections: [] },
  settings: {
    ...DEFAULT_QUESTIONNAIRE_SETTINGS,
    ...(row.settings && typeof row.settings === 'object' ? row.settings : {})
  },
  createdBy: row.created_by || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const mapFlagRow = (row: any): SubmissionFlag => ({
  id: String(row.id),
  submissionId: String(row.submission_id),
  flagType: row.flag_type,
  severity: row.severity === 'critical' ? 'critical' : 'warning',
  message: String(row.message || ''),
  resolved: Boolean(row.resolved),
  createdAt: row.created_at
});

const mapSubmissionRow = (row: any, flagsBySubId: Map<string, SubmissionFlag[]>): StudioFormSubmission => {
  const id = String(row.id);
  const rawAnswersObj =
    (row.answers && Object.keys(row.answers).length > 0 ? row.answers : row.data) || {};
  const meta =
    rawAnswersObj && typeof rawAnswersObj.__meta === 'object' && rawAnswersObj.__meta !== null
      ? rawAnswersObj.__meta
      : null;
  const cleanAnswers: Record<string, any> = {};
  for (const [k, v] of Object.entries(rawAnswersObj)) {
    if (k !== '__meta') cleanAnswers[k] = v;
  }

  const gpsFromLegacy =
    row.gps_location && typeof row.gps_location === 'object' ? row.gps_location : null;
  const gpsLat =
    row.gps_lat !== null && row.gps_lat !== undefined
      ? Number(row.gps_lat)
      : gpsFromLegacy?.latitude !== undefined
        ? Number(gpsFromLegacy.latitude)
        : null;
  const gpsLng =
    row.gps_lng !== null && row.gps_lng !== undefined
      ? Number(row.gps_lng)
      : gpsFromLegacy?.longitude !== undefined
        ? Number(gpsFromLegacy.longitude)
        : null;
  const gpsAcc =
    row.gps_accuracy_meters !== null && row.gps_accuracy_meters !== undefined
      ? Number(row.gps_accuracy_meters)
      : gpsFromLegacy?.accuracy !== undefined
        ? Number(gpsFromLegacy.accuracy)
        : null;

  return {
    id,
    questionnaireId: String(row.questionnaire_id || row.form_id || ''),
    projectId: String(row.project_id || ''),
    submittedBy: row.submitted_by || null,
    collectorName: String(row.collector_name || row.enumerator_name || 'Field Collector'),
    answers: cleanAnswers,
    startedAt: row.started_at || row.submission_date || new Date().toISOString(),
    submittedAt: row.submitted_at || row.submission_date || new Date().toISOString(),
    durationSeconds: Number.isFinite(Number(row.duration_seconds)) ? Number(row.duration_seconds) : 0,
    gpsLat,
    gpsLng,
    gpsAccuracyMeters: gpsAcc,
    collectedOffline: Boolean(row.collected_offline),
    syncedAt: row.synced_at || null,
    reviewStatus: (['pending', 'approved', 'flagged', 'rejected'].includes(row.review_status)
      ? row.review_status
      : 'pending') as StudioSubmissionReviewStatus,
    terminatedEarly: Boolean(row.terminated_early ?? meta?.terminatedEarly),
    terminationReason: row.termination_reason ?? meta?.terminationReason ?? null,
    flags: flagsBySubId.get(id) || []
  };
};

const isV6MissingError = (err: any): boolean => {
  const msg = String(err?.message || '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('column');
};

export const fieldStudioService = {
  // -------------------- QUESTIONNAIRES --------------------
  async listQuestionnaires(projectId: string): Promise<ApiResponse<Questionnaire[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('questionnaires')
        .select('*')
        .eq('project_id', projectId)
        .order('updated_at', { ascending: false });

      if (error) {
        if (isV6MissingError(error)) {
          return {
            success: false,
            error: 'Run supabase_migrations_v6_field_studio.sql in Supabase SQL Editor to enable Questionnaire Studio.'
          };
        }
        return { success: false, error: error.message };
      }
      return { success: true, data: (data || []).map(mapQuestionnaireRow), source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to load questionnaires.' };
    }
  },

  async saveQuestionnaire(q: Questionnaire): Promise<ApiResponse<Questionnaire>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const user = accessControl.getCurrentUser();
      const validUuidUser =
        user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)
          ? user.id
          : null;

      const payload: Record<string, any> = {
        id: q.id,
        project_id: q.projectId,
        title: q.title.trim() || 'Untitled Questionnaire',
        description: q.description || '',
        status: q.status || 'draft',
        schema: q.schema || { sections: [] },
        settings: { ...DEFAULT_QUESTIONNAIRE_SETTINGS, ...(q.settings || {}) },
        created_by: q.createdBy || validUuidUser,
        updated_at: new Date().toISOString()
      };

      const { data, error } = await supabase
        .from('questionnaires')
        .upsert(payload)
        .select('*')
        .maybeSingle();

      if (error) {
        return { success: false, error: error.message };
      }
      if (!data) {
        return { success: false, error: 'Questionnaire save could not be verified.' };
      }
      return { success: true, data: mapQuestionnaireRow(data), source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to save questionnaire.' };
    }
  },

  async deleteQuestionnaire(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase.from('questionnaires').delete().eq('id', id);
      if (error) return { success: false, error: error.message };
      return { success: true, data: { deleted: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to delete questionnaire.' };
    }
  },

  // -------------------- STUDIO SUBMISSIONS & QUALITY FLAGS --------------------
  async listSubmissionsWithFlags(
    questionnaireId: string
  ): Promise<ApiResponse<StudioFormSubmission[]>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { data, error } = await supabase
        .from('form_submissions')
        .select('*')
        .eq('questionnaire_id', questionnaireId)
        .order('submitted_at', { ascending: false })
        .limit(2000);

      if (error) {
        return { success: false, error: error.message };
      }

      const subRows = data || [];
      const subIds = subRows.map((r: any) => String(r.id));
      const flagsBySubId = new Map<string, SubmissionFlag[]>();

      if (subIds.length > 0) {
        // Chunk flag lookups for large submission sets
        for (let i = 0; i < subIds.length; i += 200) {
          const chunk = subIds.slice(i, i + 200);
          const { data: flagData } = await supabase
            .from('submission_flags')
            .select('*')
            .in('submission_id', chunk)
            .order('created_at', { ascending: false });

          for (const fr of flagData || []) {
            const flag = mapFlagRow(fr);
            const list = flagsBySubId.get(flag.submissionId) || [];
            list.push(flag);
            flagsBySubId.set(flag.submissionId, list);
          }
        }
      }

      return {
        success: true,
        data: subRows.map((row: any) => mapSubmissionRow(row, flagsBySubId)),
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to load form submissions.' };
    }
  },

  async saveSubmissionWithFlags(
    submission: StudioFormSubmission,
    flags: Array<Omit<SubmissionFlag, 'id' | 'submissionId' | 'createdAt'>>
  ): Promise<ApiResponse<StudioFormSubmission>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const user = accessControl.getCurrentUser();
      const validUuidUser =
        submission.submittedBy ||
        (user?.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)
          ? user.id
          : null);

      const hasUnresolvedFlags = flags.length > 0;
      const effectiveReviewStatus: StudioSubmissionReviewStatus =
        submission.reviewStatus === 'approved' || submission.reviewStatus === 'rejected'
          ? submission.reviewStatus
          : hasUnresolvedFlags
            ? 'flagged'
            : 'pending';

      const gpsJson =
        submission.gpsLat !== null &&
        submission.gpsLat !== undefined &&
        submission.gpsLng !== null &&
        submission.gpsLng !== undefined
          ? {
              latitude: submission.gpsLat,
              longitude: submission.gpsLng,
              accuracy: submission.gpsAccuracyMeters ?? undefined
            }
          : null;

      const row: Record<string, any> = {
        id: submission.id,
        questionnaire_id: submission.questionnaireId,
        project_id: submission.projectId,
        submitted_by: validUuidUser,
        enumerator_id: validUuidUser || 'collector',
        enumerator_name: submission.collectorName || 'Field Collector',
        collector_name: submission.collectorName || 'Field Collector',
        answers: submission.answers || {},
        data: submission.answers || {},
        started_at: submission.startedAt,
        submitted_at: submission.submittedAt,
        submission_date: submission.submittedAt,
        duration_seconds: Math.max(0, Math.round(submission.durationSeconds || 0)),
        gps_lat: submission.gpsLat ?? null,
        gps_lng: submission.gpsLng ?? null,
        gps_accuracy_meters: submission.gpsAccuracyMeters ?? null,
        gps_location: gpsJson,
        collected_offline: Boolean(submission.collectedOffline),
        synced_at: submission.syncedAt || new Date().toISOString(),
        review_status: effectiveReviewStatus,
        terminated_early: Boolean(submission.terminatedEarly),
        termination_reason: submission.terminationReason || null,
        status:
          effectiveReviewStatus === 'approved'
            ? 'approved'
            : effectiveReviewStatus === 'flagged'
              ? 'under_review'
              : 'submitted'
      };

      let { error: subError } = await supabase.from('form_submissions').upsert(row);
      if (subError && String(subError.message || '').toLowerCase().includes('terminated_')) {
        // Fallback if database has not yet run latest v6 SQL migration for terminated_early columns
        const fallbackAnswers = submission.terminatedEarly
          ? {
              ...(submission.answers || {}),
              __meta: {
                terminatedEarly: true,
                terminationReason: submission.terminationReason || null
              }
            }
          : submission.answers || {};
        const fallbackRow: Record<string, any> = {
          ...row,
          answers: fallbackAnswers,
          data: fallbackAnswers
        };
        delete fallbackRow.terminated_early;
        delete fallbackRow.termination_reason;
        const retry = await supabase.from('form_submissions').upsert(fallbackRow);
        subError = retry.error;
      }
      if (subError) {
        return { success: false, error: subError.message };
      }

      const savedFlags: SubmissionFlag[] = [];
      if (flags.length > 0) {
        const flagRows = flags.map(f => ({
          submission_id: submission.id,
          flag_type: f.flagType,
          severity: f.severity,
          message: f.message,
          resolved: Boolean(f.resolved)
        }));
        const { data: insertedFlags, error: flagErr } = await supabase
          .from('submission_flags')
          .insert(flagRows)
          .select('*');
        if (!flagErr && insertedFlags) {
          savedFlags.push(...insertedFlags.map(mapFlagRow));
        }
      }

      return {
        success: true,
        data: {
          ...submission,
          reviewStatus: effectiveReviewStatus,
          flags: savedFlags
        },
        source: 'supabase'
      };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to save submission.' };
    }
  },

  async updateSubmissionReviewStatus(
    submissionId: string,
    reviewStatus: StudioSubmissionReviewStatus
  ): Promise<ApiResponse<{ updated: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const legacyStatus =
        reviewStatus === 'approved'
          ? 'approved'
          : reviewStatus === 'rejected'
            ? 'returned'
            : reviewStatus === 'flagged'
              ? 'under_review'
              : 'submitted';

      const updatePayload: Record<string, any> = {
        review_status: reviewStatus,
        status: legacyStatus
      };
      if (reviewStatus === 'approved') {
        updatePayload.approved_at = new Date().toISOString();
      }
      const { error } = await supabase
        .from('form_submissions')
        .update(updatePayload)
        .eq('id', submissionId);

      if (error) return { success: false, error: error.message };

      if (reviewStatus === 'approved') {
        await supabase
          .from('submission_flags')
          .update({ resolved: true })
          .eq('submission_id', submissionId);
      }

      return { success: true, data: { updated: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to update review status.' };
    }
  },

  async resolveSubmissionFlag(
    flagId: string,
    submissionId: string
  ): Promise<ApiResponse<{ resolved: boolean }>> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const { error } = await supabase
        .from('submission_flags')
        .update({ resolved: true })
        .eq('id', flagId);
      if (error) return { success: false, error: error.message };

      // Check if any unresolved flags remain on this submission
      const { data: remaining } = await supabase
        .from('submission_flags')
        .select('id')
        .eq('submission_id', submissionId)
        .eq('resolved', false);

      if (!remaining || remaining.length === 0) {
        await supabase
          .from('form_submissions')
          .update({ review_status: 'pending', status: 'submitted' })
          .eq('id', submissionId)
          .eq('review_status', 'flagged');
      }

      return { success: true, data: { resolved: true }, source: 'supabase' };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to resolve flag.' };
    }
  },

  // -------------------- PRIVATE STORAGE (field-media) --------------------
  async uploadFieldMediaBlob(params: {
    projectId: string;
    recordId: string;
    blob: Blob;
    filename: string;
    organisationId?: string;
  }): Promise<{ success: boolean; storagePath?: string; error?: string }> {
    if (!supabase) return { success: false, error: 'Supabase client is not configured.' };
    try {
      const user = accessControl.getCurrentUser();
      const orgId = params.organisationId || user?.organisationId || 'default_org';
      const safeName = params.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${orgId}/${params.projectId}/${params.recordId}/${Date.now()}_${safeName}`;

      const { error } = await supabase.storage
        .from(FIELD_MEDIA_BUCKET)
        .upload(path, params.blob, {
          contentType: params.blob.type || 'application/octet-stream',
          upsert: true
        });

      if (error) {
        return { success: false, error: error.message };
      }
      return { success: true, storagePath: path };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Failed to upload field media.' };
    }
  },

  async getSignedMediaUrl(storagePathOrUrl: string): Promise<string | null> {
    if (!storagePathOrUrl) return null;
    if (
      storagePathOrUrl.startsWith('http://') ||
      storagePathOrUrl.startsWith('https://') ||
      storagePathOrUrl.startsWith('blob:') ||
      storagePathOrUrl.startsWith('data:')
    ) {
      return storagePathOrUrl;
    }

    const cached = signedUrlCache.get(storagePathOrUrl);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.url;
    }

    if (!supabase) return null;
    try {
      const { data, error } = await supabase.storage
        .from(FIELD_MEDIA_BUCKET)
        .createSignedUrl(storagePathOrUrl, 3600);
      if (error || !data?.signedUrl) {
        return null;
      }
      signedUrlCache.set(storagePathOrUrl, {
        url: data.signedUrl,
        expiresAt: Date.now() + 3600_000
      });
      return data.signedUrl;
    } catch {
      return null;
    }
  },

  // -------------------- PROMOTE TO SUCCESS STORY --------------------
  async promoteSubmissionToSuccessStory(params: {
    submission: StudioFormSubmission;
    questionnaire: Questionnaire;
    title: string;
    narrative: string;
    narratorName?: string;
    locationName?: string;
  }): Promise<ApiResponse<SuccessStory>> {
    const allQuestions: QuestionnaireQuestion[] = params.questionnaire.schema.sections.flatMap(
      s => s.questions
    );
    const imageUrls: string[] = [];
    const audioUrls: string[] = [];

    for (const q of allQuestions) {
      const val = params.submission.answers[q.id];
      if (!val) continue;
      if (q.type === 'image') {
        if (Array.isArray(val)) {
          val.forEach(item => {
            if (typeof item === 'string') imageUrls.push(item);
          });
        } else if (typeof val === 'string') {
          imageUrls.push(val);
        }
      } else if (q.type === 'audio') {
        if (Array.isArray(val)) {
          val.forEach(item => {
            if (typeof item === 'string') audioUrls.push(item);
          });
        } else if (typeof val === 'string') {
          audioUrls.push(val);
        }
      }
    }

    const story: SuccessStory = {
      id: `story_${crypto.randomUUID()}`,
      projectId: params.submission.projectId,
      title: params.title.trim(),
      narrative: params.narrative.trim(),
      dateAdded: (params.submission.submittedAt || new Date().toISOString()).split('T')[0],
      narratorName: params.narratorName || params.submission.collectorName,
      locationName: params.locationName || undefined,
      gpsLat: params.submission.gpsLat ?? null,
      gpsLng: params.submission.gpsLng ?? null,
      imageUrls,
      audioUrls,
      linkedSubmissionId: params.submission.id,
      capturedAt: params.submission.submittedAt || new Date().toISOString()
    };

    return mealApiClient.saveSuccessStory(story);
  },

  // -------------------- PUSH SUBMISSIONS TO DATA SHEETS --------------------
  async pushQuestionnaireToDataSheet(params: {
    questionnaire: Questionnaire;
    submissions: StudioFormSubmission[];
    datasetName?: string;
  }): Promise<ApiResponse<{ dataset: Dataset; rowCount: number }>> {
    const { columnsSchema, rowsData } = buildDataSheetPayload(
      params.questionnaire,
      params.submissions
    );

    const datasetSaveRes = await mealApiClient.saveDataset({
      projectId: params.questionnaire.projectId,
      name: params.datasetName?.trim() || `${params.questionnaire.title} (Field Sync)`,
      sourceType: 'manual',
      columnsSchema
    });

    if (!datasetSaveRes.success || !datasetSaveRes.data) {
      return { success: false, error: datasetSaveRes.error || 'Failed to create Data Sheet.' };
    }

    const dataset = datasetSaveRes.data;
    const rowsPayload = rowsData.map(rowData => ({
      datasetId: dataset.id,
      reportingPeriodId: null,
      rowData
    }));

    const insertRes = await mealApiClient.bulkInsertDatasetRows(rowsPayload);
    if (!insertRes.success) {
      return { success: false, error: insertRes.error || 'Dataset created, but failed to insert rows.' };
    }

    return {
      success: true,
      data: { dataset, rowCount: rowsPayload.length },
      source: 'supabase'
    };
  }
};

/**
 * Pure builder turning questionnaire schema + submissions into typed Data Sheet columns & flattened rows.
 * Expands `multiple_choice_grid` into one `categorical` column per row so Descriptive Statistics
 * generates frequency tables & bar charts for every grid statement.
 */
export function buildDataSheetPayload(
  questionnaire: Questionnaire,
  submissions: StudioFormSubmission[]
): {
  columnsSchema: DatasetColumnSchema[];
  rowsData: Array<Record<string, any>>;
} {
  const questions = questionnaire.schema.sections.flatMap(s => s.questions || []);

  const mapQuestionTypeToDatasetType = (q: QuestionnaireQuestion): DatasetColumnType => {
    switch (q.type) {
      case 'number':
      case 'decimal':
      case 'age':
      case 'year':
      case 'rating':
        return 'number';
      case 'date':
        return 'date';
      case 'single_choice':
      case 'multiple_choice_grid':
        return 'categorical';
      default:
        return 'text';
    }
  };

  const usedKeys = new Set<string>([
    'submission_id',
    'collector_name',
    'submitted_at',
    'duration_seconds',
    'review_status',
    'terminated_early',
    'termination_reason',
    'gps_lat',
    'gps_lng'
  ]);

  const allocKey = (preferred: string): string => {
    const clean = preferred.replace(/[^a-zA-Z0-9_]/g, '_') || 'col';
    let candidate = clean;
    let i = 2;
    while (usedKeys.has(candidate)) {
      candidate = `${clean}_${i++}`;
    }
    usedKeys.add(candidate);
    return candidate;
  };

  const expandedQuestions: Array<{
    columnKey: string;
    label: string;
    type: DatasetColumnType;
    questionId: string;
    rowId?: string;
    rowKey?: string;
  }> = [];

  for (const q of questions) {
    const baseKey = q.key || q.id;
    const baseLabel = q.label || q.key || q.id;
    if (q.type === 'multiple_choice_grid' && (q.gridRows || []).length > 0) {
      for (const row of q.gridRows || []) {
        expandedQuestions.push({
          columnKey: allocKey(`${baseKey}_${row.key || row.id}`),
          label: `${baseLabel} [${row.label || row.key || row.id}]`,
          type: 'categorical',
          questionId: q.id,
          rowId: row.id,
          rowKey: row.key
        });
      }
    } else {
      expandedQuestions.push({
        columnKey: allocKey(baseKey),
        label: baseLabel,
        type: mapQuestionTypeToDatasetType(q),
        questionId: q.id
      });
    }
  }

  const columnsSchema: DatasetColumnSchema[] = [
    { key: 'submission_id', label: 'Submission ID', type: 'text' },
    { key: 'collector_name', label: 'Collector', type: 'categorical' },
    { key: 'submitted_at', label: 'Submitted At', type: 'date' },
    { key: 'duration_seconds', label: 'Duration (sec)', type: 'number' },
    { key: 'review_status', label: 'Review Status', type: 'categorical' },
    { key: 'terminated_early', label: 'Terminated Early', type: 'categorical' },
    { key: 'termination_reason', label: 'Termination Reason', type: 'text' },
    { key: 'gps_lat', label: 'GPS Latitude', type: 'number' },
    { key: 'gps_lng', label: 'GPS Longitude', type: 'number' },
    ...expandedQuestions.map(item => ({
      key: item.columnKey,
      label: item.label,
      type: item.type
    }))
  ];

  const rowsData = submissions.map(sub => {
    const flow = computeQuestionnaireFlow(questionnaire.schema, sub.answers || {});
    const isTerminated = Boolean(sub.terminatedEarly || flow.earlyTermination?.triggered);
    const termReason = sub.terminationReason || flow.earlyTermination?.reason || '';

    const rowData: Record<string, any> = {
      submission_id: sub.id,
      collector_name: sub.collectorName,
      submitted_at: sub.submittedAt ? sub.submittedAt.split('T')[0] : '',
      duration_seconds: sub.durationSeconds,
      review_status: sub.reviewStatus,
      terminated_early: isTerminated ? 'Yes' : 'No',
      termination_reason: termReason,
      gps_lat: sub.gpsLat ?? '',
      gps_lng: sub.gpsLng ?? ''
    };

    for (const item of expandedQuestions) {
      if (!flow.visibleQuestionIds.has(item.questionId)) {
        rowData[item.columnKey] = '';
        continue;
      }

      const val = sub.answers?.[item.questionId];
      if (item.rowId !== undefined) {
        if (!val || typeof val !== 'object') {
          rowData[item.columnKey] = '';
        } else {
          const gridObj = val as Record<string, unknown>;
          const cellVal = gridObj[item.rowId] ?? (item.rowKey ? gridObj[item.rowKey] : undefined);
          rowData[item.columnKey] = formatGridCellValue(cellVal);
        }
      } else if (val === null || val === undefined) {
        rowData[item.columnKey] = '';
      } else if (Array.isArray(val)) {
        rowData[item.columnKey] = val.join('; ');
      } else if (typeof val === 'object' && 'lat' in val && 'lng' in val) {
        rowData[item.columnKey] = `${val.lat}, ${val.lng}`;
      } else {
        rowData[item.columnKey] = val;
      }
    }

    return rowData;
  });

  return { columnsSchema, rowsData };
}
