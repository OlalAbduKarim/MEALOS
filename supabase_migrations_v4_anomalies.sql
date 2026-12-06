-- ====================================================================
-- MEAL INSIGHTS OS — V4 DATASET ANOMALIES & PERIOD DEVIATION RPC
-- Safe, idempotent migration to run on top of V3 schema in Supabase SQL Editor.
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 0. SELF-CONTAINED PROJECT ACCESS HELPERS FOR V4 POLICIES
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.v4_current_user_org_id()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT organisation_id FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v4_current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT role FROM public.user_profiles WHERE id::text = auth.uid()::text LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.v4_can_access_project(proj_id TEXT)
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
        public.v4_current_user_role() = 'platform_admin'
        OR (
          p.organisation_id = public.v4_current_user_org_id()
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
-- 1. DATASET ANOMALIES TABLE
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.dataset_anomalies (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  dataset_id UUID NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  row_id UUID REFERENCES public.dataset_rows(id) ON DELETE CASCADE,
  column_key TEXT NOT NULL DEFAULT '',
  anomaly_type TEXT NOT NULL CHECK (
    anomaly_type IN (
      'outlier_mild',
      'outlier_extreme',
      'type_mismatch',
      'missing_spike',
      'duplicate_row'
    )
  ),
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'verified_ignored', 'resolved')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dataset_anomalies_dataset_status
  ON public.dataset_anomalies(dataset_id, status);

CREATE INDEX IF NOT EXISTS idx_dataset_anomalies_row
  ON public.dataset_anomalies(row_id);

CREATE INDEX IF NOT EXISTS idx_dataset_anomalies_lookup
  ON public.dataset_anomalies(dataset_id, row_id, column_key, anomaly_type);

-- --------------------------------------------------------------------
-- 2. ROW LEVEL SECURITY SCOPED TO AUTHORIZED PROJECT ACCESS
-- --------------------------------------------------------------------
ALTER TABLE public.dataset_anomalies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "v4_dataset_anomalies_select" ON public.dataset_anomalies;
CREATE POLICY "v4_dataset_anomalies_select" ON public.dataset_anomalies
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.datasets d
      WHERE d.id = dataset_anomalies.dataset_id
        AND public.v4_can_access_project(d.project_id)
    )
  );

DROP POLICY IF EXISTS "v4_dataset_anomalies_write" ON public.dataset_anomalies;
CREATE POLICY "v4_dataset_anomalies_write" ON public.dataset_anomalies
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.datasets d
      WHERE d.id = dataset_anomalies.dataset_id
        AND public.v4_can_access_project(d.project_id)
    )
    AND public.v4_current_user_role() IN (
      'platform_admin',
      'org_admin',
      'project_manager',
      'meal_officer',
      'analyst',
      'reviewer',
      'enumerator'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.datasets d
      WHERE d.id = dataset_anomalies.dataset_id
        AND public.v4_can_access_project(d.project_id)
    )
    AND public.v4_current_user_role() IN (
      'platform_admin',
      'org_admin',
      'project_manager',
      'meal_officer',
      'analyst',
      'reviewer',
      'enumerator'
    )
  );

-- --------------------------------------------------------------------
-- 3. PERIOD-OVER-PERIOD INDICATOR ANOMALY CHECK RPC (±50% DEVIATION)
-- --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_indicator_entry_period_anomaly(
  p_indicator_id TEXT,
  p_reporting_period_id UUID,
  p_actual_value NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id TEXT;
  v_curr_sort INTEGER;
  v_curr_start DATE;
  v_curr_created TIMESTAMPTZ;
  v_curr_name TEXT;
  v_prev_name TEXT;
  v_prev_value NUMERIC;
  v_pct_change NUMERIC;
BEGIN
  IF p_actual_value IS NULL THEN
    RETURN jsonb_build_object('flagged', false);
  END IF;

  SELECT i.project_id INTO v_project_id
  FROM public.indicators i
  WHERE i.id = p_indicator_id
  LIMIT 1;

  IF v_project_id IS NULL OR NOT public.v4_can_access_project(v_project_id) THEN
    RETURN jsonb_build_object('flagged', false);
  END IF;

  SELECT rp.sort_order, rp.start_date, rp.created_at, rp.name
  INTO v_curr_sort, v_curr_start, v_curr_created, v_curr_name
  FROM public.reporting_periods rp
  WHERE rp.id = p_reporting_period_id
    AND rp.project_id = v_project_id
  LIMIT 1;

  IF v_curr_name IS NULL THEN
    RETURN jsonb_build_object('flagged', false);
  END IF;

  SELECT rp.name, ie.actual_value
  INTO v_prev_name, v_prev_value
  FROM public.reporting_periods rp
  JOIN public.indicator_entries ie
    ON ie.reporting_period_id = rp.id
   AND ie.indicator_id = p_indicator_id
  WHERE rp.project_id = v_project_id
    AND rp.id <> p_reporting_period_id
    AND ie.actual_value IS NOT NULL
    AND (
      rp.sort_order < v_curr_sort
      OR (rp.sort_order = v_curr_sort AND rp.start_date IS NOT NULL AND v_curr_start IS NOT NULL AND rp.start_date < v_curr_start)
      OR (rp.sort_order = v_curr_sort AND rp.created_at < v_curr_created)
    )
  ORDER BY rp.sort_order DESC, rp.start_date DESC NULLS LAST, rp.created_at DESC
  LIMIT 1;

  IF v_prev_value IS NULL OR v_prev_value = 0 THEN
    RETURN jsonb_build_object('flagged', false);
  END IF;

  v_pct_change := ((p_actual_value - v_prev_value) / ABS(v_prev_value)) * 100.0;

  IF ABS(v_pct_change) > 50.0 THEN
    RETURN jsonb_build_object(
      'flagged', true,
      'previous_period_name', v_prev_name,
      'previous_value', v_prev_value,
      'current_value', p_actual_value,
      'percent_change', ROUND(v_pct_change, 2),
      'message', format(
        '%s value (%s) deviates by %s%% from previous period %s (%s).',
        v_curr_name,
        p_actual_value::text,
        CASE WHEN v_pct_change > 0 THEN '+' || ROUND(v_pct_change, 1)::text ELSE ROUND(v_pct_change, 1)::text END,
        v_prev_name,
        v_prev_value::text
      )
    );
  END IF;

  RETURN jsonb_build_object('flagged', false);
END;
$$;
