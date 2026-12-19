// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  getFreePort,
  startEphemeralPostgres,
} from '../../scripts/lib/testInfra.mjs';
import { normalizeSafeR2ObjectKey } from '../../src/engine/r2Storage';
import * as engineBundle from '../../src/engine/workerBundleEntry';
import { toSafeHttpUrl, toSafeMediaUrl } from '../../src/lib/safeUrl';
import { createControlServer } from '../../worker/control/server.mjs';
import { verifyGitHubWebhookSignature } from '../../worker/githubWebhook.mjs';
import { resolveClientIp, resolveWorkerAuthScope } from '../../worker/kmsVault.mjs';
import { allowlistAuditOptions } from '../../worker/requestValidation.mjs';
import { revokeShareLinkRecord } from '../../worker/shareLinks.mjs';

describe('Security Hardening Regression Suite', () => {
  it('sanitizes navigational and media URLs to prevent javascript:/SVG-data XSS', () => {
    expect(toSafeHttpUrl('https://github.com/acme/repo/pull/42')).toBe(
      'https://github.com/acme/repo/pull/42'
    );
    expect(toSafeHttpUrl('/dashboard')).toBe('/dashboard');
    expect(toSafeHttpUrl('javascript:alert(document.domain)')).toBeUndefined();
    expect(toSafeHttpUrl('vbscript:msgbox(1)')).toBeUndefined();
    expect(toSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(toSafeHttpUrl('//evil.example/phish')).toBeUndefined();

    expect(toSafeMediaUrl('https://r2.example.com/clip.webm')).toBe(
      'https://r2.example.com/clip.webm'
    );
    expect(toSafeMediaUrl('blob:https://app.qaforge.dev/abc')).toBe(
      'blob:https://app.qaforge.dev/abc'
    );
    expect(toSafeMediaUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(toSafeMediaUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined();
    expect(toSafeMediaUrl('javascript:alert(1)')).toBeUndefined();
  });

  it('rejects R2 object key path traversal and fails closed on unset GitHub webhook secret', () => {
    expect(normalizeSafeR2ObjectKey('/runs/org-1/clip.webm')).toBe('runs/org-1/clip.webm');
    expect(() => normalizeSafeR2ObjectKey('../../etc/passwd')).toThrow();
    expect(() => normalizeSafeR2ObjectKey('runs\\..\\secret')).toThrow();

    expect(verifyGitHubWebhookSignature(Buffer.from('{}'), 'sha256=deadbeef', '')).toBe(false);
    expect(verifyGitHubWebhookSignature(Buffer.from('{}'), 'sha256=deadbeef', undefined)).toBe(
      false
    );
  });

  it('separates worker auth scopes and ignores spoofed proxy headers unless QAFORGE_TRUST_PROXY=true', () => {
    const env = {
      NODE_ENV: 'production',
      QAFORGE_WORKER_SECRET: 'admin-super-secret',
      QAFORGE_EARLY_ACCESS_CODES: 'pilot-alpha-2026',
    };
    expect(resolveWorkerAuthScope({ authorization: 'Bearer admin-super-secret' }, env)).toBe(
      'admin'
    );
    expect(resolveWorkerAuthScope({ 'x-qaforge-invite': 'pilot-alpha-2026' }, env)).toBe(
      'early_access'
    );
    expect(resolveWorkerAuthScope({ authorization: 'Bearer wrong' }, env)).toBeNull();

    // Proxy header spoofing blocked by default
    expect(
      resolveClientIp(
        { 'cf-connecting-ip': '203.0.113.55', 'x-forwarded-for': '198.51.100.2' },
        '10.1.2.3'
      )
    ).toBe('10.1.2.3');

    // Respected only when explicitly running behind a trusted reverse proxy
    expect(
      resolveClientIp(
        { 'cf-connecting-ip': '203.0.113.55', 'x-forwarded-for': '198.51.100.2' },
        '10.1.2.3',
        { QAFORGE_TRUST_PROXY: 'true' }
      )
    ).toBe('203.0.113.55');
  });

  it('strips internal control flags from client-supplied audit options', () => {
    const cleaned = allowlistAuditOptions({
      maxPages: 999,
      maxActionsPerPage: 5,
      workerSecret: 'attacker-secret',
      allowPrivateTargets: true,
      geminiApiKey: 'override-key',
      __proto__: { polluted: true },
    });
    expect(cleaned.maxPages).toBe(50);
    expect(cleaned.maxActionsPerPage).toBe(5);
    expect(cleaned).not.toHaveProperty('workerSecret');
    expect(cleaned).not.toHaveProperty('allowPrivateTargets');
    expect(cleaned).not.toHaveProperty('geminiApiKey');
  });

  it('enforces HTTP security headers, privilege scopes, input validation, and production error masking', async () => {
    const capturedAuditOpts: Record<string, unknown> = {};
    const mockEngine = {
      ...engineBundle,
      validateCrawlTargetUrl: (u: string) => ({ valid: true, url: new URL(u) }),
      isPrivateIpAddress: () => false,
      runPlaywrightAudit: async (_proj: { name?: string }, opts: Record<string, unknown>) => {
        Object.assign(capturedAuditOpts, opts);
        if (_proj.name === 'trigger-internal-error') {
          throw new Error('SECRET_DB_STACK_TRACE: password=leak');
        }
        return {
          id: 'run-sec-1',
          projectId: 'proj-sec',
          status: 'PASSED',
          defectsCount: 0,
        };
      },
    };

    const { server } = createControlServer({
      engine: mockEngine as Parameters<typeof createControlServer>[0]['engine'],
      env: {
        NODE_ENV: 'production',
        QAFORGE_WORKER_SECRET: 'prod-admin-secret',
        QAFORGE_EARLY_ACCESS_CODES: 'pilot-invite-123',
        GITHUB_TOKEN: 'ghp_server_privileged_token',
        STRIPE_SECRET_KEY: 'sk_test_fake_123',
        STRIPE_PRICE_GROWTH: 'price_growth_123',
      },
    });
    const port = await getFreePort();
    await new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(undefined)));
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Unauthenticated /health hides internal integration flags & attaches security headers
      const unauthHealthRes = await fetch(`${base}/health`);
      expect(unauthHealthRes.status).toBe(200);
      expect(unauthHealthRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(unauthHealthRes.headers.get('x-frame-options')).toBe('DENY');
      expect(unauthHealthRes.headers.get('strict-transport-security')).toContain(
        'max-age=31536000'
      );
      expect(unauthHealthRes.headers.get('content-security-policy')).toContain(
        "frame-ancestors 'none'"
      );
      const unauthHealth = (await unauthHealthRes.json()) as Record<string, unknown>;
      expect(unauthHealth.ok).toBe(true);
      expect(unauthHealth).not.toHaveProperty('r2Configured');
      expect(unauthHealth).not.toHaveProperty('stripeConfigured');
      expect(unauthHealth).not.toHaveProperty('instanceId');

      const authHealth = (await fetch(`${base}/health`, {
        headers: { Authorization: 'Bearer prod-admin-secret' },
      }).then((r) => r.json())) as Record<string, unknown>;
      expect(authHealth).toHaveProperty('stripeConfigured', true);

      // 2. Invite-code caller cannot hit privileged admin routes or consume server GITHUB_TOKEN
      const cronRes = await fetch(`${base}/cron/nightly`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-qaforge-invite': 'pilot-invite-123',
        },
        body: '{}',
      });
      expect(cronRes.status).toBe(403);

      const ghRes = await fetch(`${base}/github-issue`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-qaforge-invite': 'pilot-invite-123',
        },
        body: JSON.stringify({ repo: 'acme/app', title: 'bug', body: 'details' }),
      });
      expect(ghRes.status).toBe(403);

      // 3. Malformed JSON returns 400 (not 500)
      const badJsonRes = await fetch(`${base}/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer prod-admin-secret',
        },
        body: '{not-json',
      });
      expect(badJsonRes.status).toBe(400);

      // 4. Non-HTTPS redirect rejected on /billing/checkout
      const badBillingRes = await fetch(`${base}/billing/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer prod-admin-secret',
        },
        body: JSON.stringify({
          orgId: TEST_ORG_ID,
          planTier: 'growth',
          successUrl: 'http://evil.example/ok',
          cancelUrl: 'https://app.qaforge.dev/cancel',
        }),
      });
      expect(badBillingRes.status).toBe(400);

      // 5. Mass-assignment option stripping on /audit
      const auditOkRes = await fetch(`${base}/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer prod-admin-secret',
        },
        body: JSON.stringify({
          project: { id: 'p1', name: 'OkApp', baseUrl: 'https://app.qaforge.dev' },
          options: { allowPrivateTargets: true, geminiApiKey: 'hijack', maxPages: 3 },
        }),
      });
      expect(auditOkRes.status).toBe(200);
      expect(capturedAuditOpts.allowPrivateTargets).toBe(false);
      expect(capturedAuditOpts.geminiApiKey).toBeUndefined();
      expect(capturedAuditOpts.maxPages).toBe(3);

      // 6. Production 500 masks internal exception message
      const err500Res = await fetch(`${base}/audit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer prod-admin-secret',
        },
        body: JSON.stringify({
          project: { id: 'p2', name: 'trigger-internal-error', baseUrl: 'https://app.qaforge.dev' },
        }),
      });
      expect(err500Res.status).toBe(500);
      const err500Json = (await err500Res.json()) as { error: string };
      expect(err500Json.error).toBe('Internal server error');
      expect(err500Json.error).not.toContain('SECRET_DB_STACK_TRACE');
    } finally {
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
  });
});

