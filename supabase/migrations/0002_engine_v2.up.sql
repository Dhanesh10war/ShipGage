-- Wave 2: Deep Browser Engine Intelligence (QAFORGE_FF_ENGINE_V2)
-- Additive, reversible schema for locked visual baselines (single approved row invariant),
-- normalized defect signatures, and longitudinal per-route flake statistics.

-- 1. Locked Visual Baselines
CREATE TABLE IF NOT EXISTS visual_baselines (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  route_key TEXT NOT NULL,
  viewport TEXT NOT NULL,
  browser TEXT NOT NULL DEFAULT 'chromium',
  status TEXT NOT NULL CHECK (status IN ('candidate', 'approved', 'superseded', 'rejected')),
  r2_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  masks JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  source_job_id UUID REFERENCES audit_jobs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, route_key, viewport, browser, sha256)
);

-- Guarantees at most one approved baseline per (project, route, viewport, browser)
CREATE UNIQUE INDEX IF NOT EXISTS idx_visual_baselines_one_approved
  ON visual_baselines (project_id, route_key, viewport, browser)
  WHERE status = 'approved';

CREATE INDEX IF NOT EXISTS idx_visual_baselines_lookup
  ON visual_baselines (project_id, route_key, viewport, browser, status);

ALTER TABLE visual_baselines ENABLE ROW LEVEL SECURITY;

CREATE POLICY visual_baselines_tenant_isolation ON visual_baselines
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = visual_baselines.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = visual_baselines.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 2. Defect Signatures for longitudinal tracking & MTTR / escape rate
CREATE TABLE IF NOT EXISTS defect_signatures (
  signature TEXT PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  vector TEXT NOT NULL,
  route_key TEXT NOT NULL,
  normalized_message TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  first_seen_env TEXT NOT NULL DEFAULT 'preview',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_defect_signatures_project_route
  ON defect_signatures (project_id, route_key, first_seen_at DESC);

ALTER TABLE defect_signatures ENABLE ROW LEVEL SECURITY;

CREATE POLICY defect_signatures_tenant_isolation ON defect_signatures
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = defect_signatures.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = defect_signatures.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 3. Per-route daily run/failure/flake telemetry for adaptive replay policy & analytics
CREATE TABLE IF NOT EXISTS route_stats (
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  route_key TEXT NOT NULL,
  day DATE NOT NULL,
  runs INT NOT NULL DEFAULT 0 CHECK (runs >= 0),
  failures INT NOT NULL DEFAULT 0 CHECK (failures >= 0),
  replay_flips INT NOT NULL DEFAULT 0 CHECK (replay_flips >= 0),
  PRIMARY KEY (project_id, route_key, day)
);

CREATE INDEX IF NOT EXISTS idx_route_stats_project_day
  ON route_stats (project_id, day DESC);

ALTER TABLE route_stats ENABLE ROW LEVEL SECURITY;

CREATE POLICY route_stats_tenant_isolation ON route_stats
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = route_stats.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = route_stats.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );
