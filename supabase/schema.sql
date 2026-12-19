-- QAForge v1.0 PostgreSQL / Supabase Schema Contract
-- Multi-tenant Autonomous Web QA persistence with Row-Level Security (RLS)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Organizations (Tenants)
CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 1b. Organization Members (Maps authenticated users to tenants for RLS)
CREATE TABLE IF NOT EXISTS organization_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL,
    role VARCHAR(40) NOT NULL DEFAULT 'MEMBER', -- ADMIN, ENGINEER, VIEWER
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE (org_id, user_id)
);

-- 2. Projects (Target Web Applications)
-- NOTE: Plaintext storage_state_json removed; credentials are encrypted client-side / KMS wrapped.
CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    base_url VARCHAR(500) NOT NULL,
    encrypted_storage_state JSONB,
    kms_wrapped_dek TEXT,
    vault_key_version VARCHAR(32) DEFAULT 'aes-gcm-256-v1',
    allowed_domains TEXT[] DEFAULT ARRAY[]::TEXT[],
    destructive_actions_blocked BOOLEAN DEFAULT TRUE,
    github_repo VARCHAR(255),
    slack_webhook_url VARCHAR(500),
    schedule_cron VARCHAR(64),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE projects DROP COLUMN IF EXISTS storage_state_json;

-- 3. Test Runs (Audits)
CREATE TABLE IF NOT EXISTS test_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    target_url VARCHAR(500),
    trigger_type VARCHAR(50) DEFAULT 'MANUAL',
    status VARCHAR(50) DEFAULT 'RUNNING',
    execution_mode VARCHAR(32) DEFAULT 'playwright-chromium',
    pages_crawled_count INT DEFAULT 0,
    actions_executed_count INT DEFAULT 0,
    defects_count INT DEFAULT 0,
    intermittent_warnings_count INT DEFAULT 0,
    duration_ms INT DEFAULT 0,
    replay_video_url TEXT,
    artifact_urls JSONB DEFAULT '[]'::jsonb,
    logs JSONB DEFAULT '[]'::jsonb,
    steps JSONB DEFAULT '[]'::jsonb,
    crawl_nodes JSONB DEFAULT '[]'::jsonb,
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Detected Defects
CREATE TABLE IF NOT EXISTS detected_defects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    test_run_id UUID NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL,
    prd_type VARCHAR(50),
    severity VARCHAR(50) DEFAULT 'HIGH',
    verification_status VARCHAR(50) DEFAULT 'VERIFIED_DEFECT',
    reproduction_count INT DEFAULT 2,
    error_message TEXT NOT NULL,
    page_url VARCHAR(500) NOT NULL,
    failing_locator VARCHAR(255),
    fallback_locators JSONB DEFAULT '[]'::jsonb,
    healed_from_locator VARCHAR(255),
    healed_to_locator VARCHAR(255),
    http_status INT,
    endpoint_url VARCHAR(500),
    visual_evidence JSONB,
    root_cause JSONB,
    gemini_vision_report TEXT,
    baseline_screenshot_url TEXT,
    stack_trace TEXT,
    reproduction_steps JSONB NOT NULL,
    reproduced_successfully BOOLEAN DEFAULT TRUE,
    screenshot_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Generated Playwright Scripts
CREATE TABLE IF NOT EXISTS playwright_scripts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    defect_id UUID NOT NULL REFERENCES detected_defects(id) ON DELETE CASCADE,
    script_title VARCHAR(255) NOT NULL,
    file_name VARCHAR(100) NOT NULL,
    code_content TEXT NOT NULL,
    healed_from_locator VARCHAR(255),
    healed_to_locator VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Helpful Indexes for Tenant Isolation & Queue Filtering
CREATE INDEX IF NOT EXISTS idx_org_members_user ON organization_members(user_id, org_id);
CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id);
CREATE INDEX IF NOT EXISTS idx_test_runs_project_status ON test_runs(project_id, status);
CREATE INDEX IF NOT EXISTS idx_detected_defects_run ON detected_defects(test_run_id);
CREATE INDEX IF NOT EXISTS idx_playwright_scripts_defect ON playwright_scripts(defect_id);

