// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectCdpShadowAndAxInfo } from '../../src/engine/a11yParser';
import {
  approveVisualBaselineAtomically,
  evaluateAgainstLockedBaseline,
  upsertCandidateBaselineSql,
} from '../../src/engine/baselineStore';
import { computeDefectSignature, normalizeRouteKey } from '../../src/engine/defectSignature';
import { determineReplayPolicy, wilsonLowerBound } from '../../src/engine/flakeMemory';
import { encodePngRgba } from '../../src/engine/playwrightPngDiff';
import { inspectProtocolResponse } from '../../src/engine/protocolInspector';
import { verifyDefectWithReplayGate } from '../../src/engine/replayGate';
import { analyzeDefectRootCause } from '../../src/engine/rootCauseAnalyzer';
import { synthesizePlaywrightScript } from '../../src/engine/scriptSynthesizer';
import {
  loadSourceMapForBundle,
  normalizeSourceMapPath,
  parseStackTraceFrames,
  resolveFramesWithRawMap,
} from '../../src/engine/sourceMapResolver';
import {
  startEphemeralPostgres,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
} from '../../scripts/lib/testInfra.mjs';

function makeSolidPngDataUrl(
  width: number,
  height: number,
  fill: [number, number, number, number],
  patch?: { x: number; y: number; w: number; h: number; color: [number, number, number, number] }
): string {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inPatch =
        patch && x >= patch.x && x < patch.x + patch.w && y >= patch.y && y < patch.y + patch.h;
      const c = inPatch ? patch!.color : fill;
      rgba[idx] = c[0];
      rgba[idx + 1] = c[1];
      rgba[idx + 2] = c[2];
      rgba[idx + 3] = c[3];
    }
  }
  return `data:image/png;base64,${encodePngRgba(width, height, rgba).toString('base64')}`;
}

