-- ====================================================================
-- MEALOS ANALYTICA — V7 API KEYS & WEBHOOK INTEGRATIONS
-- Produced by Analytica Technologies
--
-- Run this script once in Supabase Dashboard -> SQL Editor AFTER v5.
-- Safe and idempotent across fresh and existing databases.
-- ====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- --------------------------------------------------------------------
-- 1. ORGANISATION API KEYS (Hashed secrets; raw key shown once at creation)
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.api_keys (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['read:projects', 'read:indicators'],
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_api_keys_org_id ON public.api_keys(organisation_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON public.api_keys(key_hash);

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "api_keys_select" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_insert" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_update" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_delete" ON public.api_keys;

CREATE POLICY "api_keys_select" ON public.api_keys
  FOR SELECT TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "api_keys_insert" ON public.api_keys
  FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "api_keys_update" ON public.api_keys
  FOR UPDATE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  )
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "api_keys_delete" ON public.api_keys
  FOR DELETE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

-- --------------------------------------------------------------------
-- 2. WEBHOOK ENDPOINTS (Outbound event subscriptions)
-- --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organisation_id TEXT NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  secret_hash TEXT,
  secret_hint TEXT,
  events TEXT[] NOT NULL DEFAULT ARRAY['submission.created', 'indicator.updated'],
  active BOOLEAN NOT NULL DEFAULT true,
  last_status INT,
  last_error TEXT,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_endpoints_org_id ON public.webhook_endpoints(organisation_id);

ALTER TABLE public.webhook_endpoints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "webhook_endpoints_select" ON public.webhook_endpoints;
DROP POLICY IF EXISTS "webhook_endpoints_insert" ON public.webhook_endpoints;
DROP POLICY IF EXISTS "webhook_endpoints_update" ON public.webhook_endpoints;
DROP POLICY IF EXISTS "webhook_endpoints_delete" ON public.webhook_endpoints;

CREATE POLICY "webhook_endpoints_select" ON public.webhook_endpoints
  FOR SELECT TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "webhook_endpoints_insert" ON public.webhook_endpoints
  FOR INSERT TO authenticated
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "webhook_endpoints_update" ON public.webhook_endpoints
  FOR UPDATE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  )
  WITH CHECK (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );

CREATE POLICY "webhook_endpoints_delete" ON public.webhook_endpoints
  FOR DELETE TO authenticated
  USING (
    organisation_id::text = public.current_user_org_id()
    AND public.current_user_role() IN ('org_admin', 'platform_admin')
  );
