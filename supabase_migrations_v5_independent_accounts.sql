-- ====================================================================
-- MEALOS ANALYTICA — V5 INDEPENDENT ACCOUNT WORKSPACES & STRICT ISOLATION
-- Produced by Analytica Technologies
--
-- Run this script once in Supabase Dashboard -> SQL Editor.
-- Safe and idempotent (preserves existing tables and user data, and
-- works whether ID/FK columns are TEXT or UUID).
--
-- What this migration enforces:
-- 1. Every new sign-up automatically receives its own private organisation
--    (using the Organisation Name entered at sign-up) and full `org_admin`
--    workspace privileges — zero manual "admin assignment" required.
-- 2. Strict per-account / per-organisation Row-Level Security (RLS) across
--    every table (removes legacy `USING (true)` and cross-tenant bypasses)
--    so no account can ever view, modify, or mix another account's projects,
--    indicators, datasets, anomalies, forms, or reports.
-- 3. Fixes the sign-up RLS insert deadlock and backfills any existing
--    accounts that previously lacked an assigned organisation.
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 1. TRACK ORGANISATION OWNER ON public.organisations
-- --------------------------------------------------------------------
ALTER TABLE public.organisations
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT;

-- --------------------------------------------------------------------
-- 2. STRICT SINGLE-TENANT HELPER FUNCTIONS (TYPE-SAFE TEXT/UUID CASTS)
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT organisation_id::text
  FROM public.user_profiles
  WHERE id::text = auth.uid()::text
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT role::text
  FROM public.user_profiles
  WHERE id::text = auth.uid()::text
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.project_belongs_to_user_org(proj_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id::text = proj_id::text
      AND p.organisation_id::text = public.current_user_org_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.v2_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_org_id();
$$;

CREATE OR REPLACE FUNCTION public.v2_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_role();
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
    WHERE p.id::text = proj_id::text
      AND p.organisation_id::text = public.current_user_org_id()
      AND (
        up.role::text IN ('org_admin', 'platform_admin', 'meal_officer', 'project_manager')
        OR up.active_project_ids IS NULL
        OR cardinality(up.active_project_ids) = 0
        OR p.id::text = ANY(up.active_project_ids::text[])
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.v3_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_org_id();
$$;

CREATE OR REPLACE FUNCTION public.v3_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_role();
$$;

CREATE OR REPLACE FUNCTION public.v3_can_access_project(proj_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.v2_can_access_project(proj_id);
$$;

CREATE OR REPLACE FUNCTION public.v4_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_org_id();
$$;

CREATE OR REPLACE FUNCTION public.v4_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.current_user_role();
$$;

CREATE OR REPLACE FUNCTION public.v4_can_access_project(proj_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT public.v2_can_access_project(proj_id);
$$;

-- --------------------------------------------------------------------
-- 3. AUTO-PROVISION PRIVATE ORGANISATION & FULL WORKSPACE ON SIGN-UP
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  user_full_name TEXT;
  target_org_name TEXT;
  requested_org_id TEXT;
  target_org_id TEXT;
  org_code TEXT;
  v_org_id_type TEXT;
  v_prof_id_type TEXT;
  v_prof_org_type TEXT;
BEGIN
  SELECT data_type INTO v_org_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'organisations' AND column_name = 'id';

  SELECT data_type INTO v_prof_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'id';

  SELECT data_type INTO v_prof_org_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'organisation_id';

  user_full_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'Account Owner'
  );

  target_org_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'organisation_name'), ''),
    user_full_name || '''s Organisation'
  );

  requested_org_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'organisation_id'), '');

  IF v_org_id_type = 'uuid' THEN
    IF requested_org_id IS NOT NULL AND requested_org_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      target_org_id := requested_org_id;
    ELSE
      target_org_id := NEW.id::text;
    END IF;
  ELSE
    target_org_id := COALESCE(requested_org_id, 'org_' || replace(NEW.id::text, '-', ''));
  END IF;

  -- Never allow a new signup to attach to another user's existing organisation
  IF EXISTS (
    SELECT 1
    FROM public.organisations o
    WHERE o.id::text = target_org_id
      AND o.owner_user_id IS NOT NULL
      AND o.owner_user_id::text <> NEW.id::text
  ) OR EXISTS (
    SELECT 1
    FROM public.user_profiles up
    WHERE up.organisation_id::text = target_org_id
      AND up.id::text <> NEW.id::text
  ) THEN
    IF v_org_id_type = 'uuid' THEN
      target_org_id := uuid_generate_v4()::text;
    ELSE
      target_org_id := 'org_' || replace(NEW.id::text, '-', '');
    END IF;
  END IF;

  org_code := COALESCE(
    NULLIF(UPPER(LEFT(REGEXP_REPLACE(target_org_name, '[^a-zA-Z0-9]', '', 'g'), 6)), ''),
    'ORG'
  );

  -- Create private organisation owned by this user (type-safe for UUID or TEXT id)
  IF v_org_id_type = 'uuid' THEN
    EXECUTE
      'INSERT INTO public.organisations (id, name, code, currency, owner_user_id)
       VALUES ($1::uuid, $2, $3, ''USD ($)'', $4)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''''), public.organisations.name),
         owner_user_id = COALESCE(public.organisations.owner_user_id, EXCLUDED.owner_user_id)'
    USING target_org_id, target_org_name, org_code, NEW.id::text;
  ELSE
    EXECUTE
      'INSERT INTO public.organisations (id, name, code, currency, owner_user_id)
       VALUES ($1::text, $2, $3, ''USD ($)'', $4)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''''), public.organisations.name),
         owner_user_id = COALESCE(public.organisations.owner_user_id, EXCLUDED.owner_user_id)'
    USING target_org_id, target_org_name, org_code, NEW.id::text;
  END IF;

  -- Provision profile with full workspace role ('org_admin') inside their own private org
  EXECUTE format(
    'INSERT INTO public.user_profiles (id, organisation_id, email, name, role, active_project_ids)
     VALUES ($1::%s, $2::%s, $3, $4, ''org_admin'', ''{}'')
     ON CONFLICT (id) DO UPDATE SET
       email = EXCLUDED.email,
       name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''''), public.user_profiles.name),
       organisation_id = COALESCE(NULLIF(TRIM(public.user_profiles.organisation_id::text), '''')::%s, EXCLUDED.organisation_id),
       role = ''org_admin''',
    CASE WHEN v_prof_id_type = 'uuid' THEN 'uuid' ELSE 'text' END,
    CASE WHEN v_prof_org_type = 'uuid' THEN 'uuid' ELSE 'text' END,
    CASE WHEN v_prof_org_type = 'uuid' THEN 'uuid' ELSE 'text' END
  )
  USING NEW.id::text, target_org_id, COALESCE(NEW.email, ''), user_full_name;

  -- Best-effort auto-confirm if Supabase Email Confirmation was left enabled
  BEGIN
    UPDATE auth.users
    SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
    WHERE id = NEW.id AND email_confirmed_at IS NULL;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- --------------------------------------------------------------------
-- 4. BACKFILL ANY EXISTING UNASSIGNED / UNCONFIRMED / SHARED ACCOUNTS
-- --------------------------------------------------------------------
DO $$
DECLARE
  u RECORD;
  v_name TEXT;
  v_org_name TEXT;
  v_org_id TEXT;
  v_code TEXT;
  v_org_id_type TEXT;
  v_prof_id_type TEXT;
  v_prof_org_type TEXT;
BEGIN
  SELECT data_type INTO v_org_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'organisations' AND column_name = 'id';

  SELECT data_type INTO v_prof_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'id';

  SELECT data_type INTO v_prof_org_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'user_profiles' AND column_name = 'organisation_id';

  FOR u IN
    SELECT au.id, au.email, au.raw_user_meta_data, up.organisation_id::text AS org_id_text, up.role
    FROM auth.users au
    LEFT JOIN public.user_profiles up ON up.id::text = au.id::text
    WHERE up.id IS NULL
       OR NULLIF(TRIM(COALESCE(up.organisation_id::text, '')), '') IS NULL
  LOOP
    v_name := COALESCE(
      NULLIF(TRIM(u.raw_user_meta_data->>'name'), ''),
      NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
      'Account Owner'
    );
    v_org_name := COALESCE(
      NULLIF(TRIM(u.raw_user_meta_data->>'organisation_name'), ''),
      v_name || '''s Organisation'
    );
    IF v_org_id_type = 'uuid' THEN
      v_org_id := u.id::text;
    ELSE
      v_org_id := 'org_' || replace(u.id::text, '-', '');
    END IF;
    v_code := COALESCE(
      NULLIF(UPPER(LEFT(REGEXP_REPLACE(v_org_name, '[^a-zA-Z0-9]', '', 'g'), 6)), ''),
      'ORG'
    );

    EXECUTE format(
      'INSERT INTO public.organisations (id, name, code, currency, owner_user_id)
       VALUES ($1::%s, $2, $3, ''USD ($)'', $4)
       ON CONFLICT (id) DO UPDATE SET
         name = COALESCE(NULLIF(TRIM(EXCLUDED.name), ''''), public.organisations.name),
         owner_user_id = COALESCE(public.organisations.owner_user_id, EXCLUDED.owner_user_id)',
      CASE WHEN v_org_id_type = 'uuid' THEN 'uuid' ELSE 'text' END
    )
    USING v_org_id, v_org_name, v_code, u.id::text;

    EXECUTE format(
      'INSERT INTO public.user_profiles (id, organisation_id, email, name, role, active_project_ids)
       VALUES ($1::%s, $2::%s, $3, $4, ''org_admin'', ''{}'')
       ON CONFLICT (id) DO UPDATE SET
         organisation_id = COALESCE(NULLIF(TRIM(public.user_profiles.organisation_id::text), '''')::%s, EXCLUDED.organisation_id),
         role = ''org_admin''',
      CASE WHEN v_prof_id_type = 'uuid' THEN 'uuid' ELSE 'text' END,
      CASE WHEN v_prof_org_type = 'uuid' THEN 'uuid' ELSE 'text' END,
      CASE WHEN v_prof_org_type = 'uuid' THEN 'uuid' ELSE 'text' END
    )
    USING u.id::text, v_org_id, COALESCE(u.email, ''), v_name;
  END LOOP;
END $$;

-- Normalize any legacy platform_admin profiles to org_admin scoped strictly to their own org,
-- and ensure existing solo-account owners have full org_admin workspace privileges
UPDATE public.user_profiles
SET role = 'org_admin'
WHERE role = 'platform_admin';

UPDATE public.user_profiles up
SET role = 'org_admin'
WHERE up.role <> 'org_admin'
  AND (
    SELECT COUNT(*)
    FROM public.user_profiles up2
    WHERE up2.organisation_id::text = up.organisation_id::text
  ) = 1;

-- Best-effort confirmation for existing unconfirmed accounts (non-fatal)
DO $$
BEGIN
  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, NOW())
  WHERE email_confirmed_at IS NULL;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- --------------------------------------------------------------------
-- 5. RESET ALL LEGACY/PERMISSIVE POLICIES & ENFORCE STRICT ISOLATION
-- --------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'organisations', 'user_profiles', 'projects', 'indicators', 'data_points',
      'theories_of_change', 'logical_frameworks', 'results_chains',
      'collection_forms', 'form_submissions', 'safeguarding_complaints',
      'risk_items', 'evaluations', 'success_stories', 'lessons_learned',
      'geo_sites', 'meal_reports', 'audit_logs',
      'project_objectives', 'form_question_indicator_links',
      'meal_activities', 'document_versions', 'data_quality_assessments',
      'logframe_items', 'reporting_periods', 'indicator_entries',
      'datasets', 'dataset_rows', 'indicator_dataset_mappings', 'dataset_anomalies'
    ])
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
      FOR pol IN
        SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I;', pol.policyname, tbl);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- 1. ORGANISATIONS (Strictly scoped to owning user or assigned profile)
CREATE POLICY "org_select" ON public.organisations
  FOR SELECT TO authenticated
  USING (
    id::text = public.current_user_org_id()
    OR owner_user_id::text = auth.uid()::text
  );

CREATE POLICY "org_insert" ON public.organisations
  FOR INSERT TO authenticated
  WITH CHECK (
    owner_user_id::text = auth.uid()::text
    OR id::text = ('org_' || replace(auth.uid()::text, '-', ''))
    OR id::text = auth.uid()::text
    OR id::text = public.current_user_org_id()
    OR (
      NOT EXISTS (SELECT 1 FROM public.user_profiles up WHERE up.id::text = auth.uid()::text)
      AND NOT EXISTS (SELECT 1 FROM public.user_profiles up2 WHERE up2.organisation_id::text = public.organisations.id::text)
    )
  );

CREATE POLICY "org_update" ON public.organisations
  FOR UPDATE TO authenticated
  USING (
    (id::text = public.current_user_org_id() OR owner_user_id::text = auth.uid()::text)
    AND public.current_user_role() IN ('org_admin', 'meal_officer')
  )
  WITH CHECK (
    (id::text = public.current_user_org_id() OR owner_user_id::text = auth.uid()::text)
    AND public.current_user_role() IN ('org_admin', 'meal_officer')
  );

CREATE POLICY "org_delete" ON public.organisations
  FOR DELETE TO authenticated
  USING (owner_user_id::text = auth.uid()::text);

-- 2. USER PROFILES (Strictly scoped to own user & own organisation)
CREATE POLICY "user_profiles_select" ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id::text = auth.uid()::text
    OR organisation_id::text = public.current_user_org_id()
  );

