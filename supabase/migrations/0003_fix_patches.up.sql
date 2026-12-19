-- Wave 3: Automated Code-Fix Patch Synthesis (QAFORGE_FF_FIX_PATCHES)
-- Additive, reversible schema for verified code-fix patch proposals and re-verification tracking.

CREATE TABLE IF NOT EXISTS fix_proposals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  defect_id UUID NOT NULL,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  target_sha TEXT,
  branch_name TEXT,
  base_branch TEXT,
  strategy TEXT NOT NULL CHECK (strategy IN ('template', 'model')),
  template_id TEXT,
  diff TEXT NOT NULL,
  files TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  lines_changed INT NOT NULL CHECK (lines_changed >= 0),
  apply_check TEXT NOT NULL DEFAULT 'pending',
  reverify_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (reverify_status IN ('pending', 'passed', 'failed', 'skipped')),
  pr_url TEXT,
  pr_comment_id BIGINT,
  error_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fix_proposals_project_defect
  ON fix_proposals (project_id, defect_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_fix_proposals_branch
  ON fix_proposals (branch_name)
  WHERE branch_name IS NOT NULL;

ALTER TABLE fix_proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY fix_proposals_tenant_isolation ON fix_proposals
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = fix_proposals.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = fix_proposals.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );
