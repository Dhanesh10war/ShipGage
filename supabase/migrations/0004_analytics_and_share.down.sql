-- Down migration for Wave 4: Longitudinal Analytics & Shareable Replay Links

DROP POLICY IF EXISTS share_signup_attributions_insert_only ON share_signup_attributions;
DROP INDEX IF EXISTS idx_share_signup_attributions_created;
DROP TABLE IF EXISTS share_signup_attributions;

DROP POLICY IF EXISTS share_links_tenant_isolation ON share_links;
DROP INDEX IF EXISTS idx_share_links_project_defect;
DROP TABLE IF EXISTS share_links;

DROP POLICY IF EXISTS endpoint_latency_daily_tenant_isolation ON endpoint_latency_daily;
DROP INDEX IF EXISTS idx_endpoint_latency_project_day;
DROP TABLE IF EXISTS endpoint_latency_daily;

ALTER TABLE defect_signatures
  DROP COLUMN IF EXISTS consecutive_clean_runs;

ALTER TABLE test_runs
  DROP COLUMN IF EXISTS environment;
