-- ====================================================================
-- MEAL INSIGHTS OS — V2 RELATIONAL, WORKSPACE, KOBO & VERSION MIGRATIONS
-- Run this script in the Supabase SQL Editor (Dashboard > SQL Editor)
-- Prerequisites: supabase_schema.sql and least_privilege_rls.sql
-- Safe to run multiple times (idempotent).
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 0. SELF-CONTAINED V2 ACCESS HELPERS (Organisation + active_project_ids)
-- Uses distinct v2_* names so existing DB functions & policies are never touched.
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.v2_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT organisation_id FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v2_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT role FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v2_can_access_project(proj_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    LEFT JOIN public.user_profiles up ON up.id::text = auth.uid()::text
    WHERE p.id = proj_id
      AND (
        public.v2_current_user_role() = 'platform_admin'
        OR (
          p.organisation_id = public.v2_current_user_org_id()
          AND (
            up.role IN ('org_admin', 'meal_officer')
            OR up.active_project_ids IS NULL
            OR cardinality(up.active_project_ids) = 0
            OR p.id = ANY(up.active_project_ids)
          )
        )
      )
  );
$$;

-- --------------------------------------------------------------------
-- 1. ADDITIVE COLUMNS ON EXISTING TABLES (No Duplicate Entities)
-- --------------------------------------------------------------------

