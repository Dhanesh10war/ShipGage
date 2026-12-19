-- ============================================================================
-- 0006_security_hardening_rls_and_rpcs.up.sql
-- Security hardening for RLS privilege separation & SECURITY DEFINER RPCs:
--   1. Admin-only privilege helper (`qaforge_is_org_admin`) with pinned search_path
--   2. Lock `organization_members` & `api_keys` mutations to org admins (with safe bootstrap)
--   3. Restrict billing/quota/audit/share tables to SELECT for tenant JWTs
--   4. Pin `search_path` and restrict EXECUTE on worker/billing SECURITY DEFINER RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION qaforge_is_org_admin(target_org_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    target_org_id::text = NULLIF(current_setting('app.current_org_id', true), '')
    OR EXISTS (
      SELECT 1
      FROM organization_members om
      WHERE om.org_id = target_org_id
        AND om.user_id = NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
        AND om.role = 'ADMIN'
    );
$$;

CREATE OR REPLACE FUNCTION qaforge_can_bootstrap_org_admin(
  target_org_id UUID,
  target_user_id UUID,
  target_role VARCHAR
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    target_role = 'ADMIN'
    AND target_user_id = NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organizations o WHERE o.id = target_org_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM organization_members existing WHERE existing.org_id = target_org_id
    );
$$;

-- 1. Lock organization_members against self-promotion and unauthorized member tampering
DROP POLICY IF EXISTS org_members_tenant_isolation ON organization_members;
DROP POLICY IF EXISTS org_members_select_tenant ON organization_members;
DROP POLICY IF EXISTS org_members_insert_admin_or_bootstrap ON organization_members;
DROP POLICY IF EXISTS org_members_update_admin ON organization_members;
DROP POLICY IF EXISTS org_members_delete_admin ON organization_members;

CREATE POLICY org_members_select_tenant ON organization_members
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY org_members_insert_admin_or_bootstrap ON organization_members
  FOR INSERT
  WITH CHECK (
    qaforge_is_org_admin(org_id)
    OR qaforge_can_bootstrap_org_admin(org_id, user_id, role)
  );

CREATE POLICY org_members_update_admin ON organization_members
  FOR UPDATE
  USING (qaforge_is_org_admin(org_id))
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY org_members_delete_admin ON organization_members
  FOR DELETE
  USING (qaforge_is_org_admin(org_id));

-- 2. Lock api_keys writes to org admins (all members may inspect masked prefixes)
DROP POLICY IF EXISTS api_keys_tenant_isolation ON api_keys;
DROP POLICY IF EXISTS api_keys_select_tenant ON api_keys;
DROP POLICY IF EXISTS api_keys_insert_admin ON api_keys;
DROP POLICY IF EXISTS api_keys_update_admin ON api_keys;
DROP POLICY IF EXISTS api_keys_delete_admin ON api_keys;

CREATE POLICY api_keys_select_tenant ON api_keys
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

CREATE POLICY api_keys_insert_admin ON api_keys
  FOR INSERT
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY api_keys_update_admin ON api_keys
  FOR UPDATE
  USING (qaforge_is_org_admin(org_id))
  WITH CHECK (qaforge_is_org_admin(org_id));

CREATE POLICY api_keys_delete_admin ON api_keys
  FOR DELETE
  USING (qaforge_is_org_admin(org_id));

-- 3. Make server-managed quota, subscription, installation, audit, and share tables SELECT-only for clients
DROP POLICY IF EXISTS org_usage_quotas_tenant_isolation ON org_usage_quotas;
DROP POLICY IF EXISTS org_usage_quotas_select_tenant ON org_usage_quotas;
CREATE POLICY org_usage_quotas_select_tenant ON org_usage_quotas
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS org_subscriptions_tenant_isolation ON org_subscriptions;
DROP POLICY IF EXISTS org_subscriptions_select_tenant ON org_subscriptions;
CREATE POLICY org_subscriptions_select_tenant ON org_subscriptions
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS github_installations_tenant_isolation ON github_installations;
DROP POLICY IF EXISTS github_installations_select_tenant ON github_installations;
CREATE POLICY github_installations_select_tenant ON github_installations
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS audit_logs_tenant_isolation ON audit_logs;
DROP POLICY IF EXISTS audit_logs_select_tenant ON audit_logs;
CREATE POLICY audit_logs_select_tenant ON audit_logs
  FOR SELECT
  USING (qaforge_has_org_access(org_id));

DROP POLICY IF EXISTS share_links_tenant_isolation ON share_links;
DROP POLICY IF EXISTS share_links_select_tenant ON share_links;
CREATE POLICY share_links_select_tenant ON share_links
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM projects p
      WHERE p.id = share_links.project_id
        AND qaforge_has_org_access(p.org_id)
    )
  );

-- 4. Pin search_path, prevent RLS self-recursion on qaforge_has_org_access, and restrict RPC permissions
ALTER FUNCTION qaforge_has_org_access(UUID) SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION qaforge_claim_next_audit_job() SET search_path = public, pg_temp;
ALTER FUNCTION qaforge_consume_monthly_quota(UUID) SET search_path = public, pg_temp;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION qaforge_claim_next_audit_job() FROM PUBLIC;
  REVOKE ALL ON FUNCTION qaforge_consume_monthly_quota(UUID) FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION qaforge_claim_next_audit_job() FROM anon';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION qaforge_consume_monthly_quota(UUID) FROM anon';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION qaforge_claim_next_audit_job() FROM authenticated';
    EXECUTE 'REVOKE EXECUTE ON FUNCTION qaforge_consume_monthly_quota(UUID) FROM authenticated';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION qaforge_claim_next_audit_job() TO service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION qaforge_consume_monthly_quota(UUID) TO service_role';
  END IF;
END $$;