-- ============================================================================
-- Multi-Tenant Row-Level Security (RLS)
-- Supports Supabase auth JWT sub via organization_members OR session setting app.current_org_id
-- ============================================================================

CREATE OR REPLACE FUNCTION qaforge_has_org_access(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    target_org_id::text = NULLIF(current_setting('app.current_org_id', true), '')
    OR EXISTS (
      SELECT 1
      FROM organization_members om
      WHERE om.org_id = target_org_id
        AND om.user_id = NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    );
$$;

CREATE OR REPLACE FUNCTION qaforge_is_org_admin(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    target_org_id::text = NULLIF(current_setting('app.current_org_id', true), '')
    OR EXISTS (
      SELECT 1
      FROM organization_members om
      WHERE om.org_id = target_org_id
        AND om.user_id = NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
        AND om.role = 'ADMIN'
    );
$$;

CREATE OR REPLACE FUNCTION qaforge_can_bootstrap_org_admin(
  target_org_id UUID,
  target_user_id UUID,
  target_role VARCHAR
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    target_role = 'ADMIN'
    AND target_user_id = NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organizations o WHERE o.id = target_org_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM organization_members existing WHERE existing.org_id = target_org_id
    );
$$;

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE detected_defects ENABLE ROW LEVEL SECURITY;
ALTER TABLE playwright_scripts ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_tenant_isolation ON organizations
  USING (qaforge_has_org_access(id));

CREATE POLICY org_members_select_tenant ON organization_members
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY org_members_insert_admin_or_bootstrap ON organization_members
  FOR INSERT
  WITH CHECK (
    qaforge_is_org_admin(org_id)
    OR qaforge_can_bootstrap_org_admin(org_id, user_id, role)
  );

CREATE POLICY org_members_update_admin ON organization_members
  FOR UPDATE
  USING (qaforge_is_org_admin(org_id))
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY org_members_delete_admin ON organization_members
  FOR DELETE
  USING (qaforge_is_org_admin(org_id));

CREATE POLICY projects_tenant_isolation ON projects
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

CREATE POLICY test_runs_tenant_isolation ON test_runs
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = test_runs.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = test_runs.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

CREATE POLICY detected_defects_tenant_isolation ON detected_defects
  USING (
    EXISTS (
      SELECT 1
      FROM test_runs tr
      JOIN projects p ON p.id = tr.project_id
      WHERE tr.id = detected_defects.test_run_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM test_runs tr
      JOIN projects p ON p.id = tr.project_id
      WHERE tr.id = detected_defects.test_run_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

CREATE POLICY playwright_scripts_tenant_isolation ON playwright_scripts
  USING (
    EXISTS (
      SELECT 1
      FROM detected_defects dd
      JOIN test_runs tr ON tr.id = dd.test_run_id
      JOIN projects p ON p.id = tr.project_id
      WHERE dd.id = playwright_scripts.defect_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM detected_defects dd
      JOIN test_runs tr ON tr.id = dd.test_run_id
      JOIN projects p ON p.id = tr.project_id
      WHERE dd.id = playwright_scripts.defect_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 6. Durable Async Job Queue (Supports PostgreSQL SKIP LOCKED multi-worker claiming)
CREATE TABLE IF NOT EXISTS audit_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status VARCHAR(32) NOT NULL DEFAULT 'QUEUED', -- QUEUED, RUNNING, COMPLETED, FAILED, TIMED_OUT
    trigger_type VARCHAR(50) NOT NULL DEFAULT 'MANUAL',
    payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    result_run_id UUID REFERENCES test_runs(id) ON DELETE SET NULL,
    logs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    error_message TEXT,
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_jobs_queue_claim
  ON audit_jobs (status, created_at ASC)
  WHERE status = 'QUEUED';

-- 7. Per-Organization Usage Quotas (Plan limits & monthly audit metering)
CREATE TABLE IF NOT EXISTS org_usage_quotas (
    org_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    plan_tier VARCHAR(32) NOT NULL DEFAULT 'starter', -- starter, growth, enterprise
    monthly_run_limit INT NOT NULL DEFAULT 150,
    runs_used_current_month INT NOT NULL DEFAULT 0,
    period_start DATE NOT NULL DEFAULT CURRENT_DATE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

ALTER TABLE audit_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_usage_quotas ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_jobs_tenant_isolation ON audit_jobs
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

CREATE POLICY org_usage_quotas_select_tenant ON org_usage_quotas
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

-- 8. Organization CI API Keys (Hashed SHA-256 prefix-searchable keys)
CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    key_prefix VARCHAR(16) NOT NULL,
    key_hash VARCHAR(64) NOT NULL UNIQUE,
    created_by UUID NOT NULL,
    last_used_at TIMESTAMP WITH TIME ZONE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 9. GitHub App Installations & Verified Repositories
CREATE TABLE IF NOT EXISTS github_installations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    installation_id BIGINT NOT NULL UNIQUE,
    repo_full_names TEXT[] DEFAULT ARRAY[]::TEXT[],
    default_branch VARCHAR(64) DEFAULT 'main',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 10. Stripe Billing Subscriptions & Plan Metering
CREATE TABLE IF NOT EXISTS org_subscriptions (
    org_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    stripe_customer_id VARCHAR(120) UNIQUE,
    stripe_subscription_id VARCHAR(120) UNIQUE,
    plan_tier VARCHAR(32) NOT NULL DEFAULT 'starter',
    status VARCHAR(32) NOT NULL DEFAULT 'active', -- active, trialing, past_due, canceled
    current_period_end TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 11. Immutable Organization Audit Log
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id UUID,
    action VARCHAR(120) NOT NULL,
    resource_type VARCHAR(64),
    resource_id TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_keys_org ON api_keys(org_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created ON audit_logs(org_id, created_at DESC);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE org_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY api_keys_select_tenant ON api_keys
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY api_keys_insert_admin ON api_keys
  FOR INSERT
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY api_keys_update_admin ON api_keys
  FOR UPDATE
  USING (qaforge_is_org_admin(org_id))
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY api_keys_delete_admin ON api_keys
  FOR DELETE
  USING (qaforge_is_org_admin(org_id));

CREATE POLICY github_installations_select_tenant ON github_installations
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY org_subscriptions_select_tenant ON org_subscriptions
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY audit_logs_select_tenant ON audit_logs
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

-- Atomic PostgreSQL FOR UPDATE SKIP LOCKED worker claim RPC
CREATE OR REPLACE FUNCTION qaforge_claim_next_audit_job()
RETURNS SETOF audit_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH next_job AS (
    SELECT id
    FROM audit_jobs
    WHERE status = 'QUEUED'
    ORDER BY created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE audit_jobs aj
  SET status = 'RUNNING',
      started_at = NOW()
  FROM next_job
  WHERE aj.id = next_job.id
  RETURNING aj.*;
END;
$$;

-- Atomic monthly quota enforcement & metering increment RPC
CREATE OR REPLACE FUNCTION qaforge_consume_monthly_quota(target_org_id UUID)
RETURNS TABLE(allowed BOOLEAN, runs_used INT, monthly_limit INT, plan_tier VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_used INT;
  v_limit INT;
  v_tier VARCHAR(32);
BEGIN
  INSERT INTO org_usage_quotas (org_id)
  VALUES (target_org_id)
  ON CONFLICT (org_id) DO NOTHING;

  -- Reset counter cleanly at calendar month boundaries
  UPDATE org_usage_quotas
  SET runs_used_current_month = 0,
      period_start = date_trunc('month', CURRENT_DATE)::date,
      updated_at = NOW()
  WHERE org_id = target_org_id
    AND period_start < date_trunc('month', CURRENT_DATE)::date;

  SELECT runs_used_current_month, monthly_run_limit, org_usage_quotas.plan_tier
  INTO v_used, v_limit, v_tier
  FROM org_usage_quotas
  WHERE org_id = target_org_id
  FOR UPDATE;

  IF v_limit > 0 AND v_used >= v_limit THEN
    RETURN QUERY SELECT FALSE, v_used, v_limit, v_tier;
    RETURN;
  END IF;

  UPDATE org_usage_quotas
  SET runs_used_current_month = v_used + 1,
      updated_at = NOW()
  WHERE org_id = target_org_id;

  RETURN QUERY SELECT TRUE, v_used + 1, v_limit, v_tier;
END;
$$;