-- Organisations: logo support for PDF dossiers
ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- Project Objectives (Structured hierarchy: Goal -> Impact -> Outcome -> Output -> Activity)
CREATE TABLE IF NOT EXISTS public.project_objectives (
  id TEXT PRIMARY KEY DEFAULT 'obj_' || substring(uuid_generate_v4()::text, 1, 8),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  parent_objective_id TEXT REFERENCES public.project_objectives(id) ON DELETE SET NULL,
  level TEXT NOT NULL CHECK (level IN ('goal', 'impact', 'outcome', 'output', 'activity')),
  code TEXT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  responsible_user TEXT,
  order_index INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indicators: relational objective link, framework level, collection method & PIRS metadata
ALTER TABLE public.indicators
  ADD COLUMN IF NOT EXISTS objective_id TEXT,
  ADD COLUMN IF NOT EXISTS framework_level TEXT,
  ADD COLUMN IF NOT EXISTS collection_method TEXT,
  ADD COLUMN IF NOT EXISTS pirs_metadata JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_indicators_objective'
  ) THEN
    ALTER TABLE public.indicators
      ADD CONSTRAINT fk_indicators_objective
      FOREIGN KEY (objective_id) REFERENCES public.project_objectives(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Collection Forms: updated_at tracking
ALTER TABLE public.collection_forms
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Form Question <-> Indicator Links (Normalised relational mapping)
CREATE TABLE IF NOT EXISTS public.form_question_indicator_links (
  id TEXT PRIMARY KEY DEFAULT 'fqlink_' || substring(uuid_generate_v4()::text, 1, 8),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  form_id TEXT NOT NULL REFERENCES public.collection_forms(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  question_name TEXT NOT NULL,
  question_label TEXT NOT NULL,
  indicator_id TEXT NOT NULL REFERENCES public.indicators(id) ON DELETE CASCADE,
  aggregation_rule TEXT DEFAULT 'latest',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (form_id, question_id, indicator_id)
);

-- Form Submissions: external Kobo metadata, raw payload preservation & deduplication
ALTER TABLE public.form_submissions
  ADD COLUMN IF NOT EXISTS external_source TEXT DEFAULT 'native',
  ADD COLUMN IF NOT EXISTS external_submission_id TEXT,
  ADD COLUMN IF NOT EXISTS external_version_id TEXT,
  ADD COLUMN IF NOT EXISTS raw_payload JSONB,
  ADD COLUMN IF NOT EXISTS sync_conflict_status TEXT DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS external_modified_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_form_submissions_external_unique
  ON public.form_submissions (form_id, external_submission_id)
  WHERE external_submission_id IS NOT NULL;

-- Data Points: persisted submission traceability & source classification
ALTER TABLE public.data_points
  ADD COLUMN IF NOT EXISTS submission_id TEXT,
  ADD COLUMN IF NOT EXISTS kobo_submission_id TEXT,
  ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_data_points_submission'
  ) THEN
    ALTER TABLE public.data_points
      ADD CONSTRAINT fk_data_points_submission
      FOREIGN KEY (submission_id) REFERENCES public.form_submissions(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Evaluations & Reports: traceability & PDF confidentiality metadata
ALTER TABLE public.evaluations
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.meal_reports
  ADD COLUMN IF NOT EXISTS confidentiality_label TEXT DEFAULT 'INTERNAL USE ONLY',
  ADD COLUMN IF NOT EXISTS evaluation_ids TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- --------------------------------------------------------------------
-- 2. MEAL ACTIVITY TRACKER, DOCUMENT VERSIONING & DQA PERSISTENCE
-- --------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.meal_activities (
  id TEXT PRIMARY KEY DEFAULT 'act_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  indicator_id TEXT REFERENCES public.indicators(id) ON DELETE SET NULL,
  evaluation_id TEXT REFERENCES public.evaluations(id) ON DELETE SET NULL,
  objective_id TEXT REFERENCES public.project_objectives(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  activity_type TEXT NOT NULL DEFAULT 'monitoring', -- 'monitoring', 'data_collection', 'dqa', 'evaluation', 'reporting', 'learning'
  assigned_to_id TEXT,
  assigned_to_name TEXT NOT NULL DEFAULT 'Unassigned',
  start_date DATE NOT NULL,
  due_date DATE NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Critical')),
  status TEXT NOT NULL DEFAULT 'Not started' CHECK (status IN ('Not started', 'In progress', 'Completed', 'Delayed', 'Cancelled')),
  completion_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_meal_activities_org_due
  ON public.meal_activities (organisation_id, due_date);

CREATE TABLE IF NOT EXISTS public.document_versions (
  id TEXT PRIMARY KEY DEFAULT 'ver_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES public.projects(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (
    entity_type IN (
      'theory_of_change',
      'logical_framework',
      'results_chain',
      'indicator',
      'collection_form',
      'evaluation',
      'meal_report'
    )
  ),
  entity_id TEXT NOT NULL,
  version_number INT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  change_summary TEXT NOT NULL,
  snapshot_data JSONB NOT NULL,
  restored_from_version_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (entity_type, entity_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_document_versions_entity
  ON public.document_versions (entity_type, entity_id, version_number DESC);

CREATE TABLE IF NOT EXISTS public.data_quality_assessments (
  id TEXT PRIMARY KEY DEFAULT 'dqa_' || substring(uuid_generate_v4()::text, 1, 8),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  indicator_id TEXT REFERENCES public.indicators(id) ON DELETE SET NULL,
  data_point_id TEXT REFERENCES public.data_points(id) ON DELETE SET NULL,
  submission_id TEXT REFERENCES public.form_submissions(id) ON DELETE SET NULL,
  check_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('warning', 'error')),
  status TEXT NOT NULL DEFAULT 'flagged' CHECK (status IN ('flagged', 'corrected', 'approved', 'dismissed')),
  findings TEXT NOT NULL,
  resolution_notes TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- --------------------------------------------------------------------
-- 3. KOBOTOOLBOX INTEGRATION TABLES (Server-Side Credential Isolation)
-- --------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.kobo_connections (
  id TEXT PRIMARY KEY DEFAULT 'kobo_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  server_url TEXT NOT NULL,
  server_type TEXT NOT NULL DEFAULT 'global' CHECK (server_type IN ('global', 'eu', 'custom')),
  account_username TEXT,
  capabilities JSONB DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'error', 'disconnected')),
  last_tested_at TIMESTAMPTZ,
  last_error TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (organisation_id, server_url)
);

-- Strictly segregated server-only token store (NO client SELECT/INSERT/UPDATE/DELETE policies)
CREATE TABLE IF NOT EXISTS public.kobo_connection_secrets (
  connection_id TEXT PRIMARY KEY REFERENCES public.kobo_connections(id) ON DELETE CASCADE,
  encrypted_token TEXT NOT NULL,
  token_hint TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.kobo_project_links (
  id TEXT PRIMARY KEY DEFAULT 'kproj_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES public.kobo_connections(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  kobo_asset_uid TEXT NOT NULL,
  kobo_project_name TEXT NOT NULL,
  deployment_status TEXT DEFAULT 'draft',
  deployed_version_id TEXT,
  kobo_owner TEXT,
  last_synced_at TIMESTAMPTZ,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (organisation_id, kobo_asset_uid, project_id)
);

CREATE TABLE IF NOT EXISTS public.kobo_form_links (
  id TEXT PRIMARY KEY DEFAULT 'kform_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  form_id TEXT NOT NULL REFERENCES public.collection_forms(id) ON DELETE CASCADE,
  connection_id TEXT NOT NULL REFERENCES public.kobo_connections(id) ON DELETE CASCADE,
  kobo_asset_uid TEXT NOT NULL,
  kobo_version_id TEXT,
  deployed_version_number INT DEFAULT 0,
  deployment_status TEXT DEFAULT 'draft',
  enketo_url TEXT,
  kobocollect_server_url TEXT,
  sync_enabled BOOLEAN DEFAULT true,
  auto_sync_interval_minutes INT DEFAULT 0,
  webhook_uid TEXT,
  webhook_secret_hash TEXT,
  last_submission_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (form_id, kobo_asset_uid)
);

CREATE TABLE IF NOT EXISTS public.kobo_sync_logs (
  id TEXT PRIMARY KEY DEFAULT 'ksync_' || substring(uuid_generate_v4()::text, 1, 8),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  form_link_id TEXT REFERENCES public.kobo_form_links(id) ON DELETE CASCADE,
  sync_mode TEXT NOT NULL DEFAULT 'manual' CHECK (sync_mode IN ('manual', 'scheduled', 'webhook')),
  status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'partial', 'failed')),
  records_fetched INT DEFAULT 0,
  records_inserted INT DEFAULT 0,
  records_skipped_duplicate INT DEFAULT 0,
  conflicts_detected INT DEFAULT 0,
  http_status INT,
  error_message TEXT,
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- --------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY POLICIES ON ALL NEW TABLES
-- --------------------------------------------------------------------

DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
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
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    FOR pol IN
      SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
    END LOOP;
  END LOOP;
END $$;

-- project_objectives
CREATE POLICY "objectives_select" ON public.project_objectives
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "objectives_write" ON public.project_objectives
  FOR ALL TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  );

-- form_question_indicator_links
CREATE POLICY "fqlinks_select" ON public.form_question_indicator_links
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "fqlinks_write" ON public.form_question_indicator_links
  FOR ALL TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  );

-- meal_activities
CREATE POLICY "activities_select" ON public.meal_activities
  FOR SELECT TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    OR organisation_id = public.v2_current_user_org_id()
    OR public.v2_current_user_role() = 'platform_admin'
  );

