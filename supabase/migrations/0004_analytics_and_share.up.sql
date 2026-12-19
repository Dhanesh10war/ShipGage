-- Wave 4: Longitudinal Analytics & Shareable Replay Links (QAFORGE_FF_ANALYTICS, QAFORGE_FF_SHARE)
-- Additive, reversible schema for endpoint latency log histograms, environment tagging,
-- 2-run resolution tracking, shareable replay links, and anonymous share attribution.

ALTER TABLE test_runs
  ADD COLUMN IF NOT EXISTS environment TEXT NOT NULL DEFAULT 'preview'
  CHECK (environment IN ('pr', 'preview', 'production'));

ALTER TABLE defect_signatures
  ADD COLUMN IF NOT EXISTS consecutive_clean_runs INT NOT NULL DEFAULT 0 CHECK (consecutive_clean_runs >= 0);

-- 1. Mergeable daily log-bucket latency histograms per normalized endpoint template
CREATE TABLE IF NOT EXISTS endpoint_latency_daily (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  endpoint_template TEXT NOT NULL,
  method TEXT NOT NULL,
  day DATE NOT NULL,
  buckets INT[] NOT NULL,
  count INT NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (project_id, endpoint_template, method, day)
);

CREATE INDEX IF NOT EXISTS idx_endpoint_latency_project_day
  ON endpoint_latency_daily (project_id, day DESC);

ALTER TABLE endpoint_latency_daily ENABLE ROW LEVEL SECURITY;

CREATE POLICY endpoint_latency_daily_tenant_isolation ON endpoint_latency_daily
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = endpoint_latency_daily.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = endpoint_latency_daily.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 2. Immutable scrubbed shareable replay links (stores sha256(token) only; writes via service role)
CREATE TABLE IF NOT EXISTS share_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT UNIQUE NOT NULL,
  defect_id UUID NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  view_count INT NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  snapshot_r2_key TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_share_links_project_defect
  ON share_links (project_id, defect_id, created_at DESC);

ALTER TABLE share_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY share_links_tenant_isolation ON share_links
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = share_links.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = share_links.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 3. Anonymous signup attribution from share links (stores hashed defect ref only, zero PII)
CREATE TABLE IF NOT EXISTS share_signup_attributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_source TEXT NOT NULL DEFAULT 'share',
  defect_id_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_share_signup_attributions_created
  ON share_signup_attributions (created_at DESC);

ALTER TABLE share_signup_attributions ENABLE ROW LEVEL SECURITY;

CREATE POLICY share_signup_attributions_insert_only ON share_signup_attributions
  FOR INSERT
  WITH CHECK (true);
