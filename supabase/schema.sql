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
CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    base_url VARCHAR(500) NOT NULL,
    storage_state_json JSONB,
    encrypted_storage_state JSONB,
    kms_wrapped_dek TEXT,
    vault_key_version VARCHAR(32) DEFAULT 'aes-gcm-256-v1',
    allowed_domains TEXT[] DEFAULT ARRAY[]::TEXT[],
    destructive_actions_blocked BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. Test Runs (Audits)
CREATE TABLE IF NOT EXISTS test_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    trigger_type VARCHAR(50) DEFAULT 'MANUAL',
    status VARCHAR(50) DEFAULT 'RUNNING',
    pages_crawled_count INT DEFAULT 0,
    actions_executed_count INT DEFAULT 0,
    defects_count INT DEFAULT 0,
    duration_ms INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. Detected Defects
CREATE TABLE IF NOT EXISTS detected_defects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    test_run_id UUID NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL,
    severity VARCHAR(50) DEFAULT 'HIGH',
    error_message TEXT NOT NULL,
    page_url VARCHAR(500) NOT NULL,
    failing_locator VARCHAR(255),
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

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE test_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE detected_defects ENABLE ROW LEVEL SECURITY;
ALTER TABLE playwright_scripts ENABLE ROW LEVEL SECURITY;

CREATE POLICY organizations_tenant_isolation ON organizations
  USING (qaforge_has_org_access(id));

CREATE POLICY org_members_tenant_isolation ON organization_members
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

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

CREATE POLICY org_usage_quotas_tenant_isolation ON org_usage_quotas
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));