CREATE POLICY "activities_insert" ON public.meal_activities
  FOR INSERT TO authenticated
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer')
  );

CREATE POLICY "activities_update" ON public.meal_activities
  FOR UPDATE TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND (
      assigned_to_id::text = auth.uid()::text
      OR public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
    )
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
  );

CREATE POLICY "activities_delete" ON public.meal_activities
  FOR DELETE TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  );

-- document_versions (append + read; restore creates a new version, no delete/overwrite)
CREATE POLICY "doc_versions_select" ON public.document_versions
  FOR SELECT TO authenticated
  USING (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id))
    OR organisation_id = public.v2_current_user_org_id()
    OR public.v2_current_user_role() = 'platform_admin'
  );

CREATE POLICY "doc_versions_insert" ON public.document_versions
  FOR INSERT TO authenticated
  WITH CHECK (
    (organisation_id = public.v2_current_user_org_id() OR public.v2_current_user_role() = 'platform_admin')
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer')
  );

-- data_quality_assessments
CREATE POLICY "dqa_select" ON public.data_quality_assessments
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "dqa_write" ON public.data_quality_assessments
  FOR ALL TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer')
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer')
  );

-- kobo_connections (metadata readable by org members; mutations by admins/MEAL leads or Edge Functions)
CREATE POLICY "kobo_conn_select" ON public.kobo_connections
  FOR SELECT TO authenticated
  USING (organisation_id = public.v2_current_user_org_id() OR public.v2_current_user_role() = 'platform_admin');

CREATE POLICY "kobo_conn_admin_write" ON public.kobo_connections
  FOR ALL TO authenticated
  USING (
    (organisation_id = public.v2_current_user_org_id() AND public.v2_current_user_role() IN ('org_admin', 'platform_admin'))
    OR public.v2_current_user_role() = 'platform_admin'
  )
  WITH CHECK (
    (organisation_id = public.v2_current_user_org_id() AND public.v2_current_user_role() IN ('org_admin', 'platform_admin'))
    OR public.v2_current_user_role() = 'platform_admin'
  );

-- kobo_connection_secrets: INTENTIONALLY NO CLIENT POLICIES (service_role only)

-- kobo_project_links
CREATE POLICY "kobo_proj_select" ON public.kobo_project_links
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "kobo_proj_write" ON public.kobo_project_links
  FOR ALL TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  );

-- kobo_form_links
CREATE POLICY "kobo_form_select" ON public.kobo_form_links
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "kobo_form_write" ON public.kobo_form_links
  FOR ALL TO authenticated
  USING (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  )
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager')
  );

-- kobo_sync_logs
CREATE POLICY "kobo_sync_logs_select" ON public.kobo_sync_logs
  FOR SELECT TO authenticated
  USING (public.v2_can_access_project(project_id));

CREATE POLICY "kobo_sync_logs_insert" ON public.kobo_sync_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.v2_can_access_project(project_id)
    AND public.v2_current_user_role() IN ('platform_admin', 'org_admin', 'meal_officer', 'project_manager', 'reviewer')
  );

-- --------------------------------------------------------------------
-- 5. SUPABASE STORAGE BUCKET FOR ORGANISATION LOGOS & EVALUATION FILES
-- --------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('meal-assets', 'meal-assets', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "meal_assets_public_read" ON storage.objects;
CREATE POLICY "meal_assets_public_read" ON storage.objects
  FOR SELECT
  USING (bucket_id = 'meal-assets');

DROP POLICY IF EXISTS "meal_assets_org_upload" ON storage.objects;
CREATE POLICY "meal_assets_org_upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'meal-assets'
    AND (storage.foldername(name))[1] = public.v2_current_user_org_id()
  );

DROP POLICY IF EXISTS "meal_assets_org_update" ON storage.objects;
CREATE POLICY "meal_assets_org_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'meal-assets'
    AND (storage.foldername(name))[1] = public.v2_current_user_org_id()
  );
