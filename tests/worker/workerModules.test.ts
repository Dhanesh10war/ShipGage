import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  extractPullRequestAuditTarget,
  verifyGitHubWebhookSignature,
} from '../../worker/githubWebhook.mjs';
import { isAuthorizedWorkerRequest, resolveWorkerSecretFromEnv } from '../../worker/kmsVault.mjs';
import { runScheduledAudits } from '../../worker/scheduler.mjs';
import { createWorkerServer } from '../../worker/server.mjs';

describe('QAForge Production Worker Modules', () => {
  it('verifies GitHub HMAC-SHA256 signatures and extracts PR preview URLs', () => {
    const secret = 'whsec_qaforge_123';
    const body = Buffer.from(
      JSON.stringify({
        action: 'synchronize',
        repository: { full_name: 'acme/web' },
        pull_request: {
          number: 88,
          body: 'Preview deployed at https://pr-88.acme.pages.dev/dashboard for review.',
        },
      })
    );
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');

    expect(verifyGitHubWebhookSignature(body, sig, secret)).toBe(true);
    expect(verifyGitHubWebhookSignature(body, 'sha256=deadbeef', secret)).toBe(false);

    const target = extractPullRequestAuditTarget('pull_request', JSON.parse(body.toString('utf8')));
    expect(target?.triggerType).toBe('CI_PULL_REQUEST');
    expect(target?.project.baseUrl).toBe('https://pr-88.acme.pages.dev/dashboard');
    expect(target?.project.githubRepo).toBe('acme/web');
  });

  it('resolves KMS/vault secrets and validates bearer auth headers', () => {
    expect(
      resolveWorkerSecretFromEnv({ QAFORGE_KMS_MASTER_KEY: 'kms-key', QAFORGE_VAULT_SECRET: 'v' })
    ).toBe('kms-key');
    expect(
      isAuthorizedWorkerRequest(
        { authorization: 'Bearer super-secret' },
        { QAFORGE_WORKER_SECRET: 'super-secret' }
      )
    ).toBe(true);
    expect(
      isAuthorizedWorkerRequest(
        { authorization: 'Bearer wrong' },
        { QAFORGE_WORKER_SECRET: 'super-secret' }
      )
    ).toBe(false);
  });

  it('runs nightly cron audits and notifies Slack only for verified defects', async () => {
    const notifySlack = vi.fn(async () => ({ via: 'direct-webhook' }));
    const summary = await runScheduledAudits({
      projects: [
        {
          id: 'p1',
          name: 'Checkout',
          baseUrl: 'https://checkout.dev',
          slackWebhookUrl: 'https://hooks.slack.com/services/T/B/S',
        },
      ],
      runAuditFn: async (proj: Record<string, unknown>) => ({
        id: 'run-cron-1',
        projectId: proj.id,
        projectName: proj.name,
        targetUrl: proj.baseUrl,
        status: 'FAILED',
        defectsCount: 1,
        defects: [
          { id: 'd1', verificationStatus: 'VERIFIED_DEFECT', errorMessage: 'HTTP 500' },
          { id: 'd2', verificationStatus: 'INTERMITTENT_WARNING', errorMessage: 'Flaky' },
        ],
      }),
      notifySlackFn: notifySlack,
    });

    expect(summary.totalProjects).toBe(1);
    expect(summary.failedRuns).toBe(1);
    expect(notifySlack).toHaveBeenCalledTimes(1);
  });

  it('serves /health, enforces bearer auth, and writes local artifacts on /audit', async () => {
    const tmpArtifacts = fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-worker-test-'));
    const server = await createWorkerServer({
      artifactDir: tmpArtifacts,
      env: { QAFORGE_WORKER_SECRET: 'worker-token-1' },
      engine: {
        buildR2ConfigFromEnv: () => null,
        uploadRunArtifactsToR2: async () => {
          throw new Error('not expected');
        },
        isValidGitHubRepoSlug: (r: string) => /.+\/.+/.test(r),
        runPlaywrightAudit: async (proj: { id: string; name: string; baseUrl: string }) => ({
          id: 'run-http-1',
          projectId: proj.id,
          projectName: proj.name,
          targetUrl: proj.baseUrl,
          status: 'PASSED',
          defectsCount: 0,
          defects: [],
          scripts: [],
          replayVideoUrl: `data:video/webm;base64,${Buffer.from('webm-data').toString('base64')}`,
        }),
        dispatchSlackAlert: async () => {},
      },
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
      expect(health.ok).toBe(true);
      expect(health.service).toBe('qaforge-worker');

      const unauth = await fetch(`http://127.0.0.1:${port}/audit`, {
        method: 'POST',
        body: JSON.stringify({ project: { id: '1', name: 'A', baseUrl: 'https://a.dev' } }),
      });
      expect(unauth.status).toBe(401);

      const auditRes = await fetch(`http://127.0.0.1:${port}/audit`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer worker-token-1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ project: { id: '1', name: 'A', baseUrl: 'https://a.dev' } }),
      });
      expect(auditRes.status).toBe(200);
      const runPayload = (await auditRes.json()) as { replayVideoUrl?: string };
      expect(runPayload.replayVideoUrl).toMatch(
        new RegExp(`^http://127\\.0\\.0\\.1:${port}/artifacts/run-http-1/replay\\.webm$`)
      );

      const videoRes = await fetch(runPayload.replayVideoUrl!);
      expect(videoRes.status).toBe(200);
      expect(videoRes.headers.get('content-type')).toBe('video/webm');
    } finally {
      server.close();
      fs.rmSync(tmpArtifacts, { recursive: true, force: true });
    }
  });
});
