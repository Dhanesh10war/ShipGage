// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  startEphemeralPostgres,
} from '../../scripts/lib/testInfra.mjs';
import { validateCrawlTargetUrl } from '../../src/engine/urlSecurity';
import {
  generateQaforgeWorkflowYaml,
  type CiFailThreshold,
  type CiTriggerType,
} from '../../src/lib/ciYaml';
import { createPostgresBroker } from '../../worker/broker/postgresBroker.mjs';
import {
  extractDeploymentStatusSpec,
  handleDeploymentStatusWebhook,
} from '../../worker/github/deployments.mjs';

describe('Wave 5: Deployment Webhooks, 72h Delivery Idempotency & CI Workflow Generator', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;

  beforeAll(async () => {
    pgCluster = await startEphemeralPostgres();
  }, 30_000);

  afterAll(async () => {
    await pgCluster?.stop();
  }, 20_000);

  it('parses deployment_status webhooks, deduplicates duplicate deliveries to 1 job, and rejects private IPs with a security event', async () => {
    const broker = createPostgresBroker({ pool: pgCluster.pool });

    const prodSpec = extractDeploymentStatusSpec({
      repository: { full_name: 'acme/storefront' },
      deployment: {
        id: 501,
        sha: 'abc9999',
        environment: 'Production',
        production_environment: true,
        ref: 'main',
      },
      deployment_status: {
        state: 'success',
        environment_url: 'https://storefront.vercel.app',
      },
    });
    expect(prodSpec?.environment).toBe('production');
    expect(prodSpec?.idempotencyKey).toBe('acme/storefront:abc9999:Production');

    const payload = {
      org_id: TEST_ORG_ID,
      project_id: TEST_PROJECT_ID,
      repository: { full_name: 'acme/storefront' },
      deployment: {
        id: 502,
        sha: 'deadbeef1234',
        environment: 'Preview',
        production_environment: false,
        ref: 'qaforge/fix-def-55',
      },
      deployment_status: {
        state: 'success',
        environment_url: 'https://preview-502.vercel.app',
      },
    };

    const assertPublicSafe = async (u: string) => {
      const check = validateCrawlTargetUrl(u, { allowLocalhost: false });
      return check.valid ? { valid: true } : { valid: false, reason: check.reason };
    };

    const first = await handleDeploymentStatusWebhook({
      pool: pgCluster.pool,
      broker,
      engine: {},
      deliveryId: 'gh-deliv-1001',
      payload,
      assertSafeTargetUrl: assertPublicSafe,
    });
    expect(first.statusCode).toBe(202);
    expect(first.body.queued).toBe(true);
    expect(first.body.environment).toBe('preview');
    expect(first.body.idempotencyKey).toBe('acme/storefront:deadbeef1234:Preview');

    // Duplicate X-GitHub-Delivery returns 200 no-op and creates ZERO extra jobs
    const dupByDelivery = await handleDeploymentStatusWebhook({
      pool: pgCluster.pool,
      broker,
      engine: {},
      deliveryId: 'gh-deliv-1001',
      payload,
      assertSafeTargetUrl: assertPublicSafe,
    });
    expect(dupByDelivery.statusCode).toBe(200);
    expect(dupByDelivery.body.duplicate).toBe(true);
    expect(dupByDelivery.body.noop).toBe(true);

    // Different delivery ID with same repo:sha:environment deduplicates on broker idempotency_key
    const dupByIdem = await handleDeploymentStatusWebhook({
      pool: pgCluster.pool,
      broker,
      engine: {},
      deliveryId: 'gh-deliv-1002',
      payload,
      assertSafeTargetUrl: assertPublicSafe,
    });
    expect(dupByIdem.statusCode).toBe(202);
    expect(dupByIdem.body.deduped).toBe(true);
    expect(dupByIdem.body.jobId).toBe(first.body.jobId);

    const jobCount = await pgCluster.pool.query(
      `SELECT count(*)::int AS cnt FROM audit_jobs WHERE idempotency_key = $1`,
      ['acme/storefront:deadbeef1234:Preview']
    );
    expect(jobCount.rows[0].cnt).toBe(1);

    // Adversarial private IP environment_url rejected with explicit security event
    const rejectedEvents: Array<{ type: string; reason: string }> = [];
    const ssrfAttempt = await handleDeploymentStatusWebhook({
      pool: pgCluster.pool,
      broker,
      engine: {},
      deliveryId: 'gh-deliv-ssrf-1',
      payload: {
        ...payload,
        deployment: { ...payload.deployment, sha: 'ssrf123' },
        deployment_status: {
          state: 'success',
          environment_url: 'http://169.254.169.254/latest/meta-data',
        },
      },
      assertSafeTargetUrl: assertPublicSafe,
      onSecurityRejection: (evt) => {
        rejectedEvents.push(evt);
      },
    });
    expect(ssrfAttempt.statusCode).toBe(400);
    expect(rejectedEvents).toHaveLength(1);
    expect(rejectedEvents[0]?.type).toBe('deployment_url_ssrf_blocked');
  });

  it('generates valid YAML across every trigger and threshold matrix combination', () => {
    const triggers: CiTriggerType[] = ['pull_request', 'deployment_status'];
    const thresholds: CiFailThreshold[] = ['any_verified', 'critical_only'];

    for (const trigger of triggers) {
      for (const failThreshold of thresholds) {
        const yml = generateQaforgeWorkflowYaml({
          trigger,
          baseUrl: 'https://staging.example.com',
          failThreshold,
          apiKeySecretName: 'CUSTOM_QAFORGE_KEY',
          workerUrlSecretName: 'CUSTOM_WORKER_URL',
          authCookieSecretName: 'CUSTOM_AUTH_STATE',
        });

        const parsedJson = execFileSync(
          'python3',
          [
            '-c',
            'import json, sys, yaml; obj = yaml.safe_load(sys.stdin.read()); assert isinstance(obj, dict); print(json.dumps(obj))',
          ],
          { input: yml, encoding: 'utf8' }
        );
        const parsed = JSON.parse(parsedJson) as Record<string, unknown>;
        expect(parsed.name).toBe('QAForge Verification');
        expect(parsed.permissions).toEqual({
          contents: 'read',
          checks: 'write',
          'pull-requests': 'write',
        });
        expect(yml).toContain('secrets.CUSTOM_QAFORGE_KEY');
        if (trigger === 'pull_request') {
          expect(yml).toContain('pull_request:');
          expect(yml).toContain("QAFORGE_TARGET_URL: 'https://staging.example.com'");
        } else {
          expect(yml).toContain('deployment_status:');
          expect(yml).toContain('github.event.deployment_status.environment_url');
        }
        expect(yml).toContain(
          failThreshold === 'critical_only' ? '--fail-on critical' : '--fail-on verified'
        );
      }
    }
  });

  it('verifies 0005_deployments_and_webhooks migration reversibility in Postgres', async () => {
    const downSql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/0005_deployments_and_webhooks.down.sql'),
      'utf8'
    );
    const upSql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/0005_deployments_and_webhooks.up.sql'),
      'utf8'
    );

    await pgCluster.pool.query(downSql);
    const dropped = await pgCluster.pool.query(
      `SELECT to_regclass('public.github_webhook_deliveries') AS tbl`
    );
    expect(dropped.rows[0].tbl).toBeNull();

    await pgCluster.pool.query(upSql);
    const restored = await pgCluster.pool.query(
      `SELECT to_regclass('public.github_webhook_deliveries') AS tbl`
    );
    expect(restored.rows[0].tbl).toBe('github_webhook_deliveries');
  });
});
