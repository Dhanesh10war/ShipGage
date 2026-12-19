-- Down migration for Wave 2: Deep Browser Engine Intelligence

DROP POLICY IF EXISTS route_stats_tenant_isolation ON route_stats;
DROP INDEX IF EXISTS idx_route_stats_project_day;
DROP TABLE IF EXISTS route_stats;

DROP POLICY IF EXISTS defect_signatures_tenant_isolation ON defect_signatures;
DROP INDEX IF EXISTS idx_defect_signatures_project_route;
DROP TABLE IF EXISTS defect_signatures;

DROP POLICY IF EXISTS visual_baselines_tenant_isolation ON visual_baselines;
DROP INDEX IF EXISTS idx_visual_baselines_lookup;
DROP INDEX IF EXISTS idx_visual_baselines_one_approved;
DROP TABLE IF EXISTS visual_baselines;
