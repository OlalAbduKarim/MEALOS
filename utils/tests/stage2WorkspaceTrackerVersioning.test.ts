import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isActivityOverdue,
  isActivityUpcoming,
  filterMealActivities,
  buildCalendarMonthGrid
} from '../utils/activityTrackerUtils';
import {
  computeSnapshotDiff,
  restoreDocumentVersionSafely
} from '../services/versionService';
import { MealActivity, DocumentVersion } from '../types';
import { mealApiClient } from '../services/apiClient';

describe('Stage 2: Activity Tracker Utils', () => {
  const sampleActivities: MealActivity[] = [
    {
      id: 'act_1',
      organisationId: 'org_1',
      projectId: 'proj_1',
      title: 'Q2 Household Survey',
      description: 'Collect household baseline data across 4 sub-counties',
      activityType: 'data_collection',
      assignedToName: 'Grace Nabwire',
      startDate: '2026-06-01',
      dueDate: '2026-06-10',
      priority: 'High',
      status: 'In progress'
    },
    {
      id: 'act_2',
      organisationId: 'org_1',
      projectId: 'proj_1',
      title: 'DQA Verification Exercise',
      description: 'Audit register vs digital entries',
      activityType: 'dqa',
      assignedToName: 'Samuel Ochieng',
      startDate: '2026-06-05',
      dueDate: '2026-06-20',
      priority: 'Critical',
      status: 'Not started'
    },
    {
      id: 'act_3',
      organisationId: 'org_1',
      projectId: 'proj_2',
      title: 'Midterm Evaluation Report',
      description: 'Submit final report to donor',
      activityType: 'evaluation',
      assignedToName: 'Grace Nabwire',
      startDate: '2026-05-01',
      dueDate: '2026-06-05',
      priority: 'Medium',
      status: 'Completed'
    },
    {
      id: 'act_4',
      organisationId: 'org_1',
      projectId: 'proj_1',
      title: 'Cancelled Training',
      description: 'Cancelled due to weather',
      activityType: 'monitoring',
      assignedToName: 'John Doe',
      startDate: '2026-06-01',
      dueDate: '2026-06-08',
      priority: 'Low',
      status: 'Cancelled'
    }
  ];

  it('detects overdue activities accurately and ignores completed/cancelled ones', () => {
    const refDate = '2026-06-15';
    expect(isActivityOverdue(sampleActivities[0], refDate)).toBe(true); // due 2026-06-10, In progress
    expect(isActivityOverdue(sampleActivities[1], refDate)).toBe(false); // due 2026-06-20
    expect(isActivityOverdue(sampleActivities[2], refDate)).toBe(false); // Completed
    expect(isActivityOverdue(sampleActivities[3], refDate)).toBe(false); // Cancelled
  });

  it('detects upcoming activities within 14-day window accurately', () => {
    const refDate = '2026-06-15';
    expect(isActivityUpcoming(sampleActivities[0], refDate, 14)).toBe(false); // already overdue
    expect(isActivityUpcoming(sampleActivities[1], refDate, 14)).toBe(true); // 5 days away
    expect(isActivityUpcoming(sampleActivities[1], refDate, 3)).toBe(false); // outside 3-day window
  });

  it('filters activities by project, status, priority, viewFilter, and searchTerm', () => {
    const overdue = filterMealActivities(sampleActivities, {
      viewFilter: 'overdue',
      referenceDateIso: '2026-06-15'
    });
    expect(overdue.map(a => a.id)).toEqual(['act_1']);

    const byProjectAndSearch = filterMealActivities(sampleActivities, {
      projectId: 'proj_1',
      searchTerm: 'ochieng',
      referenceDateIso: '2026-06-15'
    });
    expect(byProjectAndSearch.map(a => a.id)).toEqual(['act_2']);
  });

  it('builds a 42-day calendar month grid and places activities on matching due dates', () => {
    const grid = buildCalendarMonthGrid(2026, 5, sampleActivities); // Month index 5 = June 2026
    expect(grid).toHaveLength(42);
    const june10 = grid.find(c => c.dateIso === '2026-06-10');
    expect(june10).toBeDefined();
    expect(june10?.inCurrentMonth).toBe(true);
    expect(june10?.activities.map(a => a.id)).toEqual(['act_1']);
  });
});

describe('Stage 2: Document Versioning Service', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('computes field-level snapshot diffs while ignoring volatile timestamps and id', () => {
    const older = {
      id: 'ind_1',
      name: 'Access to safe water',
      targetValue: 500,
      unitOfMeasure: 'households',
      updatedAt: '2026-01-01T00:00:00Z'
    };
    const newer = {
      id: 'ind_1',
      name: 'Access to safe drinking water',
      targetValue: 750,
      unitOfMeasure: 'households',
      updatedAt: '2026-02-01T00:00:00Z'
    };

    const diff = computeSnapshotDiff(older, newer);
    expect(diff.find(d => d.field === 'updatedAt')).toBeUndefined();
    expect(diff.find(d => d.field === 'id')).toBeUndefined();

    const changedFields = diff.filter(d => d.changed).map(d => d.field);
    expect(changedFields).toEqual(['name', 'targetValue']);

    const unitDiff = diff.find(d => d.field === 'unitOfMeasure');
    expect(unitDiff?.changed).toBe(false);
  });

  it('performs non-destructive restore by updating live record and creating a new version entry', async () => {
    const version: DocumentVersion = {
      id: 'ver_1',
      organisationId: 'org_1',
      projectId: 'proj_1',
      entityType: 'indicator',
      entityId: 'ind_1',
      versionNumber: 1,
      authorId: 'user_1',
      authorName: 'Jane Doe',
      changeSummary: 'Initial baseline target',
      snapshotData: { name: 'Water Access', targetValue: 500 },
      createdAt: '2026-01-01T00:00:00Z'
    };

    const createSpy = vi.spyOn(mealApiClient, 'createDocumentVersion').mockResolvedValue({
      success: true,
      data: {
        ...version,
        id: 'ver_2',
        versionNumber: 2,
        restoredFromVersionId: 'ver_1',
        changeSummary: 'Restored from v1 (Initial baseline target)'
      }
    });

    const applyMock = vi.fn().mockResolvedValue(true);
    const result = await restoreDocumentVersionSafely(version, applyMock);

    expect(applyMock).toHaveBeenCalledWith(version.snapshotData);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'ind_1',
        restoredFromVersionId: 'ver_1',
        snapshotData: version.snapshotData
      })
    );
    expect(result.success).toBe(true);
    expect(result.data?.versionNumber).toBe(2);
  });
});
