-- ============================================================================
-- 0008_metering_and_moat_loops.up.sql
-- Additive, reversible schema for Path A (Backend Hardening & Moat Activation):
--   1. Idempotent Compute-Unit (`usage_ledger`) + reservation tracking on `org_usage_quotas`
--   2. Free-tier Sybil abuse guard (max 1 free-tier org per owner user)
--   3. Closed-loop defect disposition & policy suppression columns on `defect_signatures`
-- ============================================================================

-- 1. Extend org_usage_quotas with in-flight reservation tracking
ALTER TABLE org_usage_quotas
  ADD COLUMN IF NOT EXISTS reserved_units_current_month INT NOT NULL DEFAULT 0
  CHECK (reserved_units_current_month >= 0);

-- 2. Idempotent Compute-Unit Usage Ledger
CREATE TABLE IF NOT EXISTS usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('reserved', 'settled', 'released')),
  units INT NOT NULL CHECK (units >= 0),
  reason TEXT NOT NULL DEFAULT 'audit',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT usage_ledger_org_job_phase_unique UNIQUE (org_id, job_id, phase)
);

CREATE INDEX IF NOT EXISTS idx_usage_ledger_org_created
  ON usage_ledger (org_id, created_at DESC);

ALTER TABLE usage_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS usage_ledger_select_tenant ON usage_ledger;
CREATE POLICY usage_ledger_select_tenant ON usage_ledger
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

-- 3. Free-tier Sybil protection: allow at most 1 free-tier org per identified owner
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS owner_user_id UUID,
  ADD COLUMN IF NOT EXISTS is_free_tier BOOLEAN NOT NULL DEFAULT TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_one_free_org_per_owner
  ON organizations (owner_user_id)
  WHERE owner_user_id IS NOT NULL AND is_free_tier = TRUE;

-- 4. Closed-loop human defect dispositions & policy suppressions on defect_signatures
ALTER TABLE defect_signatures
  ADD COLUMN IF NOT EXISTS disposition TEXT NOT NULL DEFAULT 'open'
    CHECK (disposition IN (
      'open',
      'confirmed_bug',
      'fixed_via_proposal',
      'false_positive',
      'third_party_noise',
      'accepted_risk'
    )),
  ADD COLUMN IF NOT EXISTS suppressed_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disposition_by UUID,
  ADD COLUMN IF NOT EXISTS disposition_note TEXT,
  ADD COLUMN IF NOT EXISTS disposition_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_defect_signatures_project_disposition
  ON defect_signatures (project_id, disposition);