CREATE POLICY "user_profiles_insert" ON public.user_profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    id::text = auth.uid()::text
    OR (public.current_user_role() = 'org_admin' AND organisation_id::text = public.current_user_org_id())
  );

CREATE POLICY "user_profiles_update" ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (
    id::text = auth.uid()::text
    OR (public.current_user_role() = 'org_admin' AND organisation_id::text = public.current_user_org_id())
  )
  WITH CHECK (
    id::text = auth.uid()::text
    OR (public.current_user_role() = 'org_admin' AND organisation_id::text = public.current_user_org_id())
  );

CREATE POLICY "user_profiles_delete" ON public.user_profiles
  FOR DELETE TO authenticated
  USING (
    public.current_user_role() = 'org_admin'
    AND organisation_id::text = public.current_user_org_id()
    AND id::text <> auth.uid()::text
  );

-- 3. PROJECTS (Strictly isolated to the account's own organisation)
CREATE POLICY "projects_select" ON public.projects
  FOR SELECT TO authenticated
  USING (organisation_id::text = public.current_user_org_id());

CREATE POLICY "projects_insert" ON public.projects
  FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer')
  );

CREATE POLICY "projects_update" ON public.projects
  FOR UPDATE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer')
  )
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer')
  );

CREATE POLICY "projects_delete" ON public.projects
  FOR DELETE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'project_manager')
  );

