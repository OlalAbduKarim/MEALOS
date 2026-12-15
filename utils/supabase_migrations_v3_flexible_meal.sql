-- ====================================================================
-- MEAL INSIGHTS OS — V3 FLEXIBLE WORKSPACE, PERIOD TRACKING & DATASETS
-- Run this script in the Supabase SQL Editor (Dashboard > SQL Editor)
-- Safe to run on top of existing supabase_schema.sql and least_privilege_rls.sql
-- (Idempotent & conflict-free: preserves all existing tables and data)
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 0. SELF-CONTAINED V3 ACCESS HELPERS (Zero name/parameter collisions)
-- Uses distinct v3_* names so existing DB functions & policies are untouched.
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.v3_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT organisation_id FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v3_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT role FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v3_can_access_project(proj_id TEXT)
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
        public.v3_current_user_role() = 'platform_admin'
        OR (
          p.organisation_id = public.v3_current_user_org_id()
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
-- 1. FLEXIBLE THEORY OF CHANGE CANVAS ON PROJECTS
-- --------------------------------------------------------------------
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS toc_graph JSONB DEFAULT '{"nodes": [], "edges": []}'::jsonb;

-- --------------------------------------------------------------------
-- 2. DYNAMIC, UNLIMITED RECURSIVE LOGFRAME HIERARCHY
-- Note: projects.id is TEXT in existing schema, so project_id FK is TEXT.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.logframe_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.logframe_items(id) ON DELETE CASCADE,
  level_type TEXT NOT NULL DEFAULT 'outcome',
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  assumptions TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_logframe_items_project ON public.logframe_items(project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_logframe_items_parent ON public.logframe_items(parent_id);

-- --------------------------------------------------------------------
-- 3. EXTEND INDICATORS FOR LOGFRAME LINKING & CALCULATION MODES
-- Preserves existing unit_of_measure & directionality columns cleanly.
-- --------------------------------------------------------------------
ALTER TABLE public.indicators
  ADD COLUMN IF NOT EXISTS logframe_item_id UUID REFERENCES public.logframe_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS calculation_mode TEXT DEFAULT 'manual_aggregate',
  ADD COLUMN IF NOT EXISTS unit TEXT,
  ADD COLUMN IF NOT EXISTS direction TEXT;

UPDATE public.indicators
SET calculation_mode = 'dataset_aggregate'
WHERE calculation_mode = 'dataset_pre_post';

ALTER TABLE public.indicators
  DROP CONSTRAINT IF EXISTS chk_indicators_calculation_mode;

ALTER TABLE public.indicators
  ADD CONSTRAINT chk_indicators_calculation_mode
  CHECK (calculation_mode IN ('manual_aggregate', 'dataset_aggregate'));

UPDATE public.indicators
SET
  unit = COALESCE(unit, unit_of_measure),
  direction = COALESCE(
    direction,
    CASE
      WHEN directionality = 'lower_is_better' THEN 'decrease'
      WHEN directionality = 'target_range' THEN 'maintain'
      ELSE 'increase'
    END
  )
WHERE unit IS NULL OR direction IS NULL;

CREATE INDEX IF NOT EXISTS idx_indicators_logframe_item ON public.indicators(logframe_item_id);

-- --------------------------------------------------------------------
-- 4. REPORTING PERIODS & AGGREGATE INDICATOR ENTRIES (Q1 vs Q2)
-- Note: indicators.id and projects.id are TEXT in existing schema.
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reporting_periods (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_date DATE,
  end_date DATE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reporting_periods_project ON public.reporting_periods(project_id, sort_order);

CREATE TABLE IF NOT EXISTS public.indicator_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  indicator_id TEXT NOT NULL REFERENCES public.indicators(id) ON DELETE CASCADE,
  reporting_period_id UUID NOT NULL REFERENCES public.reporting_periods(id) ON DELETE CASCADE,
  actual_value NUMERIC,
  status TEXT NOT NULL DEFAULT 'on_track' CHECK (status IN ('on_track', 'at_risk', 'achieved', 'pivoted_stopped')),
  qualitative_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (indicator_id, reporting_period_id)
);

CREATE INDEX IF NOT EXISTS idx_indicator_entries_indicator ON public.indicator_entries(indicator_id);
CREATE INDEX IF NOT EXISTS idx_indicator_entries_period ON public.indicator_entries(reporting_period_id);

-- --------------------------------------------------------------------
-- 5. FLEXIBLE ROW-LEVEL DATASETS, ROWS & INDICATOR MAPPINGS
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.datasets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'csv_upload', 'google_sheets')),
  columns_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_datasets_project ON public.datasets(project_id);

CREATE TABLE IF NOT EXISTS public.dataset_rows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  reporting_period_id UUID REFERENCES public.reporting_periods(id) ON DELETE SET NULL,
  row_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dataset_rows_dataset ON public.dataset_rows(dataset_id);
