-- Down migration for Wave 3: Automated Code-Fix Patch Synthesis

DROP POLICY IF EXISTS fix_proposals_tenant_isolation ON fix_proposals;
DROP INDEX IF EXISTS idx_fix_proposals_branch;
DROP INDEX IF EXISTS idx_fix_proposals_project_defect;
DROP TABLE IF EXISTS fix_proposals;