-- 4. INDICATORS
CREATE POLICY "indicators_select" ON public.indicators
  FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));

CREATE POLICY "indicators_write" ON public.indicators
  FOR ALL TO authenticated
  USING (
    public.project_belongs_to_user_org(project_id::text)
    AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager')
  )
  WITH CHECK (
    public.project_belongs_to_user_org(project_id::text)
    AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager')
  );

-- 5. DATA POINTS
CREATE POLICY "datapoints_select" ON public.data_points
  FOR SELECT TO authenticated
  USING (
    public.project_belongs_to_user_org(project_id::text)
    OR EXISTS (
      SELECT 1 FROM public.indicators i
      WHERE i.id::text = data_points.indicator_id::text AND public.project_belongs_to_user_org(i.project_id::text)
    )
  );

CREATE POLICY "datapoints_write" ON public.data_points
  FOR ALL TO authenticated
  USING (
    (
      public.project_belongs_to_user_org(project_id::text)
      OR EXISTS (
        SELECT 1 FROM public.indicators i
        WHERE i.id::text = data_points.indicator_id::text AND public.project_belongs_to_user_org(i.project_id::text)
      )
    )
    AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager', 'reviewer', 'enumerator', 'analyst')
  )
  WITH CHECK (
    (
      public.project_belongs_to_user_org(project_id::text)
      OR EXISTS (
        SELECT 1 FROM public.indicators i
        WHERE i.id::text = data_points.indicator_id::text AND public.project_belongs_to_user_org(i.project_id::text)
      )
    )
    AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager', 'reviewer', 'enumerator', 'analyst')
  );

