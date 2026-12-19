-- Down migration for Wave 1: Stateless Multi-Replica Execution (QAFORGE_FF_DISTRIBUTED)

DROP POLICY IF EXISTS artifacts_tenant_read ON artifacts;
DROP TABLE IF EXISTS artifacts;

DROP POLICY IF EXISTS job_events_tenant_read ON job_events;
DROP TABLE IF EXISTS job_events;

DROP INDEX IF EXISTS idx_audit_jobs_lease_expiry;
DROP INDEX IF EXISTS idx_audit_jobs_claim_priority;
DROP INDEX IF EXISTS idx_audit_jobs_idempotency_key;

ALTER TABLE audit_jobs
  DROP CONSTRAINT IF EXISTS audit_jobs_status_check;

ALTER TABLE audit_jobs
  DROP COLUMN IF EXISTS result_summary,
  DROP COLUMN IF EXISTS project_snapshot,
  DROP COLUMN IF EXISTS cancel_requested_at,
  DROP COLUMN IF EXISTS cancel_requested_by,
  DROP COLUMN IF EXISTS idempotency_key,
  DROP COLUMN IF EXISTS heartbeat_at,
  DROP COLUMN IF EXISTS lease_expires_at,
  DROP COLUMN IF EXISTS lease_version,
  DROP COLUMN IF EXISTS lease_owner,
  DROP COLUMN IF EXISTS max_attempts,
  DROP COLUMN IF EXISTS attempt,
  DROP COLUMN IF EXISTS priority;
