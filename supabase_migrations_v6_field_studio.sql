-- ====================================================================
-- MEALOS ANALYTICA — V6 FIELD DATA COLLECTION, QUESTIONNAIRE STUDIO & MULTIMEDIA STORIES
-- Produced by Analytica Technologies
--
-- Run this script once in Supabase Dashboard -> SQL Editor AFTER v5.
-- Safe and idempotent across both fresh and existing databases (uses
-- explicit ::text casts and detects text vs uuid primary key types).
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 1. PRIVATE STORAGE BUCKET FOR FIELD MEDIA (PHOTOS & AUDIO)
--    Path convention: {org_id}/{project_id}/{record_id}/{filename}
-- --------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'field-media',
  'field-media',
  false,
  52428800, -- 50 MB max per object
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/ogg',
    'audio/wav',
    'video/webm'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS policies scoped strictly to authenticated user's organisation folder
DROP POLICY IF EXISTS "field_media_org_select" ON storage.objects;
DROP POLICY IF EXISTS "field_media_org_insert" ON storage.objects;
DROP POLICY IF EXISTS "field_media_org_update" ON storage.objects;
DROP POLICY IF EXISTS "field_media_org_delete" ON storage.objects;

CREATE POLICY "field_media_org_select"
  ON storage.objects
  FOR SELECT
  USING (
    bucket_id = 'field-media'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1]::text = public.current_user_org_id()::text
  );

CREATE POLICY "field_media_org_insert"
  ON storage.objects
  FOR INSERT
  WITH CHECK (
    bucket_id = 'field-media'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1]::text = public.current_user_org_id()::text
  );

CREATE POLICY "field_media_org_update"
  ON storage.objects
  FOR UPDATE
  USING (
    bucket_id = 'field-media'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1]::text = public.current_user_org_id()::text
  )
  WITH CHECK (
    bucket_id = 'field-media'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1]::text = public.current_user_org_id()::text
  );

CREATE POLICY "field_media_org_delete"
  ON storage.objects
  FOR DELETE
  USING (
    bucket_id = 'field-media'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1]::text = public.current_user_org_id()::text
  );

-- --------------------------------------------------------------------
-- 2. QUESTIONNAIRES TABLE (Studio Form Schemas & Quality Settings)
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.questionnaires (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id TEXT NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  schema JSONB NOT NULL DEFAULT '{"sections":[]}'::jsonb,
  settings JSONB NOT NULL DEFAULT '{"capture_gps":true,"min_expected_seconds_per_question":4,"flag_odd_hours":true,"allow_duplicate_gps":false,"odd_hours_start":23,"odd_hours_end":5,"gps_low_accuracy_threshold_meters":50,"gps_cluster_radius_meters":15,"gps_cluster_window_minutes":10}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_questionnaires_project_id ON public.questionnaires(project_id);
CREATE INDEX IF NOT EXISTS idx_questionnaires_status ON public.questionnaires(status);

-- --------------------------------------------------------------------
-- 3. FORM SUBMISSIONS TABLE (Extend existing table cleanly & idempotently)
-- --------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'form_submissions' AND column_name = 'form_id'
  ) THEN
    ALTER TABLE public.form_submissions ALTER COLUMN form_id DROP NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'form_submissions' AND column_name = 'enumerator_id'
  ) THEN
    ALTER TABLE public.form_submissions ALTER COLUMN enumerator_id DROP NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'form_submissions' AND column_name = 'enumerator_name'
  ) THEN
    ALTER TABLE public.form_submissions ALTER COLUMN enumerator_name DROP NOT NULL;
  END IF;
END $$;