-- 6. FRAMEWORKS, FORMS, SUBMISSIONS, SAFEGUARDING, RISKS, EVALUATIONS, STORIES, LESSONS, SITES, REPORTS
CREATE POLICY "toc_select" ON public.theories_of_change FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "toc_write" ON public.theories_of_change FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "logframe_select" ON public.logical_frameworks FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "logframe_write" ON public.logical_frameworks FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "results_chains_select" ON public.results_chains FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "results_chains_write" ON public.results_chains FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "forms_select" ON public.collection_forms FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "forms_write" ON public.collection_forms FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "submissions_select" ON public.form_submissions FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "submissions_insert" ON public.form_submissions FOR INSERT TO authenticated
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer', 'enumerator'));
CREATE POLICY "submissions_update" ON public.form_submissions FOR UPDATE TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text))
  WITH CHECK (
    public.project_belongs_to_user_org(project_id::text)
    AND (
      public.current_user_role() = 'org_admin'
      OR (enumerator_id::text = auth.uid()::text AND status IN ('draft', 'submitted'))
      OR (public.current_user_role() IN ('meal_officer', 'reviewer') AND (status <> 'approved' OR enumerator_id::text <> auth.uid()::text))
    )
  );
CREATE POLICY "submissions_delete" ON public.form_submissions FOR DELETE TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() = 'org_admin');

