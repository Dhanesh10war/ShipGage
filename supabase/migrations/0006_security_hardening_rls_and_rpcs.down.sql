-- ============================================================================
-- 0006_security_hardening_rls_and_rpcs.down.sql
-- Reverts 0006 RLS policy narrowing & RPC grants cleanly.
-- ============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION qaforge_claim_next_audit_job() TO authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION qaforge_consume_monthly_quota(UUID) TO authenticated';
  END IF;
END $$;

DROP POLICY IF EXISTS share_links_select_tenant ON share_links;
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

DROP POLICY IF EXISTS audit_logs_select_tenant ON audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS github_installations_select_tenant ON github_installations;
CREATE POLICY github_installations_tenant_isolation ON github_installations
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS org_subscriptions_select_tenant ON org_subscriptions;
CREATE POLICY org_subscriptions_tenant_isolation ON org_subscriptions
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS org_usage_quotas_select_tenant ON org_usage_quotas;
CREATE POLICY org_usage_quotas_tenant_isolation ON org_usage_quotas
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS api_keys_select_tenant ON api_keys;
DROP POLICY IF EXISTS api_keys_insert_admin ON api_keys;
DROP POLICY IF EXISTS api_keys_update_admin ON api_keys;
DROP POLICY IF EXISTS api_keys_delete_admin ON api_keys;
CREATE POLICY api_keys_tenant_isolation ON api_keys
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS org_members_select_tenant ON organization_members;
DROP POLICY IF EXISTS org_members_insert_admin_or_bootstrap ON organization_members;
DROP POLICY IF EXISTS org_members_update_admin ON organization_members;
DROP POLICY IF EXISTS org_members_delete_admin ON organization_members;
CREATE POLICY org_members_tenant_isolation ON organization_members
  USING (qaforge_has_org_access(org_id))
  WITH CHECK (qaforge_has_org_access(org_id));

DROP FUNCTION IF EXISTS qaforge_can_bootstrap_org_admin(UUID, UUID, VARCHAR);
DROP FUNCTION IF EXISTS qaforge_is_org_admin(UUID);
