import { describe, expect, it, vi } from 'vitest';
import { generateTotpCode } from '../../src/engine/authInjector';
import { CircuitBreaker, CircuitOpenError } from '../../src/engine/circuitBreaker';
import { decodePngRgba, diffPngDataUrls, encodePngRgba } from '../../src/engine/playwrightPngDiff';
import {
  getWorkerCircuitState,
  resetWorkerCircuits,
  runRemoteWorkerAudit,
} from '../../src/engine/remoteWorkerClient';
import {
  analyzeScreenshotWithGeminiVision,
  computePerceptualDiff,
  createPerceptualShiftCandidate,
} from '../../src/engine/visualDiff';
import type { Project, TestRun } from '../../src/types';

function makeSolidRgba(width: number, height: number, r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    buf[o] = r;
    buf[o + 1] = g;
    buf[o + 2] = b;
    buf[o + 3] = 255;
  }
  return buf;
}

describe('Perceptual SSIM Visual Diff, Gemini Vision Hook & Remote Worker Client (Day 4)', () => {
  it('tolerates minor sub-pixel noise <= 3% and flags larger layout regressions', () => {
    const width = 32;
    const height = 32; // 4x4 grid of 8x8 blocks = 16 blocks
    const baseline = makeSolidRgba(width, height, 30, 41, 59);
    const same = makeSolidRgba(width, height, 31, 42, 60);

    const minorRes = computePerceptualDiff(baseline, same, width, height);
    expect(minorRes.passed).toBe(true);
    expect(minorRes.diffPct).toBe(0);

    const shifted = makeSolidRgba(width, height, 30, 41, 59);
    // Corrupt 4 of 16 blocks (25% > 3% tolerance) with contrasting stripe patterns
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const o = (y * width + x) * 4;
        const val = (x + y) % 2 === 0 ? 255 : 0;
        shifted[o] = val;
        shifted[o + 1] = val;
        shifted[o + 2] = val;
      }
    }

    const shiftRes = computePerceptualDiff(baseline, shifted, width, height);
    expect(shiftRes.passed).toBe(false);
    expect(shiftRes.diffPct).toBeGreaterThan(3);

    const candidate = createPerceptualShiftCandidate({
      diff: shiftRes,
      pageUrl: 'https://layout-demo.qaforge.local',
      viewport: { width: 390, height: 844 },
      reproductionSteps: [],
      snapshots: [],
    });
    expect(candidate).not.toBeNull();
    expect(candidate!.visualEvidence?.reason).toBe('PERCEPTUAL_SHIFT');
  });

  it('skips Gemini Vision cleanly without API key and parses JSON response when provided', async () => {
    const skipped = await analyzeScreenshotWithGeminiVision({
      screenshotBase64: 'data:image/png;base64,AAAA',
      pageUrl: 'https://staging.app.com',
    });
    expect(skipped.analyzed).toBe(false);

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      hasRegression: true,
                      summary: 'Primary CTA overlaps pricing badge on mobile.',
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const analyzed = await analyzeScreenshotWithGeminiVision({
      screenshotBase64: 'data:image/png;base64,iVBORw0KGgo=',
      pageUrl: 'https://staging.app.com',
      apiKey: 'test-gemini-key',
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(analyzed.analyzed).toBe(true);
    expect(analyzed.hasRegression).toBe(true);
    expect(analyzed.summary).toContain('Primary CTA');
  });

  it('dispatches audit requests via Remote Worker Client and validates responses', async () => {
    const project: Project = {
      id: 'proj-remote',
      name: 'Remote App',
      baseUrl: 'https://staging.example.com',
      allowedDomains: ['staging.example.com'],
      destructiveActionsBlocked: true,
      remoteWorkerUrl: 'https://worker.qaforge.dev',
      createdAt: '2026-12-05T09:00:00.000Z',
    };

    const fakeRun: TestRun = {
      id: 'run-remote-1',
      projectId: project.id,
      projectName: project.name,
      targetUrl: project.baseUrl,
      triggerType: 'MANUAL',
      status: 'PASSED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 2,
      actionsExecutedCount: 4,
      defectsCount: 0,
      intermittentWarningsCount: 0,
      durationMs: 1200,
      crawlNodes: [],
      steps: [],
      defects: [],
      scripts: [],
      logs: [],
      startedAt: '2026-12-05T09:00:00.000Z',
    };

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(fakeRun), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const run = await runRemoteWorkerAudit('https://worker.qaforge.dev', project, {
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(run.id).toBe('run-remote-1');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://worker.qaforge.dev/audit',
      expect.objectContaining({ method: 'POST' })
    );

    await expect(runRemoteWorkerAudit('not-a-url', project)).rejects.toThrow(
      /Invalid remote worker URL/i
    );
  });

  it('encodes/decodes PNGs, generates pixel-diff heatmaps, and computes RFC 6238 TOTP codes', async () => {
    const beforeRgba = new Uint8ClampedArray(makeSolidRgba(4, 4, 20, 30, 40));
    const afterRgba = new Uint8ClampedArray(makeSolidRgba(4, 4, 20, 30, 40));
    // Shift 4 pixels (25%) significantly to trigger diff
    for (let i = 0; i < 4; i += 1) {
      afterRgba[i * 4] = 240;
      afterRgba[i * 4 + 1] = 240;
      afterRgba[i * 4 + 2] = 240;
    }

    const pngA = `data:image/png;base64,${encodePngRgba(4, 4, beforeRgba).toString('base64')}`;
    const pngB = `data:image/png;base64,${encodePngRgba(4, 4, afterRgba).toString('base64')}`;

    const decoded = decodePngRgba(encodePngRgba(4, 4, afterRgba));
    expect(decoded?.width).toBe(4);
    expect(decoded?.height).toBe(4);

    const diff = diffPngDataUrls(pngA, pngB);
    expect(diff).not.toBeNull();
    expect(diff!.mismatchCount).toBe(4);
    expect(diff!.mismatchPct).toBe(25);
    expect(diff!.heatmapDataUrl).toMatch(/^data:image\/png;base64,/);

    // Standard RFC 6238 SHA-1 vector ("12345678901234567890" at t=59s -> 8 digits 94287082, 6 digits 287082)
    const code = await generateTotpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000, 6, 30);
    expect(code).toBe('287082');
  });

  it('trips CircuitBreaker OPEN on repeated worker 5xx outages and recovers after cooldown', async () => {
    let clock = 1000;
    const breaker = new CircuitBreaker('test-svc', {
      failureThreshold: 2,
      resetTimeoutMs: 5000,
      now: () => clock,
    });

    await expect(
      breaker.execute(async () => {
        throw new Error('503');
      })
    ).rejects.toThrow('503');
    expect(breaker.getState().state).toBe('CLOSED');

    await expect(
      breaker.execute(async () => {
        throw new Error('503');
      })
    ).rejects.toThrow('503');
    expect(breaker.getState().state).toBe('OPEN');

    await expect(breaker.execute(async () => 'ok')).rejects.toBeInstanceOf(CircuitOpenError);

    clock += 5000;
    expect(breaker.getState().state).toBe('HALF_OPEN');
    await expect(breaker.execute(async () => 'recovered')).resolves.toBe('recovered');
    expect(breaker.getState().state).toBe('CLOSED');

    resetWorkerCircuits();
    const project: Project = {
      id: 'proj-cb',
      name: 'Circuit App',
      baseUrl: 'https://staging.example.com',
      allowedDomains: ['staging.example.com'],
      destructiveActionsBlocked: true,
      createdAt: '2026-12-07T00:00:00.000Z',
    };
    const failFetch = vi
      .fn()
      .mockImplementation(async () => new Response('bad gateway', { status: 502 }));
    for (let i = 0; i < 3; i += 1) {
      await expect(
        runRemoteWorkerAudit('https://down-worker.qaforge.dev', project, {
          fetchFn: failFetch as unknown as typeof fetch,
        })
      ).rejects.toThrow(/bad gateway/);
    }
    expect(getWorkerCircuitState('https://down-worker.qaforge.dev').state).toBe('OPEN');
    await expect(
      runRemoteWorkerAudit('https://down-worker.qaforge.dev', project, {
        fetchFn: failFetch as unknown as typeof fetch,
      })
    ).rejects.toThrow(/Circuit breaker OPEN/);
    resetWorkerCircuits();
  });
});