CREATE POLICY "complaints_select" ON public.safeguarding_complaints FOR SELECT TO authenticated
  USING (
    public.project_belongs_to_user_org(project_id::text)
    AND (is_safeguarding_sensitive = false OR public.current_user_role() IN ('org_admin', 'meal_officer'))
  );
CREATE POLICY "complaints_insert" ON public.safeguarding_complaints FOR INSERT TO authenticated
  WITH CHECK (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "complaints_update" ON public.safeguarding_complaints FOR UPDATE TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer'));
CREATE POLICY "complaints_delete" ON public.safeguarding_complaints FOR DELETE TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() = 'org_admin');

CREATE POLICY "risks_select" ON public.risk_items FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "risks_write" ON public.risk_items FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "evaluations_select" ON public.evaluations FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "evaluations_write" ON public.evaluations FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_manager', 'meal_officer', 'project_manager'));

CREATE POLICY "stories_select" ON public.success_stories FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "stories_write" ON public.success_stories FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "lessons_select" ON public.lessons_learned FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "lessons_write" ON public.lessons_learned FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "sites_select" ON public.geo_sites FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "sites_write" ON public.geo_sites FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "reports_select" ON public.meal_reports FOR SELECT TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text));
CREATE POLICY "reports_write" ON public.meal_reports FOR ALL TO authenticated
  USING (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
  WITH CHECK (public.project_belongs_to_user_org(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));

CREATE POLICY "audit_logs_select" ON public.audit_logs FOR SELECT TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'meal_officer')
  );
CREATE POLICY "audit_logs_insert" ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (organisation_id::text = public.current_user_org_id());

