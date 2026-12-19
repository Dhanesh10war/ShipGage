-- ============================================================================
-- 0007_backend_engine_hardening.up.sql
-- Additive, reversible backend systems hardening:
--   1. Trace correlation, reproducibility fingerprints & per-job SLO timing columns
--   2. Composite/partial indexes for weighted fair-queue claims, keyset pagination,
--      and O(1) content-addressed artifact SHA-256 deduplication
-- ============================================================================

ALTER TABLE audit_jobs
  ADD COLUMN IF NOT EXISTS trace_id TEXT,
  ADD COLUMN IF NOT EXISTS environment_fingerprint JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS queue_wait_ms BIGINT,
  ADD COLUMN IF NOT EXISTS cold_start_ms BIGINT,
  ADD COLUMN IF NOT EXISTS execution_ms BIGINT;

-- Keyset cursor pagination per organization (created_at DESC, id DESC)
CREATE INDEX IF NOT EXISTS idx_audit_jobs_org_keyset
  ON audit_jobs (org_id, created_at DESC, id DESC);

-- Partial composite index supporting fair multi-tenant queuing & concurrency checks
CREATE INDEX IF NOT EXISTS idx_audit_jobs_org_active_status
  ON audit_jobs (org_id, status)
  WHERE status IN ('queued', 'QUEUED', 'claimed', 'running', 'cancel_requested');

-- Content-addressed artifact deduplication lookup per project (allows shared R2 objects across jobs)
ALTER TABLE artifacts
  DROP CONSTRAINT IF EXISTS artifacts_r2_key_key;

ALTER TABLE artifacts
  DROP CONSTRAINT IF EXISTS artifacts_job_r2_key_unique;

ALTER TABLE artifacts
  ADD CONSTRAINT artifacts_job_r2_key_unique UNIQUE (job_id, r2_key);

CREATE INDEX IF NOT EXISTS idx_artifacts_project_sha256
  ON artifacts (project_id, sha256);

-- Trace lookup for end-to-end observability correlation
CREATE INDEX IF NOT EXISTS idx_audit_jobs_trace_id
  ON audit_jobs (trace_id)
  WHERE trace_id IS NOT NULL;
