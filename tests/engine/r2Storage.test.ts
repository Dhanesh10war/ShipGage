import { describe, expect, it, vi } from 'vitest';
import {
  buildR2ConfigFromEnv,
  createR2PresignedGetUrl,
  signR2PutHeaders,
  uploadRunArtifactsToR2,
} from '../../src/engine/r2Storage';
import type { TestRun } from '../../src/types';

const sampleConfig = {
  accountId: 'acc123456',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  bucket: 'qaforge-artifacts',
  publicBaseUrl: 'https://cdn.qaforge.dev',
};

describe('Cloudflare R2 SigV4 Storage Client', () => {
  it('parses R2 configuration cleanly from env vars', () => {
    expect(buildR2ConfigFromEnv({})).toBeNull();
    const cfg = buildR2ConfigFromEnv({
      R2_ACCOUNT_ID: 'acc1',
      R2_ACCESS_KEY_ID: 'key1',
      R2_SECRET_ACCESS_KEY: 'sec1',
      R2_BUCKET: 'bucket1',
      R2_PUBLIC_URL: 'https://artifacts.qaforge.dev/',
    });
    expect(cfg).toEqual({
      accountId: 'acc1',
      accessKeyId: 'key1',
      secretAccessKey: 'sec1',
      bucket: 'bucket1',
      publicBaseUrl: 'https://artifacts.qaforge.dev',
    });
  });

  it('produces valid AWS4-HMAC-SHA256 authorization headers', async () => {
    const signed = await signR2PutHeaders({
      config: sampleConfig,
      objectKey: 'runs/run-1/replay.webm',
      body: new Uint8Array([1, 2, 3, 4]),
      contentType: 'video/webm',
      timestamp: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(signed.endpoint).toBe(
      'https://acc123456.r2.cloudflarestorage.com/qaforge-artifacts/runs/run-1/replay.webm'
    );
    expect(signed.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261206\/auto\/s3\/aws4_request/
    );
    expect(signed.headers['x-amz-date']).toBe('20261206T000000Z');
  });

  it('uploads WebM replay video and defect PNG screenshots to R2', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
    })) as unknown as typeof fetch;

    const run: TestRun = {
      id: 'run-r2',
      projectId: 'proj-1',
      projectName: 'Acme',
      targetUrl: 'https://acme.dev',
      triggerType: 'MANUAL',
      status: 'FAILED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 1,
      actionsExecutedCount: 2,
      defectsCount: 1,
      intermittentWarningsCount: 0,
      durationMs: 1200,
      crawlNodes: [],
      steps: [],
      replayVideoUrl: `data:video/webm;base64,${btoa('fake-webm-bytes')}`,
      defects: [
        {
          id: 'def-1',
          testRunId: 'run-r2',
          type: 'Console',
          prdType: 'CONSOLE_ERROR',
          severity: 'HIGH',
          verificationStatus: 'VERIFIED_DEFECT',
          reproductionCount: 2,
          reproducedSuccessfully: true,
          errorMessage: 'Crash',
          pageUrl: 'https://acme.dev',
          failingLocator: "page.getByRole('button')",
          screenshotUrl: `data:image/png;base64,${btoa('fake-png-bytes')}`,
          reproductionSteps: [],
          snapshots: [],
          createdAt: '2026-12-06T00:00:00.000Z',
        },
      ],
      scripts: [],
      logs: [],
      startedAt: '2026-12-06T00:00:00.000Z',
    };

    const result = await uploadRunArtifactsToR2({
      run,
      config: sampleConfig,
      fetchFn: fetchMock,
    });

    expect(result.uploadedUrls).toEqual([
      'https://cdn.qaforge.dev/runs/run-r2/replay.webm',
      'https://cdn.qaforge.dev/runs/run-r2/defects/def-1.png',
    ]);
    expect(result.run.replayVideoUrl).toBe('https://cdn.qaforge.dev/runs/run-r2/replay.webm');
    expect(result.run.defects[0].screenshotUrl).toBe(
      'https://cdn.qaforge.dev/runs/run-r2/defects/def-1.png'
    );
  });

  it('generates AWS SigV4 presigned GET URLs when private R2 buckets omit publicBaseUrl', async () => {
    const privateCfg = { ...sampleConfig, publicBaseUrl: undefined };
    const signedUrl = await createR2PresignedGetUrl({
      config: privateCfg,
      objectKey: 'runs/run-1/replay.webm',
      expiresInSec: 3600,
      timestamp: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(signedUrl).toContain('X-Amz-Algorithm=AWS4-HMAC-SHA256');
    expect(signedUrl).toContain('X-Amz-Expires=3600');
    expect(signedUrl).toContain('X-Amz-Signature=');
  });
});
