import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  offlineSyncService,
  computeBackoffMs,
  isNonRetryableError,
  validateSubmissionAgainstForm
} from '../services/offlineSyncService';
import { mealApiClient } from '../services/apiClient';
import { CollectionForm } from '../types';

const sampleForm: CollectionForm = {
  id: 'form_health_01',
  projectId: 'proj_001',
  title: 'Facility ANC Monthly Survey',
  description: 'Offline facility tally',
  version: 1,
  status: 'published',
  createdAt: '2026-01-01T00:00:00Z',
  fields: [
    {
      id: 'f_facility',
      label: 'Facility Name',
      fieldType: 'text',
      required: true
    },
    {
      id: 'f_visits',
      label: 'ANC4 Visits',
      fieldType: 'number',
      required: true,
      minValue: 0,
      maxValue: 5000
    }
  ]
};

describe('Offline Field Collection & Synchronisation Engine', () => {
  beforeEach(() => {
    offlineSyncService.resetForTests();
    vi.restoreAllMocks();
  });

  it('generates stable mutation/submission IDs and persists drafts and queued records', async () => {
    const draft = await offlineSyncService.saveDraftOrQueue({
      projectId: 'proj_001',
      organisationId: 'org_1',
      form: sampleForm,
      data: { f_facility: 'Nakivale HC III', f_visits: 42 },
      mode: 'draft',
      enumeratorName: 'Grace Auma'
    });

    expect(draft.clientMutationId).toMatch(/^mut_/);
    expect(draft.submissionId).toMatch(/^sub_/);
    expect(draft.status).toBe('draft');

    // Updating existing draft preserves the same clientMutationId & submissionId
    const queued = await offlineSyncService.saveDraftOrQueue({
      clientMutationId: draft.clientMutationId,
      projectId: 'proj_001',
      organisationId: 'org_1',
      form: sampleForm,
      data: { f_facility: 'Nakivale HC III', f_visits: 55 },
      mode: 'queue',
      enumeratorName: 'Grace Auma'
    });

    expect(queued.clientMutationId).toBe(draft.clientMutationId);
    expect(queued.submissionId).toBe(draft.submissionId);
    expect(queued.status).toBe('queued');
    expect(queued.submission.data.f_visits).toBe(55);
  });

  it('prevents duplicate records when an earlier request succeeded on Supabase before client received the response', async () => {
    const item = await offlineSyncService.saveDraftOrQueue({
      projectId: 'proj_001',
      form: sampleForm,
      data: { f_facility: 'Rubaare Clinic', f_visits: 18 },
      mode: 'queue',
      enumeratorName: 'Grace Auma'
    });

    const getSpy = vi.spyOn(mealApiClient, 'getFormSubmissionById').mockResolvedValue({
      success: true,
      data: {
        ...item.submission,
        data: { f_visits: 18, f_facility: 'Rubaare Clinic' }, // reordered keys, identical payload
        status: 'submitted'
      }
    });
    const saveSpy = vi.spyOn(mealApiClient, 'saveFormSubmission');

    const synced = await offlineSyncService.syncSingleItem(item.clientMutationId, { ignoreBackoff: true });

    expect(getSpy).toHaveBeenCalledWith(item.submissionId);
    expect(saveSpy).not.toHaveBeenCalled(); // Idempotent skip without duplicate upsert
    expect(synced?.status).toBe('synced');
  });

  it('detects server conflicts when the server record differs or was already approved, and supports all resolution strategies', async () => {
    const item = await offlineSyncService.saveDraftOrQueue({
      projectId: 'proj_001',
      form: sampleForm,
      data: { f_facility: 'Kyangwali HC IV', f_visits: 75 },
      mode: 'queue',
      enumeratorName: 'Grace Auma'
    });

    vi.spyOn(mealApiClient, 'getFormSubmissionById').mockResolvedValue({
      success: true,
      data: {
        ...item.submission,
        data: { f_facility: 'Kyangwali HC IV', f_visits: 68 },
        status: 'approved',
        reviewerName: 'Fatima Reviewer'
      }
    });

    const conflicted = await offlineSyncService.syncSingleItem(item.clientMutationId, { ignoreBackoff: true });
    expect(conflicted?.status).toBe('conflict');
    expect(conflicted?.conflictData?.serverRecord.status).toBe('approved');
    expect(conflicted?.conflictData?.reason).toContain('approved');

    // Strategy: save_as_new mints a new submissionId and syncs cleanly without overwriting the approved record
    vi.spyOn(mealApiClient, 'getFormSubmissionById').mockResolvedValue({ success: true, data: null });
    const saveSpy = vi.spyOn(mealApiClient, 'saveFormSubmission').mockImplementation(async sub => ({
      success: true,
      data: sub
    }));
    vi.spyOn(mealApiClient, 'logAudit').mockResolvedValue();

    const resolved = await offlineSyncService.resolveConflict(item.clientMutationId, 'save_as_new');
    expect(resolved?.status).toBe('synced');
    expect(resolved?.submissionId).not.toBe(item.submissionId);
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('applies exponential backoff on transient failures and fails immediately on permanent validation/RLS errors', async () => {
    expect(computeBackoffMs(1, 2000, 60000)).toBe(2000);
    expect(computeBackoffMs(2, 2000, 60000)).toBe(4000);
    expect(computeBackoffMs(3, 2000, 60000)).toBe(8000);
    expect(isNonRetryableError('new row violates row-level security policy')).toBe(true);
    expect(isNonRetryableError('Failed to fetch')).toBe(false);

    const transientItem = await offlineSyncService.saveDraftOrQueue({
      projectId: 'proj_001',
      form: sampleForm,
      data: { f_facility: 'Site A', f_visits: 10 },
      mode: 'queue',
      enumeratorName: 'Grace Auma'
    });

    vi.spyOn(mealApiClient, 'getFormSubmissionById').mockResolvedValue({ success: false, error: 'Failed to fetch' });
    const afterTransient = await offlineSyncService.syncSingleItem(transientItem.clientMutationId);

    expect(afterTransient?.status).toBe('queued');
    expect(afterTransient?.attempts).toBe(1);
    expect(afterTransient?.nextRetryAt).toBeGreaterThan(Date.now());

    // Permanent RLS error
    vi.spyOn(mealApiClient, 'getFormSubmissionById').mockResolvedValue({ success: true, data: null });
    vi.spyOn(mealApiClient, 'saveFormSubmission').mockResolvedValue({
      success: false,
      error: 'new row violates row-level security policy'
    });

    const afterPermanent = await offlineSyncService.syncSingleItem(transientItem.clientMutationId, {
      ignoreBackoff: true
    });
    expect(afterPermanent?.status).toBe('failed');
    expect(afterPermanent?.nextRetryAt).toBeNull();
  });

  it('validates required and numeric range rules against cached form schemas', () => {
    const missingErr = validateSubmissionAgainstForm(
      {
        id: 'sub_1',
        formId: sampleForm.id,
        projectId: 'proj_001',
        enumeratorId: 'enum_1',
        enumeratorName: 'Grace',
        submissionDate: '2026-04-01',
        data: { f_visits: 10 },
        status: 'submitted'
      },
      sampleForm
    );
    expect(missingErr).toContain('Facility Name');

    const rangeErr = validateSubmissionAgainstForm(
      {
        id: 'sub_1',
        formId: sampleForm.id,
        projectId: 'proj_001',
        enumeratorId: 'enum_1',
        enumeratorName: 'Grace',
        submissionDate: '2026-04-01',
        data: { f_facility: 'Clinic', f_visits: -5 },
        status: 'submitted'
      },
      sampleForm
    );
    expect(rangeErr).toContain('below minimum');
  });
});