CREATE INDEX IF NOT EXISTS idx_dataset_rows_period ON public.dataset_rows(reporting_period_id);

CREATE TABLE IF NOT EXISTS public.indicator_dataset_mappings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  indicator_id TEXT NOT NULL REFERENCES public.indicators(id) ON DELETE CASCADE,
  dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (indicator_id, dataset_id)
);

CREATE INDEX IF NOT EXISTS idx_indicator_dataset_mappings_indicator ON public.indicator_dataset_mappings(indicator_id);
CREATE INDEX IF NOT EXISTS idx_indicator_dataset_mappings_dataset ON public.indicator_dataset_mappings(dataset_id);

-- --------------------------------------------------------------------
-- 6. ROW LEVEL SECURITY (STRICT ORGANISATION & PROJECT SCOPING)
-- --------------------------------------------------------------------
ALTER TABLE public.logframe_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reporting_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indicator_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dataset_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indicator_dataset_mappings ENABLE ROW LEVEL SECURITY;

-- logframe_items
DROP POLICY IF EXISTS "v3_logframe_items_select" ON public.logframe_items;
CREATE POLICY "v3_logframe_items_select" ON public.logframe_items
  FOR SELECT TO authenticated
  USING (public.v3_can_access_project(project_id));

DROP POLICY IF EXISTS "v3_logframe_items_write" ON public.logframe_items;
CREATE POLICY "v3_logframe_items_write" ON public.logframe_items
  FOR ALL TO authenticated
  USING (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer')
  )
  WITH CHECK (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer')
  );

-- reporting_periods
DROP POLICY IF EXISTS "v3_reporting_periods_select" ON public.reporting_periods;
CREATE POLICY "v3_reporting_periods_select" ON public.reporting_periods
  FOR SELECT TO authenticated
  USING (public.v3_can_access_project(project_id));

DROP POLICY IF EXISTS "v3_reporting_periods_write" ON public.reporting_periods;
CREATE POLICY "v3_reporting_periods_write" ON public.reporting_periods
  FOR ALL TO authenticated
  USING (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  )
  WITH CHECK (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  );

-- indicator_entries (scoped via parent indicator's project_id)
DROP POLICY IF EXISTS "v3_indicator_entries_select" ON public.indicator_entries;
CREATE POLICY "v3_indicator_entries_select" ON public.indicator_entries
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.indicators i
      WHERE i.id = indicator_entries.indicator_id
        AND public.v3_can_access_project(i.project_id)
    )
  );

DROP POLICY IF EXISTS "v3_indicator_entries_write" ON public.indicator_entries;
CREATE POLICY "v3_indicator_entries_write" ON public.indicator_entries
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.indicators i
      WHERE i.id = indicator_entries.indicator_id
        AND public.v3_can_access_project(i.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.indicators i
      WHERE i.id = indicator_entries.indicator_id
        AND public.v3_can_access_project(i.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst', 'reviewer')
  );

-- datasets
DROP POLICY IF EXISTS "v3_datasets_select" ON public.datasets;
CREATE POLICY "v3_datasets_select" ON public.datasets
  FOR SELECT TO authenticated
  USING (public.v3_can_access_project(project_id));

DROP POLICY IF EXISTS "v3_datasets_write" ON public.datasets;
CREATE POLICY "v3_datasets_write" ON public.datasets
  FOR ALL TO authenticated
  USING (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  )
  WITH CHECK (
    public.v3_can_access_project(project_id)
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  );

-- dataset_rows (scoped via parent dataset's project_id)
DROP POLICY IF EXISTS "v3_dataset_rows_select" ON public.dataset_rows;
CREATE POLICY "v3_dataset_rows_select" ON public.dataset_rows
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = dataset_rows.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
  );

DROP POLICY IF EXISTS "v3_dataset_rows_write" ON public.dataset_rows;
CREATE POLICY "v3_dataset_rows_write" ON public.dataset_rows
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = dataset_rows.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst', 'enumerator', 'reviewer')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = dataset_rows.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst', 'enumerator', 'reviewer')
  );

-- indicator_dataset_mappings (scoped via parent dataset & indicator)
DROP POLICY IF EXISTS "v3_indicator_dataset_mappings_select" ON public.indicator_dataset_mappings;
CREATE POLICY "v3_indicator_dataset_mappings_select" ON public.indicator_dataset_mappings
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = indicator_dataset_mappings.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
  );

DROP POLICY IF EXISTS "v3_indicator_dataset_mappings_write" ON public.indicator_dataset_mappings;
CREATE POLICY "v3_indicator_dataset_mappings_write" ON public.indicator_dataset_mappings
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = indicator_dataset_mappings.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.id = indicator_dataset_mappings.dataset_id
        AND public.v3_can_access_project(d.project_id)
    )
    AND public.v3_current_user_role() IN ('platform_admin', 'org_admin', 'project_manager', 'meal_officer', 'analyst')
  );
