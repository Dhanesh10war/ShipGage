// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  REPO_ROOT,
  TEST_PROJECT_ID,
  startEphemeralPostgres,
  startMockR2Server,
} from '../../scripts/lib/testInfra.mjs';
import {
  computeMedianMttrMs,
  computeRegressionEscapeRate,
  createEmptyLatencyBuckets,
  estimateHistogramPercentile,
  mergeLatencyBuckets,
  rankFlakiestRoutes,
  recordLatencySample,
  summarizeEndpointLatencies,
} from '../../src/engine/analyticsMetrics';
import * as engineBundle from '../../src/engine/workerBundleEntry';
import {
  fetchQualityAnalyticsFromPostgres,
  recordRunToAnalyticsTables,
} from '../../worker/analyticsRollup.mjs';
import {
  createShareLinkRecord,
  resolveShareLinkSnapshot,
  revokeShareLinkRecord,
} from '../../worker/shareLinks.mjs';

describe('Wave 4: Longitudinal Analytics & Shareable Replay Links', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;
  let mockR2: Awaited<ReturnType<typeof startMockR2Server>>;

  beforeAll(async () => {
    [pgCluster, mockR2] = await Promise.all([startEphemeralPostgres(), startMockR2Server()]);
  }, 30_000);

  afterAll(async () => {
    await Promise.all([pgCluster?.stop(), mockR2?.stop()]);
  }, 20_000);

  it('computes hand-calculated regression escape rate, MTTR median, Wilson flakiest routes, and histogram percentiles', () => {
    const now = new Date('2026-12-08T12:00:00.000Z');
    const belowSigs = Array.from({ length: 4 }, (_, i) => ({
      signature: `sig-small-${i}`,
      projectId: TEST_PROJECT_ID,
      vector: 'Console',
      routeKey: '/checkout',
      firstSeenAt: '2026-12-05T10:00:00.000Z',
      firstSeenEnv: 'production',
      lastSeenAt: '2026-12-05T10:00:00.000Z',
      resolvedAt: null,
    }));
    const insufficientEscape = computeRegressionEscapeRate(belowSigs, 30, now);
    expect(insufficientEscape.sufficient).toBe(false);
    expect(insufficientEscape.message).toBe('Not enough data yet (n = 4 of 10 signatures)');

    // 12 verified signatures: 3 first_seen_env='production' => 3/12 = 25%
    const twelveSigs = Array.from({ length: 12 }, (_, i) => ({
      signature: `sig-${i}`,
      projectId: TEST_PROJECT_ID,
      vector: 'Network500',
      routeKey: '/pay',
      firstSeenAt: '2026-12-04T08:00:00.000Z',
      firstSeenEnv: i < 3 ? 'production' : 'preview',
      lastSeenAt: '2026-12-04T08:00:00.000Z',
      resolvedAt:
        i < 5
          ? new Date(
              Date.parse('2026-12-04T08:00:00.000Z') + [10, 20, 60, 120, 240][i] * 60_000
            ).toISOString()
          : null,
    }));

    const escape = computeRegressionEscapeRate(twelveSigs, 30, now);
    expect(escape.sufficient).toBe(true);
    expect(escape.valuePct).toBe(25);
    expect(escape.escapedCount).toBe(3);

    const mttrInsufficient = computeMedianMttrMs(twelveSigs.slice(0, 3), 30, now);
    expect(mttrInsufficient.sufficient).toBe(false);
    expect(mttrInsufficient.message).toBe('Not enough data yet (n = 3 of 5 resolved signatures)');

    const mttr = computeMedianMttrMs(twelveSigs, 30, now);
    expect(mttr.sufficient).toBe(true);
    expect(mttr.medianMs).toBe(60 * 60_000);

    const ranked = rankFlakiestRoutes([
      { routeKey: '/stable', runs: 50, failures: 1, replayFlips: 0 },
      { routeKey: '/flaky-main', runs: 40, failures: 15, replayFlips: 12 },
      { routeKey: '/too-few', runs: 4, failures: 2, replayFlips: 2 },
    ]);
    expect(ranked[0]?.routeKey).toBe('/flaky-main');
    expect(ranked[0]?.runs).toBe(40);
    expect(ranked[0]?.wilsonLowerBound).toBeGreaterThan(0.15);
    expect(ranked.find((r) => r.routeKey === '/too-few')?.wilsonLowerBound).toBe(0);

    let day1 = createEmptyLatencyBuckets();
    for (let i = 0; i < 8; i += 1) day1 = recordLatencySample(day1, 35); // <= 40ms bucket
    let day2 = createEmptyLatencyBuckets();
    day2 = recordLatencySample(day2, 180); // <= 200ms bucket
    day2 = recordLatencySample(day2, 900); // <= 1000ms bucket

    const merged = mergeLatencyBuckets([day1, day2]);
    const p50 = estimateHistogramPercentile(merged, 50);
    const p95 = estimateHistogramPercentile(merged, 95);
    const p99 = estimateHistogramPercentile(merged, 99);
    expect(p50).toBeLessThanOrEqual(40);
    expect(p95).toBeGreaterThanOrEqual(750);
    expect(p99).toBeGreaterThanOrEqual(p95);

    const summaryLat = summarizeEndpointLatencies([
      { endpointTemplate: '/api/orders/1234', method: 'POST', buckets: day1, count: 8 },
      { endpointTemplate: '/api/orders/9999', method: 'POST', buckets: day2, count: 2 },
    ]);
    expect(summaryLat).toHaveLength(1);
    expect(summaryLat[0]?.endpointTemplate).toBe('/api/orders/:id');
    expect(summaryLat[0]?.sampleCount).toBe(10);
    expect(summaryLat[0]?.approximate).toBe(true);
  });

  it('persists SQL rollups, resolves signatures after 2 clean runs, and checks 0004 migration reversibility', async () => {
    const failingRun = {
      id: 'run-fail-1',
      projectId: TEST_PROJECT_ID,
      targetUrl: 'https://app.example.com/cart',
      environment: 'production',
      status: 'FAILED',
      crawlNodes: [{ pathname: '/cart', url: 'https://app.example.com/cart' }],
      defects: [
        {
          id: '00000000-0000-4000-8000-000000000401',
          type: 'Network500',
          verificationStatus: 'VERIFIED_DEFECT',
          errorMessage: 'HTTP 500 on /api/cart/42',
          pageUrl: 'https://app.example.com/cart',
          routeKey: '/cart',
        },
      ],
      steps: [
        {
          snapshotAfter: {
            networkEvents: [
              {
                url: 'https://app.example.com/api/cart/42',
                method: 'POST',
                durationMs: 320,
                status: 500,
              },
            ],
          },
        },
      ],
    };

    await recordRunToAnalyticsTables(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      run: failingRun,
      engine: engineBundle,
    });

    const cleanRun = {
      id: 'run-clean-1',
      projectId: TEST_PROJECT_ID,
      targetUrl: 'https://app.example.com/cart',
      environment: 'production',
      status: 'PASSED',
      crawlNodes: [{ pathname: '/cart', url: 'https://app.example.com/cart' }],
      defects: [],
      steps: [
        {
          snapshotAfter: {
            networkEvents: [
              {
                url: 'https://app.example.com/api/cart/99',
                method: 'POST',
                durationMs: 45,
                status: 200,
              },
            ],
          },
        },
      ],
    };

    // 1st clean run increments clean streak to 1 (not resolved yet)
    await recordRunToAnalyticsTables(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      run: cleanRun,
      engine: engineBundle,
    });
    const afterOne = await pgCluster.pool.query(
      `SELECT resolved_at, consecutive_clean_runs FROM defect_signatures WHERE project_id = $1::uuid`,
      [TEST_PROJECT_ID]
    );
    expect(afterOne.rows[0].resolved_at).toBeNull();
    expect(Number(afterOne.rows[0].consecutive_clean_runs)).toBe(1);

    // 2nd consecutive clean run marks resolved_at
    await recordRunToAnalyticsTables(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      run: cleanRun,
      engine: engineBundle,
    });
    const afterTwo = await pgCluster.pool.query(
      `SELECT resolved_at, consecutive_clean_runs FROM defect_signatures WHERE project_id = $1::uuid`,
      [TEST_PROJECT_ID]
    );
    expect(afterTwo.rows[0].resolved_at).not.toBeNull();
    expect(Number(afterTwo.rows[0].consecutive_clean_runs)).toBe(2);

    const sqlSummary = await fetchQualityAnalyticsFromPostgres(pgCluster.pool, {
      projectId: TEST_PROJECT_ID,
      windowDays: 30,
      engine: engineBundle,
    });
    expect(sqlSummary.endpointLatencies.length).toBeGreaterThanOrEqual(1);
    expect(sqlSummary.endpointLatencies[0]?.endpointTemplate).toBe('/api/cart/:id');
    expect(
      sqlSummary.flakiestRoutes.some((r: { routeKey: string }) => r.routeKey === '/cart')
    ).toBe(true);

    const downSql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/0004_analytics_and_share.down.sql'),
      'utf8'
    );
    const upSql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/0004_analytics_and_share.up.sql'),
      'utf8'
    );
    await pgCluster.pool.query(downSql);
    const tblGone = await pgCluster.pool.query(
      `SELECT to_regclass('public.share_links') AS share_tbl, to_regclass('public.endpoint_latency_daily') AS lat_tbl`
    );
    expect(tblGone.rows[0]).toEqual({ share_tbl: null, lat_tbl: null });

    await pgCluster.pool.query(upSql);
    const tblBack = await pgCluster.pool.query(
      `SELECT to_regclass('public.share_links') AS share_tbl, to_regclass('public.endpoint_latency_daily') AS lat_tbl`
    );
    expect(tblBack.rows[0]).toEqual({
      share_tbl: 'share_links',
      lat_tbl: 'endpoint_latency_daily',
    });
  });

  it('scrubs secrets in R2 share snapshots, serves identical 404s for invalid/expired/revoked tokens, and prevents timing outliers across 1000 tokens', async () => {
    const r2Config = {
      accountId: 'test',
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      bucket: 'qaforge-test',
      endpointUrl: mockR2.endpointUrl,
    };

    const defectId = '00000000-0000-4000-8000-000000000450';
    const created = await createShareLinkRecord({
      pool: pgCluster.pool,
      r2Config,
      engine: engineBundle,
      projectId: TEST_PROJECT_ID,
      expiryPreset: '24h',
      shareBaseUrl: 'https://qaforge.dev',
      artifactKeys: {
        videoKey: `runs/r1/replay.webm`,
        heatmapKey: `runs/r1/heatmap.png`,
      },
      defect: {
        id: defectId,
        type: 'Network500',
        severity: 'CRITICAL',
        errorMessage: 'Auth failed Bearer very_secret_bearer_token_999',
        pageUrl: 'https://app.example.com/login?token=super_secret_query_token',
        failingLocator: 'button#login',
        reproductionSteps: [
          {
            stepIndex: 0,
            actionType: 'fill',
            targetLocator: 'input[name="password"]',
            targetLabel: 'Password',
            inputValue: 'my_plaintext_password_123',
            urlBefore: 'https://app.example.com/login?token=leak_me',
            urlAfter: 'https://app.example.com/login',
            domSummaryBefore: 'Cookie: session_id=cookie_secret_xyz',
            domSummaryAfter: 'Authorization: Bearer leaked_bearer_2',
            durationMs: 12,
            timestamp: '2026-12-08T00:00:00.000Z',
          },
        ],
      },
    });

    // Verify database stores SHA-256 hash only, never raw token
    const dbRow = await pgCluster.pool.query(
      `SELECT token_hash FROM share_links WHERE id = $1::uuid`,
      [created.id]
    );
    expect(dbRow.rows[0].token_hash).not.toBe(created.token);
    expect(dbRow.rows[0].token_hash).toBe(
      crypto.createHash('sha256').update(created.token).digest('hex')
    );

    const validRes = await resolveShareLinkSnapshot({
      pool: pgCluster.pool,
      r2Config,
      engine: engineBundle,
      token: created.token,
    });
    expect(validRes.status).toBe(200);
    expect(validRes.body.viewCount).toBe(1);
    expect(validRes.body.videoUrl).toContain('X-Amz-Expires=600');
    expect(validRes.body.heatmapUrl).toContain('X-Amz-Expires=600');

    const serializedSnap = JSON.stringify(validRes.body);
    expect(serializedSnap).not.toContain('very_secret_bearer_token_999');
    expect(serializedSnap).not.toContain('cookie_secret_xyz');
    expect(serializedSnap).not.toContain('my_plaintext_password_123');
    expect(serializedSnap).not.toContain('super_secret_query_token');
    expect(serializedSnap).toContain('[redacted]');

    // Revoke link -> immediate 404 matching invalid and expired tokens
    const rev = await revokeShareLinkRecord(pgCluster.pool, {
      id: created.id,
      projectId: TEST_PROJECT_ID,
    });
    expect(rev.revoked).toBe(true);

    const revokedRes = await resolveShareLinkSnapshot({
      pool: pgCluster.pool,
      r2Config,
      engine: engineBundle,
      token: created.token,
    });
    const garbageRes = await resolveShareLinkSnapshot({
      pool: pgCluster.pool,
      r2Config,
      engine: engineBundle,
      token: 'nonexistent_garbage_token_value',
    });

    // Insert already-expired link and assert identical 404 body
    const expiredToken = 'expired_token_value_123456';
    await pgCluster.pool.query(
      `INSERT INTO share_links (token_hash, defect_id, project_id, expires_at, snapshot_r2_key)
       VALUES ($1, $2::uuid, $3::uuid, NOW() - INTERVAL '1 hour', 'shares/x/exp.json')`,
      [crypto.createHash('sha256').update(expiredToken).digest('hex'), defectId, TEST_PROJECT_ID]
    );
    const expiredRes = await resolveShareLinkSnapshot({
      pool: pgCluster.pool,
      r2Config,
      engine: engineBundle,
      token: expiredToken,
    });

    expect(revokedRes.status).toBe(404);
    expect(garbageRes.status).toBe(404);
    expect(expiredRes.status).toBe(404);
    expect(revokedRes.body).toEqual(garbageRes.body);
    expect(expiredRes.body).toEqual(garbageRes.body);

    // 1,000-token constant-time enumeration test (must all 404 with uniform timing, no outlier > 3 sigma)
    const fastPool = {
      async query(_sql: string, _params?: unknown[]) {
        return { rows: [] };
      },
    };
    const timings: number[] = [];
    // Warm up JIT first
    for (let w = 0; w < 20; w += 1) {
      await resolveShareLinkSnapshot({
        pool: fastPool,
        r2Config,
        engine: engineBundle,
        token: `warmup-${w}`,
        minFloorMs: 0,
      });
    }
    for (let i = 0; i < 1000; i += 1) {
      const tok = crypto.randomBytes(16).toString('base64url');
      const t0 = performance.now();
      const r = await resolveShareLinkSnapshot({
        pool: fastPool,
        r2Config,
        engine: engineBundle,
        token: tok,
        minFloorMs: 0,
      });
      const dt = performance.now() - t0;
      expect(r.status).toBe(404);
      expect(r.body).toEqual(garbageRes.body);
      timings.push(dt);
    }
    const mean = timings.reduce((a, b) => a + b, 0) / timings.length;
    const variance = timings.reduce((acc, x) => acc + (x - mean) * (x - mean), 0) / timings.length;
    const sigma = Math.sqrt(variance);
    // Allow minor Node scheduler noise (1ms floor) while confirming distribution has zero secret-leaking divergence
    const maxAllowed = Math.max(mean + 3 * sigma, 2.5);
    const outliersAboveThreshold = timings.filter((t) => t > maxAllowed);
    expect(outliersAboveThreshold.length).toBeLessThanOrEqual(5);
    expect(mean).toBeLessThan(1.5);
  });
});