ALTER TABLE public.form_submissions
  ADD COLUMN IF NOT EXISTS questionnaire_id UUID REFERENCES public.questionnaires(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS submitted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS collector_name TEXT DEFAULT 'Field Collector',
  ADD COLUMN IF NOT EXISTS answers JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS duration_seconds INTEGER,
  ADD COLUMN IF NOT EXISTS gps_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS collected_offline BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS terminated_early BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS termination_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'form_submissions_review_status_check'
  ) THEN
    ALTER TABLE public.form_submissions
      ADD CONSTRAINT form_submissions_review_status_check
      CHECK (review_status IN ('pending', 'approved', 'flagged', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_form_submissions_questionnaire_id ON public.form_submissions(questionnaire_id);
CREATE INDEX IF NOT EXISTS idx_form_submissions_review_status ON public.form_submissions(review_status);
CREATE INDEX IF NOT EXISTS idx_form_submissions_submitted_at ON public.form_submissions(submitted_at DESC);

-- --------------------------------------------------------------------
-- 4. SUBMISSION FLAGS TABLE (Automated Quality & Fraud Signals)
-- --------------------------------------------------------------------
DO $$
DECLARE
  sub_id_type TEXT;
BEGIN
  SELECT data_type INTO sub_id_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'form_submissions' AND column_name = 'id';

  IF sub_id_type = 'uuid' THEN
    CREATE TABLE IF NOT EXISTS public.submission_flags (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      submission_id UUID NOT NULL REFERENCES public.form_submissions(id) ON DELETE CASCADE,
      flag_type TEXT NOT NULL CHECK (flag_type IN ('TOO_FAST', 'GPS_MISSING', 'GPS_LOW_ACCURACY', 'GPS_DUPLICATE_CLUSTER', 'ODD_HOURS', 'STRAIGHT_LINING')),
      severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
      message TEXT NOT NULL,
      resolved BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  ELSE
    CREATE TABLE IF NOT EXISTS public.submission_flags (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      submission_id TEXT NOT NULL REFERENCES public.form_submissions(id) ON DELETE CASCADE,
      flag_type TEXT NOT NULL CHECK (flag_type IN ('TOO_FAST', 'GPS_MISSING', 'GPS_LOW_ACCURACY', 'GPS_DUPLICATE_CLUSTER', 'ODD_HOURS', 'STRAIGHT_LINING')),
      severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
      message TEXT NOT NULL,
      resolved BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_submission_flags_submission_id ON public.submission_flags(submission_id);
CREATE INDEX IF NOT EXISTS idx_submission_flags_resolved ON public.submission_flags(resolved);

-- --------------------------------------------------------------------
-- 5. SUCCESS STORIES TABLE (Multimedia Audio/Photo & GPS Extensions)
-- --------------------------------------------------------------------
ALTER TABLE public.success_stories
  ADD COLUMN IF NOT EXISTS story_text TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS narrator_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS location_name TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS gps_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS gps_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS audio_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS linked_submission_id TEXT,
  ADD COLUMN IF NOT EXISTS captured_at TIMESTAMPTZ DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- Backfill story_text from narrative where empty
UPDATE public.success_stories
SET story_text = COALESCE(NULLIF(story_text, ''), narrative, '')
WHERE story_text IS NULL OR story_text = '';

-- --------------------------------------------------------------------
-- 6. STRICT ROW-LEVEL SECURITY (RLS) WITH EXPLICIT ::text CASTS
-- --------------------------------------------------------------------
ALTER TABLE public.questionnaires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.form_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.success_stories ENABLE ROW LEVEL SECURITY;

-- Questionnaires Policies
DROP POLICY IF EXISTS "questionnaires_org_select" ON public.questionnaires;
DROP POLICY IF EXISTS "questionnaires_org_insert" ON public.questionnaires;
DROP POLICY IF EXISTS "questionnaires_org_update" ON public.questionnaires;
DROP POLICY IF EXISTS "questionnaires_org_delete" ON public.questionnaires;

CREATE POLICY "questionnaires_org_select"
  ON public.questionnaires
  FOR SELECT
  USING (public.v2_can_access_project(project_id::text));

CREATE POLICY "questionnaires_org_insert"
  ON public.questionnaires
  FOR INSERT
  WITH CHECK (public.v2_can_access_project(project_id::text));

CREATE POLICY "questionnaires_org_update"
  ON public.questionnaires
  FOR UPDATE
  USING (public.v2_can_access_project(project_id::text))
  WITH CHECK (public.v2_can_access_project(project_id::text));

CREATE POLICY "questionnaires_org_delete"
  ON public.questionnaires
  FOR DELETE
  USING (public.v2_can_access_project(project_id::text));

-- Form Submissions Policies (supports both project_id and questionnaire->project_id)
DROP POLICY IF EXISTS "v5_form_submissions_access" ON public.form_submissions;
DROP POLICY IF EXISTS "v6_form_submissions_select" ON public.form_submissions;
DROP POLICY IF EXISTS "v6_form_submissions_insert" ON public.form_submissions;
DROP POLICY IF EXISTS "v6_form_submissions_update" ON public.form_submissions;
DROP POLICY IF EXISTS "v6_form_submissions_delete" ON public.form_submissions;

CREATE POLICY "v6_form_submissions_select"
  ON public.form_submissions
  FOR SELECT
  USING (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id::text))
    OR EXISTS (
      SELECT 1 FROM public.questionnaires q
      WHERE q.id::text = form_submissions.questionnaire_id::text
        AND public.v2_can_access_project(q.project_id::text)
    )
  );

CREATE POLICY "v6_form_submissions_insert"
  ON public.form_submissions
  FOR INSERT
  WITH CHECK (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id::text))
    OR EXISTS (
      SELECT 1 FROM public.questionnaires q
      WHERE q.id::text = form_submissions.questionnaire_id::text
        AND public.v2_can_access_project(q.project_id::text)
    )
  );

