// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildR2ConfigFromEnv,
  createR2PresignedGetUrl,
  signR2RequestHeaders,
} from '../../src/engine/r2Storage';
import {
  isPrivateOrLoopbackHostname,
  scrubSecrets,
  validateCrawlTargetUrl,
} from '../../src/engine/urlSecurity';
import { createPostgresBroker, isTransientPgError } from '../../worker/broker/postgresBroker.mjs';
import { createRedisStreamsBroker } from '../../worker/broker/redisStreamsBroker.mjs';
import { startExecutor } from '../../worker/executor/main.mjs';
import { createJobScratch } from '../../worker/executor/scratch.mjs';
import {
  checkDistributedRateLimit,
  createServiceCircuitBreaker,
} from '../../worker/infraResilience.mjs';
import { resolveAndPinTargetUrl, safeOutboundFetch } from '../../worker/networkGuard.mjs';
import { streamScratchFileToR2Multipart } from '../../worker/storage/r2Multipart.mjs';
import {
  startEphemeralPostgres,
  startEphemeralRedis,
  startMockR2Server,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from '../../scripts/lib/testInfra.mjs';

describe('Wave 1: Security, SSRF Pinning, Secrets Scrubbing & Distributed Execution', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;
  let redisCluster: Awaited<ReturnType<typeof startEphemeralRedis>>;
  let mockR2: Awaited<ReturnType<typeof startMockR2Server>>;

  beforeAll(async () => {
    [pgCluster, redisCluster, mockR2] = await Promise.all([
      startEphemeralPostgres(),
      startEphemeralRedis(),
      startMockR2Server(),
    ]);
  }, 30_000);

  afterAll(async () => {
    await Promise.all([pgCluster?.stop(), redisCluster?.stop(), mockR2?.stop()]);
  }, 20_000);

  it('blocks IPv4-mapped IPv6, decimal, hex, octal, CGNAT, ULA, and redirect hop-2 to metadata SSRF', async () => {
    const blockedUrls = [
      'http://[::ffff:127.0.0.1]/admin',
      'http://2130706433/admin',
      'http://0x7f.1/admin',
      'http://0177.0.0.1/admin',
      'http://[fc00::1]/internal',
      'http://100.64.0.10/internal',
      'http://169.254.169.254/latest/meta-data/',
    ];

    for (const raw of blockedUrls) {
      const check = validateCrawlTargetUrl(raw, { allowLocalhost: false });
      expect(check.valid, `Expected SSRF block for ${raw}`).toBe(false);
    }

    expect(isPrivateOrLoopbackHostname('0x7f.1')).toBe(true);
    expect(isPrivateOrLoopbackHostname('0177.0.0.1')).toBe(true);
    expect(isPrivateOrLoopbackHostname('2130706433')).toBe(true);
    expect(isPrivateOrLoopbackHostname('[::ffff:7f00:1]')).toBe(true);

    // Redirect chain: public hop 1 -> http://169.254.169.254/ blocked at hop 2
    const redirectResult = await safeOutboundFetch(
      'https://hooks.public-example.test/start',
      { validateCrawlTargetUrl, isPrivateIpAddress: isPrivateOrLoopbackHostname },
      {
        lookupFn: async (hostname) => {
          if (hostname === 'hooks.public-example.test') {
            return [{ address: '93.184.216.34', family: 4 }];
          }
          return [{ address: '169.254.169.254', family: 4 }];
        },
        transportFn: async (url) => {
          expect(url.hostname).toBe('hooks.public-example.test');
          return {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest/meta-data/' },
            body: Buffer.alloc(0),
          };
        },
      }
    );

    expect(redirectResult.ok).toBe(false);
    if (!redirectResult.ok) {
      expect(redirectResult.blocked).toBe(true);
      expect(redirectResult.hop).toBe(2);
    }
  });

  it('pins DNS IP once per hop to prevent DNS rebinding', async () => {
    let lookups = 0;
    const pinnedIpsUsed: Array<string | null> = [];
    const lookupFn = async () => {
      lookups += 1;
      // Flip DNS record to loopback on any subsequent lookup
      return lookups === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    };

    const first = await resolveAndPinTargetUrl(
      'https://rebind.public-example.test/api',
      { validateCrawlTargetUrl, isPrivateIpAddress: isPrivateOrLoopbackHostname },
      { lookupFn }
    );
    expect(first.valid).toBe(true);
    if (first.valid) {
      expect(first.pinnedIp).toBe('93.184.216.34');
    }

    const res = await safeOutboundFetch(
      'https://rebind.public-example.test/api',
      { validateCrawlTargetUrl, isPrivateIpAddress: isPrivateOrLoopbackHostname },
      {
        lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        transportFn: async (_url, pinnedIp) => {
          pinnedIpsUsed.push(pinnedIp);
          return { status: 200, headers: {}, body: Buffer.from('ok') };
        },
      }
    );
    expect(res.ok).toBe(true);
    expect(pinnedIpsUsed).toEqual(['93.184.216.34']);
  });

  it('scrubs auth headers, cookies, bearer tokens, passwords/OTPs, and sensitive query params before persistence', async () => {
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: scrubSecrets,
    });
    try {
      const { jobId } = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: {
          id: TEST_PROJECT_ID,
          name: 'Secret Target',
          baseUrl: 'https://example.com/callback?token=secret_q_val&ok=1',
        },
        options: {
          headers: {
            Authorization: 'Bearer super-secret-jwt-123',
            Cookie: 'sessionid=xyz999',
            'Set-Cookie': 'sid=abc789; HttpOnly',
          },
        },
      });

      const claimed = await broker.claim('worker-scrub', 15_000);
      expect(claimed).not.toBeNull();
      if (!claimed) return;

      await broker.appendEvent(
        jobId,
        {
          level: 'info',
          type: 'log',
          data: {
            line: 'Authorization: Bearer tok_12345 visited https://app.dev/auth?secret=topsecret1&code=otp999&safe=yes',
            formField: { type: 'password', value: 'MyPass!123' },
            otpInput: { name: 'otp', value: '482910' },
          },
        },
        claimed.leaseVersion
      );

      await broker.complete(claimed.jobId, claimed.leaseVersion, {
        run: {
          id: 'run-scrub-1',
          targetUrl: 'https://app.dev/cb?sig=hmac_raw_999&auth=abc123&page=home',
        },
      });

      const events = await broker.listEventsAfter(jobId, 0);
      const job = await broker.getJob(jobId);
      const serialized = JSON.stringify({ events, job });

      expect(serialized).not.toContain('super-secret-jwt-123');
      expect(serialized).not.toContain('sessionid=xyz999');
      expect(serialized).not.toContain('sid=abc789');
      expect(serialized).not.toContain('tok_12345');
      expect(serialized).not.toContain('topsecret1');
      expect(serialized).not.toContain('otp999');
      expect(serialized).not.toContain('MyPass!123');
      expect(serialized).not.toContain('482910');
      expect(serialized).not.toContain('hmac_raw_999');
      expect(serialized).toContain('[redacted]');
    } finally {
      await broker.close();
    }
  });

  it('streams multi-part R2 uploads from scratch and aborts cleanly on cancellation without orphans', async () => {
    const r2Config = buildR2ConfigFromEnv(mockR2.envVars)!;
    const scratch = createJobScratch('job-mp-1');
    try {
      const payload = Buffer.alloc(200 * 1024, 0x61); // 200 KiB across 64 KiB parts (4 parts)
      const filePath = await scratch.writeFile('trace.zip', payload);

      const uploaded = await streamScratchFileToR2Multipart({
        config: r2Config,
        filePath,
        objectKey: 'runs/r-mp-1/trace.zip',
        contentType: 'application/zip',
        signRequest: signR2RequestHeaders,
        createPresignedGetUrl: createR2PresignedGetUrl,
        partSizeBytes: 64 * 1024,
        deleteAfterUpload: true,
      });

      expect(uploaded.partsCount).toBe(4);
      expect(uploaded.bytes).toBe(200 * 1024);
      expect(mockR2.objects.get('runs/r-mp-1/trace.zip')?.body.byteLength).toBe(200 * 1024);
      expect(mockR2.activeMultipartUploads.size).toBe(0);

      // Simulate SIGKILL / abort mid-upload: partial multipart upload must abort cleanly
      const abortPath = await scratch.writeFile('aborted.webm', payload);
      const ac = new AbortController();
      let seenUploadId = '';
      await expect(
        streamScratchFileToR2Multipart({
          config: r2Config,
          filePath: abortPath,
          objectKey: 'runs/r-mp-abort/replay.webm',
          contentType: 'video/webm',
          signRequest: signR2RequestHeaders,
          partSizeBytes: 64 * 1024,
          signal: ac.signal,
          onUploadStarted: (id) => {
            seenUploadId = id;
            ac.abort();
          },
        })
      ).rejects.toThrow(/abort/i);

      expect(mockR2.abortedUploadIds.has(seenUploadId)).toBe(true);
      expect(mockR2.activeMultipartUploads.size).toBe(0);
    } finally {
      await scratch.cleanup();
    }
  });

  it('enforces idempotency, fenced zombie lease rejection, DB-clock lease expiry under clock skew, and SIGTERM lease release without incrementing attempt', async () => {
    const broker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: scrubSecrets,
    });
    try {
      // 1. Idempotent enqueue
      const first = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://app.test' },
        idempotencyKey: 'repo:sha-123:preview',
      });
      const dup = await broker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://app.test' },
        idempotencyKey: 'repo:sha-123:preview',
      });
      expect(first.deduped).toBe(false);
      expect(dup.deduped).toBe(true);
      expect(dup.jobId).toBe(first.jobId);

      // 2. Claim -> force DB lease expiry (unaffected by ±2min worker clock) -> reap -> reclaim
      const worker1Claim = await broker.claim('exec-zombie', 30_000);
      expect(worker1Claim?.jobId).toBe(first.jobId);
      const v1 = worker1Claim!.leaseVersion;

      // Simulate worker clock skew (-2 min) while DB NOW() moves past lease_expires_at
      await pgCluster.pool.query(
        `UPDATE audit_jobs SET lease_expires_at = NOW() - interval '2 seconds' WHERE id = $1::uuid`,
        [first.jobId]
      );

      const reaped = await broker.reapExpiredLeases();
      expect(reaped.reclaimed).toBe(1);

      const worker2Claim = await broker.claim('exec-healthy', 30_000);
      expect(worker2Claim?.jobId).toBe(first.jobId);
      expect(worker2Claim?.attempt).toBe(1);
      expect(worker2Claim?.leaseVersion).toBeGreaterThan(v1);

      // Zombie executor trying complete/fail/appendEvent with old leaseVersion is fenced out
      const zombieComplete = await broker.complete(first.jobId, v1, { run: { id: 'bad-run' } });
      expect(zombieComplete).toBe(false);
      await expect(
        broker.appendEvent(first.jobId, { type: 'log', data: { line: 'zombie' } }, v1)
      ).rejects.toThrow(/Fenced appendEvent rejected/);

      // 3. SIGTERM releaseLeaseOnShutdown resets status to queued WITHOUT incrementing attempt
      const released = await broker.releaseLeaseOnShutdown(first.jobId, worker2Claim!.leaseVersion);
      expect(released).toBe(true);
      const afterRelease = await broker.getJob(first.jobId);
      expect(afterRelease?.status).toBe('queued');
      expect(afterRelease?.attempt).toBe(1);

      // Clean up this test job to succeeded so it doesn't interfere with later claim checks
      const worker3Claim = await broker.claim('exec-cleanup', 30_000);
      expect(
        await broker.complete(worker3Claim!.jobId, worker3Claim!.leaseVersion, {
          run: { id: 'ok' },
        })
      ).toBe(true);
    } finally {
      await broker.close();
    }
  });

  it('backs off with jitter on Postgres pool exhaustion and falls back gracefully when Redis is unavailable', async () => {
    expect(
      isTransientPgError(
        Object.assign(new Error('sorry, too many clients already'), { code: '53300' })
      )
    ).toBe(true);

    let claimCalls = 0;
    const flakyBroker = {
      enqueue: async () => ({ jobId: 'j1', deduped: false }),
      claim: async () => {
        claimCalls += 1;
        if (claimCalls < 3) {
          throw Object.assign(new Error('too many clients'), { code: '53300' });
        }
        return null;
      },
      heartbeat: async () => ({ ok: true, cancelRequested: false }),
      complete: async () => true,
      fail: async () => true,
      markCancelled: async () => true,
      releaseLeaseOnShutdown: async () => true,
      requestCancel: async () => ({ found: false, cancelRequested: false }),
      appendEvent: async () => 1,
      getJob: async () => null,
      listEventsAfter: async () => [],
      subscribeEvents: async () => async () => {},
      waitForWork: async (ms: number) => {
        await new Promise((r) => setTimeout(r, Math.min(ms, 40)));
      },
      recordArtifact: async () => {},
      getQueueDepth: async () => 0,
      reapExpiredLeases: async () => ({ reclaimed: 0, deadLettered: 0 }),
      close: async () => {},
    };

    const executor = startExecutor({
      broker: flakyBroker,
      engine: {},
      idleWaitMs: 50,
    });
    await new Promise((r) => setTimeout(r, 900));
    await executor.stop();
    expect(claimCalls).toBeGreaterThanOrEqual(2);

    // Redis Streams broker works cleanly with live Redis, and falls back to Postgres when Redis is down
    const pgBroker = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: scrubSecrets,
    });
    const liveRedisBroker = createRedisStreamsBroker({
      redisUrl: redisCluster.redisUrl,
      postgresBroker: pgBroker,
    });
    try {
      const { jobId } = await liveRedisBroker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://redis-live.test' },
      });
      const c1 = await liveRedisBroker.claim('redis-exec-1', 15_000);
      expect(c1?.jobId).toBe(jobId);
      expect(
        await liveRedisBroker.complete(jobId, c1!.leaseVersion, { run: { id: 'r-redis-1' } })
      ).toBe(true);
    } finally {
      await liveRedisBroker.close();
    }

    const pgBroker2 = createPostgresBroker({
      connectionString: pgCluster.connectionString,
      scrubFn: scrubSecrets,
    });
    const fallbackRedisBroker = createRedisStreamsBroker({
      redisUrl: 'redis://127.0.0.1:1',
      postgresBroker: pgBroker2,
    });
    try {
      // Unreachable Redis still persists & executes via authoritative Postgres + memory limiter
      const { jobId } = await fallbackRedisBroker.enqueue({
        orgId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        project: { id: TEST_PROJECT_ID, baseUrl: 'https://redis-down.test' },
      });
      const c2 = await fallbackRedisBroker.claim('pg-fallback-exec', 15_000);
      expect(c2?.jobId).toBe(jobId);
      expect(
        await fallbackRedisBroker.complete(jobId, c2!.leaseVersion, { run: { id: 'r-pg-fb' } })
      ).toBe(true);

      const rate = await checkDistributedRateLimit({
        memoryBuckets: new Map(),
        clientKey: '198.51.100.1',
        limit: 10,
        redisUrl: 'http://127.0.0.1:1',
        redisToken: 'none',
        circuitBreaker: createServiceCircuitBreaker('redis-down', {
          failureThreshold: 1,
          resetTimeoutMs: 5_000,
        }),
      });
      expect(rate.source).toBe('memory');
      expect(rate.allowed).toBe(true);
    } finally {
      await fallbackRedisBroker.close();
    }
  });
});