describe('PostgreSQL 0006 RLS Privilege Isolation & Share IDOR', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;

  beforeAll(async () => {
    pgCluster = await startEphemeralPostgres();
  }, 30_000);

  afterAll(async () => {
    await pgCluster?.stop();
  });

  it('requires projectId on share revocation and enforces non-admin RLS boundaries in Postgres', async () => {
    await expect(
      revokeShareLinkRecord(pgCluster.pool, {
        id: '00000000-0000-4000-8000-000000000099',
        projectId: '',
      })
    ).rejects.toThrow('projectId is required');

    const memberUserId = '11111111-1111-4111-8111-111111111111';
    const adminUserId = '22222222-2222-4222-8222-222222222222';

    await pgCluster.pool.query(
      `INSERT INTO organization_members (org_id, user_id, role)
       VALUES ($1::uuid, $2::uuid, 'ADMIN'), ($1::uuid, $3::uuid, 'MEMBER')`,
      [TEST_ORG_ID, adminUserId, memberUserId]
    );
    await pgCluster.pool.query(
      `INSERT INTO org_usage_quotas (org_id, plan_tier, monthly_run_limit)
       VALUES ($1::uuid, 'starter', 150) ON CONFLICT DO NOTHING`,
      [TEST_ORG_ID]
    );
    await pgCluster.pool.query(
      `GRANT USAGE ON SCHEMA public TO PUBLIC;
       CREATE ROLE qaforge_rls_member NOSUPERUSER NOBYPASSRLS NOLOGIN;
       GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qaforge_rls_member;`
    );

    const client = await pgCluster.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE qaforge_rls_member');
      await client.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [memberUserId]);

      // Member can read their org's projects & quotas
      const projectsRead = await client.query('SELECT id FROM projects WHERE id = $1::uuid', [
        TEST_PROJECT_ID,
      ]);
      expect(projectsRead.rows).toHaveLength(1);

      // Member CANNOT escalate own role to ADMIN
      const selfPromote = await client.query(
        `UPDATE organization_members SET role = 'ADMIN' WHERE user_id = $1::uuid RETURNING id`,
        [memberUserId]
      );
      expect(selfPromote.rows).toHaveLength(0);

      // Member CANNOT self-upgrade plan_tier in org_usage_quotas (UPDATE affects 0 rows; INSERT violates RLS)
      const quotaUpgrade = await client.query(
        `UPDATE org_usage_quotas SET plan_tier = 'enterprise' WHERE org_id = $1::uuid RETURNING org_id`,
        [TEST_ORG_ID]
      );
      expect(quotaUpgrade.rows).toHaveLength(0);
      await client.query('SAVEPOINT before_quota_insert');
      await expect(
        client.query(
          `INSERT INTO org_usage_quotas (org_id, plan_tier, monthly_run_limit) VALUES ($1::uuid, 'enterprise', 999999)`,
          [TEST_ORG_ID]
        )
      ).rejects.toThrow(/row-level security policy/i);
      await client.query('ROLLBACK TO SAVEPOINT before_quota_insert');

      // Member CANNOT mint organization API keys
      await client.query('SAVEPOINT before_api_key_insert');
      await expect(
        client.query(
          `INSERT INTO api_keys (org_id, name, key_prefix, key_hash) VALUES ($1::uuid, 'rogue', 'qf_rogue', 'deadbeef')`,
          [TEST_ORG_ID]
        )
      ).rejects.toThrow(/row-level security policy/i);
      await client.query('ROLLBACK TO SAVEPOINT before_api_key_insert');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    // Verify SECURITY DEFINER RPCs pin search_path
    const rpcCfg = await pgCluster.pool.query(
      `SELECT proname, proconfig FROM pg_proc
       WHERE proname IN ('qaforge_claim_next_audit_job', 'qaforge_consume_monthly_quota')`
    );
    expect(rpcCfg.rows).toHaveLength(2);
    for (const row of rpcCfg.rows) {
      expect(Array.isArray(row.proconfig) ? row.proconfig.join(',') : '').toContain('search_path=');
    }
  });
});