CREATE POLICY "v6_form_submissions_update"
  ON public.form_submissions
  FOR UPDATE
  USING (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id::text))
    OR EXISTS (
      SELECT 1 FROM public.questionnaires q
      WHERE q.id::text = form_submissions.questionnaire_id::text
        AND public.v2_can_access_project(q.project_id::text)
    )
  )
  WITH CHECK (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id::text))
    OR EXISTS (
      SELECT 1 FROM public.questionnaires q
      WHERE q.id::text = form_submissions.questionnaire_id::text
        AND public.v2_can_access_project(q.project_id::text)
    )
  );

CREATE POLICY "v6_form_submissions_delete"
  ON public.form_submissions
  FOR DELETE
  USING (
    (project_id IS NOT NULL AND public.v2_can_access_project(project_id::text))
    OR EXISTS (
      SELECT 1 FROM public.questionnaires q
      WHERE q.id::text = form_submissions.questionnaire_id::text
        AND public.v2_can_access_project(q.project_id::text)
    )
  );

-- Submission Flags Policies
DROP POLICY IF EXISTS "submission_flags_org_select" ON public.submission_flags;
DROP POLICY IF EXISTS "submission_flags_org_insert" ON public.submission_flags;
DROP POLICY IF EXISTS "submission_flags_org_update" ON public.submission_flags;
DROP POLICY IF EXISTS "submission_flags_org_delete" ON public.submission_flags;

CREATE POLICY "submission_flags_org_select"
  ON public.submission_flags
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.form_submissions fs
      LEFT JOIN public.questionnaires q ON q.id::text = fs.questionnaire_id::text
      WHERE fs.id::text = submission_flags.submission_id::text
        AND (
          (fs.project_id IS NOT NULL AND public.v2_can_access_project(fs.project_id::text))
          OR (q.project_id IS NOT NULL AND public.v2_can_access_project(q.project_id::text))
        )
    )
  );

CREATE POLICY "submission_flags_org_insert"
  ON public.submission_flags
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.form_submissions fs
      LEFT JOIN public.questionnaires q ON q.id::text = fs.questionnaire_id::text
      WHERE fs.id::text = submission_flags.submission_id::text
        AND (
          (fs.project_id IS NOT NULL AND public.v2_can_access_project(fs.project_id::text))
          OR (q.project_id IS NOT NULL AND public.v2_can_access_project(q.project_id::text))
        )
    )
  );

CREATE POLICY "submission_flags_org_update"
  ON public.submission_flags
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.form_submissions fs
      LEFT JOIN public.questionnaires q ON q.id::text = fs.questionnaire_id::text
      WHERE fs.id::text = submission_flags.submission_id::text
        AND (
          (fs.project_id IS NOT NULL AND public.v2_can_access_project(fs.project_id::text))
          OR (q.project_id IS NOT NULL AND public.v2_can_access_project(q.project_id::text))
        )
    )
  );

CREATE POLICY "submission_flags_org_delete"
  ON public.submission_flags
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.form_submissions fs
      LEFT JOIN public.questionnaires q ON q.id::text = fs.questionnaire_id::text
      WHERE fs.id::text = submission_flags.submission_id::text
        AND (
          (fs.project_id IS NOT NULL AND public.v2_can_access_project(fs.project_id::text))
          OR (q.project_id IS NOT NULL AND public.v2_can_access_project(q.project_id::text))
        )
    )
  );

-- Refresh Success Stories Policies cleanly with ::text cast
DROP POLICY IF EXISTS "v5_success_stories_access" ON public.success_stories;
CREATE POLICY "v5_success_stories_access"
  ON public.success_stories
  FOR ALL
  USING (public.v2_can_access_project(project_id::text))
  WITH CHECK (public.v2_can_access_project(project_id::text));