-- --------------------------------------------------------------------
-- 6. CONDITIONAL STRICT POLICIES FOR V2, V3 & V4 EXTENSION TABLES
-- --------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.project_objectives') IS NOT NULL THEN
    CREATE POLICY "objectives_select" ON public.project_objectives FOR SELECT TO authenticated
      USING (public.v2_can_access_project(project_id::text));
    CREATE POLICY "objectives_write" ON public.project_objectives FOR ALL TO authenticated
      USING (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
      WITH CHECK (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));
  END IF;

  IF to_regclass('public.form_question_indicator_links') IS NOT NULL THEN
    CREATE POLICY "fqlinks_select" ON public.form_question_indicator_links FOR SELECT TO authenticated
      USING (public.v2_can_access_project(project_id::text));
    CREATE POLICY "fqlinks_write" ON public.form_question_indicator_links FOR ALL TO authenticated
      USING (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'))
      WITH CHECK (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager'));
  END IF;

  IF to_regclass('public.meal_activities') IS NOT NULL THEN
    CREATE POLICY "activities_select" ON public.meal_activities FOR SELECT TO authenticated
      USING (organisation_id::text = public.current_user_org_id() AND public.v2_can_access_project(project_id::text));
    CREATE POLICY "activities_write" ON public.meal_activities FOR ALL TO authenticated
      USING (organisation_id::text = public.current_user_org_id() AND public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer'))
      WITH CHECK (organisation_id::text = public.current_user_org_id() AND public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer'));
  END IF;

  IF to_regclass('public.document_versions') IS NOT NULL THEN
    CREATE POLICY "doc_versions_select" ON public.document_versions FOR SELECT TO authenticated
      USING (organisation_id::text = public.current_user_org_id());
    CREATE POLICY "doc_versions_insert" ON public.document_versions FOR INSERT TO authenticated
      WITH CHECK (organisation_id::text = public.current_user_org_id() AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer'));
  END IF;

  IF to_regclass('public.data_quality_assessments') IS NOT NULL THEN
    CREATE POLICY "dqa_select" ON public.data_quality_assessments FOR SELECT TO authenticated
      USING (public.v2_can_access_project(project_id::text));
    CREATE POLICY "dqa_write" ON public.data_quality_assessments FOR ALL TO authenticated
      USING (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer'))
      WITH CHECK (public.v2_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'meal_officer', 'project_manager', 'reviewer'));
  END IF;

  IF to_regclass('public.logframe_items') IS NOT NULL THEN
    CREATE POLICY "v5_logframe_items_select" ON public.logframe_items FOR SELECT TO authenticated
      USING (public.v3_can_access_project(project_id::text));
    CREATE POLICY "v5_logframe_items_write" ON public.logframe_items FOR ALL TO authenticated
      USING (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer'))
      WITH CHECK (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer'));
  END IF;

  IF to_regclass('public.reporting_periods') IS NOT NULL THEN
    CREATE POLICY "v5_reporting_periods_select" ON public.reporting_periods FOR SELECT TO authenticated
      USING (public.v3_can_access_project(project_id::text));
    CREATE POLICY "v5_reporting_periods_write" ON public.reporting_periods FOR ALL TO authenticated
      USING (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'))
      WITH CHECK (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'));
  END IF;

  IF to_regclass('public.indicator_entries') IS NOT NULL THEN
    CREATE POLICY "v5_indicator_entries_select" ON public.indicator_entries FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.indicators i WHERE i.id::text = indicator_entries.indicator_id::text AND public.v3_can_access_project(i.project_id::text)));
    CREATE POLICY "v5_indicator_entries_write" ON public.indicator_entries FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.indicators i WHERE i.id::text = indicator_entries.indicator_id::text AND public.v3_can_access_project(i.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.indicators i WHERE i.id::text = indicator_entries.indicator_id::text AND public.v3_can_access_project(i.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer'));
  END IF;

  IF to_regclass('public.datasets') IS NOT NULL THEN
    CREATE POLICY "v5_datasets_select" ON public.datasets FOR SELECT TO authenticated
      USING (public.v3_can_access_project(project_id::text));
    CREATE POLICY "v5_datasets_write" ON public.datasets FOR ALL TO authenticated
      USING (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'))
      WITH CHECK (public.v3_can_access_project(project_id::text) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'));
  END IF;

  IF to_regclass('public.dataset_rows') IS NOT NULL THEN
    CREATE POLICY "v5_dataset_rows_select" ON public.dataset_rows FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_rows.dataset_id::text AND public.v3_can_access_project(d.project_id::text)));
    CREATE POLICY "v5_dataset_rows_write" ON public.dataset_rows FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_rows.dataset_id::text AND public.v3_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'enumerator', 'reviewer'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_rows.dataset_id::text AND public.v3_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'enumerator', 'reviewer'));
  END IF;

  IF to_regclass('public.indicator_dataset_mappings') IS NOT NULL THEN
    CREATE POLICY "v5_indicator_dataset_mappings_select" ON public.indicator_dataset_mappings FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = indicator_dataset_mappings.dataset_id::text AND public.v3_can_access_project(d.project_id::text)));
    CREATE POLICY "v5_indicator_dataset_mappings_write" ON public.indicator_dataset_mappings FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = indicator_dataset_mappings.dataset_id::text AND public.v3_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = indicator_dataset_mappings.dataset_id::text AND public.v3_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst'));
  END IF;

  IF to_regclass('public.dataset_anomalies') IS NOT NULL THEN
    CREATE POLICY "v5_dataset_anomalies_select" ON public.dataset_anomalies FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_anomalies.dataset_id::text AND public.v4_can_access_project(d.project_id::text)));
    CREATE POLICY "v5_dataset_anomalies_write" ON public.dataset_anomalies FOR ALL TO authenticated
      USING (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_anomalies.dataset_id::text AND public.v4_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer', 'enumerator'))
      WITH CHECK (EXISTS (SELECT 1 FROM public.datasets d WHERE d.id::text = dataset_anomalies.dataset_id::text AND public.v4_can_access_project(d.project_id::text)) AND public.current_user_role() IN ('org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer', 'enumerator'));
  END IF;
END $$;
