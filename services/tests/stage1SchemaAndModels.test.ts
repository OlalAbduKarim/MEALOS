import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isMissingColumnError, isMissingTableError } from '../services/apiClient';
import {
  Indicator,
  DataPoint,
  FormSubmission,
  ProjectObjective,
  FormQuestionIndicatorLink,
  MealActivity,
  DocumentVersion,
  KoboConnection,
  PdfExportConfig,
  RibbonTabId,
  FeatureViewType
} from '../types';

describe('Stage 1 — Schema Migration, Relational Models & Pre-Migration Guards', () => {
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase_migrations_v2.sql'),
    'utf-8'
  );

  it('defines all required v2 tables and foreign keys in supabase_migrations_v2.sql', () => {
    const requiredTables = [
      'project_objectives',
      'form_question_indicator_links',
      'meal_activities',
      'document_versions',
      'data_quality_assessments',
      'kobo_connections',
      'kobo_connection_secrets',
      'kobo_project_links',
      'kobo_form_links',
      'kobo_sync_logs'
    ];
    for (const table of requiredTables) {
      expect(migrationSql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
    }

    expect(migrationSql).toContain('fk_indicators_objective');
    expect(migrationSql).toContain('fk_data_points_submission');
    expect(migrationSql).toContain('idx_form_submissions_external_unique');
    expect(migrationSql).toContain("INSERT INTO storage.buckets (id, name, public)");
    expect(migrationSql).toContain("'meal-assets'");
  });

  it('enforces RLS on every new table and isolates kobo_connection_secrets from client policies', () => {
    expect(migrationSql).toContain('auth.uid()::text');
    expect(migrationSql).toContain('assigned_to_id::text = auth.uid()::text');
    expect(migrationSql).toContain('kobo_connection_secrets: INTENTIONALLY NO CLIENT POLICIES');

    // Ensure no CREATE POLICY targets kobo_connection_secrets
    expect(migrationSql).not.toMatch(/CREATE POLICY\s+"[^"]+"\s+ON\s+public\.kobo_connection_secrets/i);
  });

  it('detects PostgREST & PostgreSQL missing column/table errors for backward compatibility', () => {
    expect(isMissingColumnError({ code: 'PGRST204', message: "Could not find the 'objective_id' column" })).toBe(true);
    expect(isMissingColumnError({ code: '42703', message: 'column "submission_id" does not exist' })).toBe(true);
    expect(isMissingColumnError({ code: '42501', message: 'new row violates row-level security policy' })).toBe(false);

    expect(isMissingTableError({ code: 'PGRST205', message: "Could not find the table 'public.meal_activities'" })).toBe(true);
    expect(isMissingTableError({ code: '42P01', message: 'relation "public.document_versions" does not exist' })).toBe(true);
    expect(isMissingTableError({ code: '23505', message: 'duplicate key value' })).toBe(false);
  });

  it('constructs valid TypeScript v2 models without structural omissions', () => {
    const tab: RibbonTabId = 'meal_workspace';
    const views: FeatureViewType[] = [
      'meal_workspace',
      'programme_flow_map',
      'pdf_studio',
      'meal_activity_tracker',
      'kobo_integration'
    ];
    expect(tab).toBe('meal_workspace');
    expect(views).toHaveLength(5);

    const obj: ProjectObjective = {
      id: 'obj_1',
      projectId: 'proj_1',
      level: 'outcome',
      code: 'OC-1',
      title: 'Improved maternal nutrition uptake',
      description: 'Outcome description',
      orderIndex: 1
    };

    const ind: Indicator = {
      id: 'ind_1',
      projectId: 'proj_1',
      name: 'Pregnant women receiving IFA',
      description: 'Health facility visits',
      unitOfMeasure: 'Women',
      dataType: 'Numeric' as any,
      targetValue: 1000,
      objectiveId: obj.id,
      frameworkLevel: 'outcome',
      collectionMethod: 'Kobo Health Survey'
    };

    const fqLink: FormQuestionIndicatorLink = {
      id: 'fq_1',
      projectId: 'proj_1',
      formId: 'form_1',
      questionId: 'q_ifa',
      questionName: 'ifa_count',
      questionLabel: 'IFA recipients count',
      indicatorId: ind.id,
      aggregationRule: 'sum'
    };

    const sub: FormSubmission = {
      id: 'sub_1',
      formId: 'form_1',
      projectId: 'proj_1',
      enumeratorId: 'enum_1',
      enumeratorName: 'Amina',
      submissionDate: '2026-10-01',
      data: { ifa_count: 120 },
      status: 'submitted',
      externalSource: 'kobo',
      externalSubmissionId: '987654321',
      syncConflictStatus: 'none'
    };

    const dp: DataPoint = {
      id: 'dp_1',
      indicatorId: ind.id,
      projectId: 'proj_1',
      actualValue: 120,
      collectionDate: '2026-10-01',
      submissionId: sub.id,
      koboSubmissionId: sub.externalSubmissionId,
      sourceType: 'kobo'
    };

    const activity: MealActivity = {
      id: 'act_1',
      organisationId: 'org_1',
      projectId: 'proj_1',
      indicatorId: ind.id,
      objectiveId: obj.id,
      title: 'Conduct Q3 DQA audit',
      description: 'Verify clinic registers',
      activityType: 'dqa',
      assignedToName: 'Grace M.',
      startDate: '2026-10-01',
      dueDate: '2026-10-15',
      priority: 'High',
      status: 'In progress'
    };

    const version: DocumentVersion = {
      id: 'ver_1',
      organisationId: 'org_1',
      projectId: 'proj_1',
      entityType: 'indicator',
      entityId: ind.id,
      versionNumber: 1,
      authorId: 'user_1',
      authorName: 'Grace M.',
      changeSummary: 'Initial baseline definition',
      snapshotData: ind,
      createdAt: '2026-10-01T10:00:00Z'
    };

    const koboConn: KoboConnection = {
      id: 'kobo_1',
      organisationId: 'org_1',
      serverUrl: 'https://kf.kobotoolbox.org',
      serverType: 'global',
      capabilities: {
        supportsApiV2: true,
        supportsProjectCreation: false,
        supportsXlsFormExport: true,
        supportsRestServices: true,
        supportsSubmissionsPagination: true
      },
      status: 'connected'
    };

    const pdfCfg: PdfExportConfig = {
      exportType: 'complete_project_dossier',
      organisationId: 'org_1',
      projectId: 'proj_1',
      confidentialityLabel: 'CONFIDENTIAL — DONOR & PARTNER'
    };

    expect(fqLink.indicatorId).toBe(dp.indicatorId);
    expect(activity.projectId).toBe('proj_1');
    expect(version.versionNumber).toBe(1);
    expect(koboConn.serverType).toBe('global');
    expect(pdfCfg.exportType).toBe('complete_project_dossier');
  });
});
