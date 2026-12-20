-- ============================================================================
-- MEALOS ANALYTICA — MIGRATION V8: DONOR METADATA & OFFLINE DELTA SYNC FIELDS
-- Safe & idempotent: uses ADD COLUMN IF NOT EXISTS and guarded triggers.
-- Run in Supabase SQL Editor (Dashboard > SQL Editor).
-- ============================================================================

-- 1. Complete Project & Donor Metadata on public.projects
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS donor_name TEXT,
  ADD COLUMN IF NOT EXISTS grant_code TEXT,
  ADD COLUMN IF NOT EXISTS funding_amount NUMERIC,
  ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD ($)',
  ADD COLUMN IF NOT EXISTS target_location TEXT,
  ADD COLUMN IF NOT EXISTS implementing_org TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Backfill target_location / funding_amount from legacy columns where empty
UPDATE public.projects
SET
  target_location = COALESCE(target_location, location),
  funding_amount = COALESCE(funding_amount, budget)
WHERE (target_location IS NULL AND location IS NOT NULL)
   OR (funding_amount IS NULL AND budget IS NOT NULL);

-- 2. Guarantee updated_at exists on all delta-synced tables
ALTER TABLE public.indicators
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.data_points
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.success_stories
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.lessons_learned
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.meal_reports
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.theories_of_change
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.logical_frameworks
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.results_chains
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

ALTER TABLE public.form_submissions
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Guard optional tables added in V6/V3 if present
DO $$
BEGIN
  IF to_regclass('public.questionnaires') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.questionnaires ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.submission_flags') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.submission_flags ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.logframe_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.logframe_items ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.reporting_periods') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.reporting_periods ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.indicator_entries') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.indicator_entries ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.datasets') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.datasets ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
  IF to_regclass('public.dataset_rows') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.dataset_rows ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()';
  END IF;
END $$;

-- 3. Automatic updated_at trigger for delta-pull synchronization
CREATE OR REPLACE FUNCTION public.mealos_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'projects',
    'indicators',
    'data_points',
    'success_stories',
    'lessons_learned',
    'meal_reports',
    'theories_of_change',
    'logical_frameworks',
    'results_chains',
    'questionnaires',
    'form_submissions',
    'submission_flags',
    'logframe_items',
    'reporting_periods',
    'indicator_entries',
    'datasets',
    'dataset_rows'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_set_updated_at ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE TRIGGER trg_%I_set_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mealos_set_updated_at()',
        tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- 4. Helpful indexes for fast incremental delta pulls
CREATE INDEX IF NOT EXISTS idx_projects_org_updated_at ON public.projects (organisation_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_indicators_project_updated_at ON public.indicators (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_data_points_project_updated_at ON public.data_points (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_success_stories_project_updated_at ON public.success_stories (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_lessons_learned_project_updated_at ON public.lessons_learned (project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_meal_reports_project_updated_at ON public.meal_reports (project_id, updated_at DESC);
