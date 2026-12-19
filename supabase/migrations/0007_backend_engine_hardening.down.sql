-- Reverts 0007_backend_engine_hardening.up.sql cleanly without removing prior tables

DROP INDEX IF EXISTS idx_audit_jobs_trace_id;
DROP INDEX IF EXISTS idx_artifacts_project_sha256;
ALTER TABLE artifacts
  DROP CONSTRAINT IF EXISTS artifacts_job_r2_key_unique;
DROP INDEX IF EXISTS idx_audit_jobs_org_active_status;
DROP INDEX IF EXISTS idx_audit_jobs_org_keyset;

ALTER TABLE audit_jobs
  DROP COLUMN IF EXISTS execution_ms,
  DROP COLUMN IF EXISTS cold_start_ms,
  DROP COLUMN IF EXISTS queue_wait_ms,
  DROP COLUMN IF EXISTS environment_fingerprint,
  DROP COLUMN IF EXISTS trace_id;
