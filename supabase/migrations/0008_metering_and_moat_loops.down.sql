-- Rollback for 0008_metering_and_moat_loops.up.sql

DROP INDEX IF EXISTS idx_defect_signatures_project_disposition;

ALTER TABLE defect_signatures
  DROP COLUMN IF EXISTS disposition_updated_at,
  DROP COLUMN IF EXISTS disposition_note,
  DROP COLUMN IF EXISTS disposition_by,
  DROP COLUMN IF EXISTS suppressed_until,
  DROP COLUMN IF EXISTS disposition;

DROP INDEX IF EXISTS idx_organizations_one_free_org_per_owner;

ALTER TABLE organizations
  DROP COLUMN IF EXISTS is_free_tier,
  DROP COLUMN IF EXISTS owner_user_id;

DROP POLICY IF EXISTS usage_ledger_select_tenant ON usage_ledger;
DROP INDEX IF EXISTS idx_usage_ledger_org_created;
DROP TABLE IF EXISTS usage_ledger;

ALTER TABLE org_usage_quotas
  DROP COLUMN IF EXISTS reserved_units_current_month;