describe('Wave 2: Deep Browser Engine Intelligence (FF_ENGINE_V2)', () => {
  let pgCluster: Awaited<ReturnType<typeof startEphemeralPostgres>>;

  beforeAll(async () => {
    pgCluster = await startEphemeralPostgres();
  }, 25_000);

  afterAll(async () => {
    await pgCluster?.stop();
  }, 15_000);

  it('logs closed shadow roots as coverage gaps via CDP DOM.getDocument and Accessibility.getFullAXTree', async () => {
    const cdpResult = await detectCdpShadowAndAxInfo(
      {
        send: async (method) => {
          if (method === 'DOM.getDocument') {
            return {
              root: {
                nodeName: '#document',
                children: [
                  {
                    nodeName: 'PAYMENT-ELEMENT',
                    localName: 'payment-element',
                    shadowRoots: [{ shadowRootType: 'closed' }],
                  },
                  {
                    nodeName: 'OPEN-WIDGET',
                    localName: 'open-widget',
                    shadowRoots: [{ shadowRootType: 'open' }],
                  },
                ],
              },
            };
          }
          return { nodes: [{ nodeId: '1' }, { nodeId: '2' }] };
        },
      },
      'https://shop.test/checkout'
    );

    expect(cdpResult.openShadowRootsCount).toBe(1);
    expect(cdpResult.axNodeCount).toBe(2);
    expect(cdpResult.closedShadowGaps).toHaveLength(1);
    expect(cdpResult.closedShadowGaps[0].type).toBe('closed_shadow_root');
    expect(cdpResult.closedShadowGaps[0].selector).toBe('payment-element');
  });

  it('detects GraphQL total vs partial 2xx errors, flags only failing tRPC batch items, and skips 5 MiB bodies safely', () => {
    // GraphQL data: null + errors[]
    const gqlTotal = inspectProtocolResponse({
      url: 'https://api.app.test/graphql?token=secret_q',
      method: 'POST',
      status: 200,
      contentType: 'application/graphql-response+json',
      requestPayload: JSON.stringify({
        operationName: 'CheckoutMutation',
        query: 'mutation CheckoutMutation { pay { ok } }',
      }),
      responseBodyText: JSON.stringify({
        data: null,
        errors: [
          { message: 'Card declined', path: ['pay'], extensions: { code: 'PAYMENT_FAILED' } },
        ],
      }),
      pageUrl: 'https://app.test/checkout',
    });
    expect(gqlTotal.candidates).toHaveLength(1);
    expect(gqlTotal.candidates[0].protocolDetails?.classification).toBe('graphql_total_failure');
    expect(gqlTotal.candidates[0].endpointUrl).not.toContain('secret_q');

    // GraphQL partial data + errors[]
    const gqlPartial = inspectProtocolResponse({
      url: 'https://api.app.test/graphql',
      method: 'POST',
      status: 200,
      contentType: 'application/json',
      requestPayload: JSON.stringify({
        operationName: 'LoadDashboard',
        query: '{ user { id } feed { id } }',
      }),
      responseBodyText: JSON.stringify({
        data: { user: { id: 'u1' }, feed: null },
        errors: [{ message: 'Feed timeout', path: ['feed'], extensions: { code: 'TIMEOUT' } }],
      }),
      pageUrl: 'https://app.test/dashboard',
    });
    expect(gqlPartial.candidates).toHaveLength(1);
    expect(gqlPartial.candidates[0].protocolDetails?.classification).toBe('graphql_partial_data');

    // tRPC batch with 3 procedures where ONLY item #1 failed
    const trpcBatch = inspectProtocolResponse({
      url: 'https://app.test/api/trpc/user.me,cart.update,banner.get?batch=1',
      method: 'POST',
      status: 200,
      contentType: 'application/json',
      responseBodyText: JSON.stringify([
        { result: { data: { id: 'u1' } } },
        { error: { json: { message: 'Out of stock', data: { code: 'BAD_REQUEST' } } } },
        { result: { data: { items: [] } } },
      ]),
      pageUrl: 'https://app.test/cart',
    });
    expect(trpcBatch.candidates).toHaveLength(1);
    expect(trpcBatch.candidates[0].protocolDetails?.procedurePath).toBe('cart.update');
    expect(trpcBatch.candidates[0].protocolDetails?.errorCode).toBe('BAD_REQUEST');

    // 5 MiB JSON response skipped cleanly without parsing or OOM
    const hugeSkip = inspectProtocolResponse({
      url: 'https://app.test/api/trpc/catalog.dump',
      method: 'GET',
      status: 200,
      contentType: 'application/json',
      responseBodyBytes: 5 * 1024 * 1024,
      pageUrl: 'https://app.test/catalog',
    });
    expect(hugeSkip.candidates).toHaveLength(0);
    expect(hugeSkip.skippedGap?.type).toBe('protocol_body_skipped');
  });

  it('resolves minified stacks via source-map-js, rejects path traversal/cross-origin maps, and attaches rootCause fixHints', async () => {
    expect(normalizeSourceMapPath('../../etc/passwd')).toBeNull();
    expect(normalizeSourceMapPath('/var/app/src/secret.ts')).toBeNull();
    expect(normalizeSourceMapPath('file:///etc/shadow')).toBeNull();
    expect(normalizeSourceMapPath('webpack://app/src/components/Cart.tsx')).toBe(
      'src/components/Cart.tsx'
    );

    const rawMap = {
      version: 3,
      sources: ['webpack://app/src/checkout/pay.ts', '../../etc/passwd'],
      names: ['submitPayment'],
      mappings: 'AAAA,SAASA',
    };
    const frames = parseStackTraceFrames(
      'TypeError: Cannot read x\n    at submitPayment (https://cdn.app.test/assets/pay-a1b2c3.js:1:10)'
    );
    const { resolvedFrames, rejectedSources } = resolveFramesWithRawMap(frames, {
      ...rawMap,
      sources: ['webpack://app/src/checkout/pay.ts'],
    });
    expect(resolvedFrames).toEqual([
      expect.objectContaining({
        file: 'src/checkout/pay.ts',
        line: 1,
        column: 10,
        name: 'submitPayment',
      }),
    ]);
    expect(rejectedSources).toEqual([]);

    // Traversal entry in sources[] rejected safely
    const travRes = resolveFramesWithRawMap(frames, {
      version: 3,
      sources: ['../../etc/passwd'],
      names: ['evil'],
      mappings: 'AAAA,SAASA',
    });
    expect(travRes.resolvedFrames).toHaveLength(0);
    expect(travRes.rejectedSources).toContain('../../etc/passwd');

    // Cross-origin & internal metadata sourceMappingURL refused
    const crossOriginRefused = await loadSourceMapForBundle({
      scriptUrl: 'https://app.test/assets/main.js',
      bundleJs: 'console.log(1);\n//# sourceMappingURL=https://evil.attacker.test/main.js.map',
    });
    expect(crossOriginRefused.map).toBeNull();
    expect(crossOriginRefused.refusedReason).toMatch(/cross-origin/i);

    const ssrfRefused = await loadSourceMapForBundle({
      scriptUrl: 'http://169.254.169.254/main.js',
      bundleJs: '//# sourceMappingURL=http://169.254.169.254/main.js.map',
    });
    expect(ssrfRefused.map).toBeNull();

    const insight = analyzeDefectRootCause({
      type: 'Console',
      errorMessage: "Cannot read properties of undefined (reading 'total')",
      pageUrl: 'https://app.test/checkout',
      failingLocator: "page.getByRole('button', { name: 'Pay' })",
      resolvedFrames,
      verificationStatus: 'VERIFIED_DEFECT',
      reproductionCount: 2,
    });
    expect(insight.resolvedFrames).toEqual(resolvedFrames);
    expect(insight.fixHints?.[0]).toContain('src/checkout/pay.ts:1:10');
    expect(insight.suspectedCause).toContain('src/checkout/pay.ts:1');
  });

  it('escalates high-flake routes to 3/3 replay confirmation using Wilson lower bound and computes normalized signatures', async () => {
    expect(
      normalizeRouteKey('https://app.test/orders/9842/items/550e8400-e29b-41d4-a716-446655440000')
    ).toBe('/orders/:id/items/:id');

    const s1 = computeDefectSignature({
      projectId: 'proj-1',
      vector: 'Network500',
      routeKey: '/orders/101',
      message: 'Failed request index-AB12CD34.js in 412ms at 2026-12-08T01:02:03Z',
    });
    const s2 = computeDefectSignature({
      projectId: 'proj-1',
      vector: 'Network500',
      routeKey: '/orders/999',
      message: 'Failed request index-EF98AB76.js in 19ms at 2026-12-09T11:22:33Z',
    });
    expect(s1.signature).toBe(s2.signature);

    expect(wilsonLowerBound(0, 5)).toBe(0);
    const flakyPolicy = determineReplayPolicy({
      routeStats: { routeKey: '/orders/:id', runs: 20, failures: 8, replayFlips: 7 },
    });
    expect(flakyPolicy.requiredPasses).toBe(3);

    let attempts = 0;
    const gateRes = await verifyDefectWithReplayGate({
      candidate: {
        signature: 'Flaky:1',
        type: 'Console',
        severity: 'HIGH',
        errorMessage: 'Transient error',
        pageUrl: 'https://app.test/orders/101',
        failingLocator: 'page.goto',
        reproductionSteps: [],
        snapshots: [],
      },
      testRunId: 'run-flake-1',
      defectId: 'def-flake-1',
      projectId: 'proj-1',
      routeStats: { routeKey: '/orders/:id', runs: 20, failures: 8, replayFlips: 7 },
      replayExecutor: async (_steps, _cand, idx) => {
        attempts += 1;
        return { reproduced: idx <= 2 }; // Passes 2x then passes/fails 3rd
      },
    });
    expect(attempts).toBe(3);
    expect(gateRes.requiredPasses).toBe(3);
    expect(gateRes.verificationStatus).toBe('INTERMITTENT_WARNING');
    expect(gateRes.defect.flakeSampleSize).toBe(20);
  });

  it('enforces locked baselines with masks (ignore dynamic timestamp, fail 4px outside masks) and serializes concurrent approvals', async () => {
    const basePng = makeSolidPngDataUrl(40, 40, [255, 255, 255, 255]);
    const timestampDiffPng = makeSolidPngDataUrl(40, 40, [255, 255, 255, 255], {
      x: 2,
      y: 2,
      w: 12,
      h: 8,
      color: [0, 0, 0, 255],
    });
    const shiftOutsideMaskPng = makeSolidPngDataUrl(40, 40, [255, 255, 255, 255], {
      x: 20,
      y: 20,
      w: 8,
      h: 4,
      color: [220, 38, 38, 255],
    });

    // 1. No approved baseline -> baseline_pending
    const pending = evaluateAgainstLockedBaseline({
      projectId: TEST_PROJECT_ID,
      routeKey: '/orders/:id',
      viewport: '1366x900',
      screenshotDataUrl: basePng,
      approvedBaseline: null,
    });
    expect(pending.outcome).toBe('baseline_pending');
    expect(pending.candidate?.status).toBe('candidate');

    const approvedBaseline = {
      ...pending.candidate!,
      status: 'approved' as const,
      masks: [{ x: 0, y: 0, width: 16, height: 12 }],
    };

    // 2. Masked region change -> passes cleanly
    const maskedMatch = evaluateAgainstLockedBaseline({
      projectId: TEST_PROJECT_ID,
      routeKey: '/orders/:id',
      viewport: '1366x900',
      screenshotDataUrl: timestampDiffPng,
      approvedBaseline,
    });
    expect(maskedMatch.outcome).toBe('match');
    expect(maskedMatch.mismatchPct).toBe(0);

    // 3. 4px shift outside mask -> fails regression check
    const shifted = evaluateAgainstLockedBaseline({
      projectId: TEST_PROJECT_ID,
      routeKey: '/orders/:id',
      viewport: '1366x900',
      screenshotDataUrl: shiftOutsideMaskPng,
      approvedBaseline,
      thresholdPct: 0.5,
    });
    expect(shifted.outcome).toBe('regression');
    expect(shifted.mismatchPct).toBeGreaterThan(0.5);

    // 4. Concurrent Postgres baseline approval race -> strictly ONE approved row
    const candA = evaluateAgainstLockedBaseline({
      projectId: TEST_PROJECT_ID,
      routeKey: '/checkout',
      viewport: '1366x900',
      screenshotDataUrl: basePng,
      approvedBaseline: null,
    }).candidate!;
    const candB = evaluateAgainstLockedBaseline({
      projectId: TEST_PROJECT_ID,
      routeKey: '/checkout',
      viewport: '1366x900',
      screenshotDataUrl: shiftOutsideMaskPng,
      approvedBaseline: null,
    }).candidate!;

    await upsertCandidateBaselineSql(pgCluster.pool, candA);
    await upsertCandidateBaselineSql(pgCluster.pool, candB);

    await Promise.all([
      approveVisualBaselineAtomically(() => pgCluster.pool.connect(), {
        projectId: TEST_PROJECT_ID,
        routeKey: '/checkout',
        viewport: '1366x900',
        sha256: candA.sha256,
        actorId: TEST_ORG_ID,
      }),
      approveVisualBaselineAtomically(() => pgCluster.pool.connect(), {
        projectId: TEST_PROJECT_ID,
        routeKey: '/checkout',
        viewport: '1366x900',
        sha256: candB.sha256,
        actorId: TEST_ORG_ID,
      }),
    ]);

    const approvedRows = await pgCluster.pool.query(
      `SELECT sha256 FROM visual_baselines
       WHERE project_id = $1::uuid AND route_key = '/checkout' AND viewport = '1366x900' AND status = 'approved'`,
      [TEST_PROJECT_ID]
    );
    expect(approvedRows.rowCount).toBe(1);

    // Synthesizes frameLocator chain for iframe defects cleanly
    const spec = synthesizePlaywrightScript(
      {
        id: 'd-iframe-1',
        testRunId: 'r-1',
        type: 'A11yViolation',
        prdType: 'A11Y_VIOLATION',
        severity: 'MEDIUM',
        verificationStatus: 'VERIFIED_DEFECT',
        reproductionCount: 2,
        reproducedSuccessfully: true,
        errorMessage: 'Missing label inside iframe',
        pageUrl: 'https://app.test/checkout',
        failingLocator: "page.frameLocator('iframe[name=\"card\"]').getByRole('button')",
        reproductionSteps: [
          {
            stepIndex: 1,
            actionType: 'click',
            targetLocator: "page.getByRole('button', { name: 'Pay' })",
            frameChain: ['iframe[name="card"]'],
            targetLabel: 'Pay',
            urlBefore: 'https://app.test/checkout',
            urlAfter: 'https://app.test/checkout',
            domSummaryBefore: '',
            domSummaryAfter: '',
            durationMs: 10,
            timestamp: new Date().toISOString(),
          },
        ],
        snapshots: [],
        createdAt: new Date().toISOString(),
      },
      { name: 'Shop', baseUrl: 'https://app.test' }
    );
    expect(spec.codeContent).toContain('.frameLocator(\'iframe[name="card"]\')');
  });
});
