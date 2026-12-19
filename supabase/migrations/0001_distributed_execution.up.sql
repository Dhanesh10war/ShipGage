-- Wave 1: Stateless Multi-Replica Execution (QAFORGE_FF_DISTRIBUTED)
-- Additive, reversible schema extending audit_jobs with lease fencing, idempotency,
-- cooperative cancellation, durable ordered job_events, and R2 artifacts index.

-- 1. Extend audit_jobs for lease-fenced multi-replica scheduling
ALTER TABLE audit_jobs
  ADD COLUMN IF NOT EXISTS priority INT NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS attempt INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS lease_owner TEXT,
  ADD COLUMN IF NOT EXISTS lease_version BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS cancel_requested_by UUID,
  ADD COLUMN IF NOT EXISTS cancel_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS project_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS result_summary JSONB;

ALTER TABLE audit_jobs
  DROP CONSTRAINT IF EXISTS audit_jobs_status_check;

ALTER TABLE audit_jobs
  ADD CONSTRAINT audit_jobs_status_check CHECK (
    status IN (
      'queued',
      'claimed',
      'running',
      'cancel_requested',
      'cancelled',
      'succeeded',
      'failed',
      'dead',
      -- Preserve v1 uppercase status compatibility while FF_DISTRIBUTED rolls out
      'QUEUED',
      'RUNNING',
      'COMPLETED',
      'FAILED',
      'TIMED_OUT'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_jobs_idempotency_key
  ON audit_jobs (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_audit_jobs_claim_priority
  ON audit_jobs (priority ASC, created_at ASC)
  WHERE status IN ('queued', 'QUEUED');

CREATE INDEX IF NOT EXISTS idx_audit_jobs_lease_expiry
  ON audit_jobs (lease_expires_at ASC)
  WHERE status IN ('claimed', 'running', 'cancel_requested');

-- 2. Durable, strictly ordered log & SSE replay events
CREATE TABLE IF NOT EXISTS job_events (
  job_id UUID NOT NULL REFERENCES audit_jobs(id) ON DELETE CASCADE,
  seq BIGSERIAL,
  ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('debug', 'info', 'warn', 'error')),
  type TEXT NOT NULL,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (job_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_job_events_job_seq
  ON job_events (job_id, seq ASC);

ALTER TABLE job_events ENABLE ROW LEVEL SECURITY;

-- Tenant reads scoped via parent audit_jobs.org_id; writes happen only via worker service role
CREATE POLICY job_events_tenant_read ON job_events
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM audit_jobs aj
      WHERE aj.id = job_events.job_id
        AND qaforge_has_org_access(aj.org_id)
    )
  );

-- 3. Immutable R2 artifact index (every binary byte lives in Cloudflare R2)
CREATE TABLE IF NOT EXISTS artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES audit_jobs(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'trace', 'screenshot', 'heatmap', 'har', 'spec', 'junit', 'dom')),
  r2_key TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  bytes BIGINT NOT NULL CHECK (bytes >= 0),
  content_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artifacts_job ON artifacts (job_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts (project_id, created_at DESC);

ALTER TABLE artifacts ENABLE ROW LEVEL SECURITY;

-- Tenant reads scoped via parent project org_id; writes happen only via worker service role
CREATE POLICY artifacts_tenant_read ON artifacts
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = artifacts.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );
