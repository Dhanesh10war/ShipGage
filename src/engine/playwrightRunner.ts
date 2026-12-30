import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type {
  ActionStep,
  AutoLoginConfig,
  ConsoleEvent,
  CoverageGap,
  DetectedDefect,
  NetworkEvent,
  PlaywrightScript,
  Project,
  SnapshotFrame,
  StorageState,
  TestRun,
  TriggerType,
} from '../types';
import { isUrlWithinDomainBounds } from './a11yParser';
import { generateTotpCode, resolveWorkerStorageState } from './authInjector';
import {
  getPlaywrightLaunchOptions,
  sharedBrowserPool,
  type AcquiredBrowserLease,
} from './browserPool';
import { sharedCrawlSetupCache } from './crawlCache';
import { diffPngDataUrls } from './playwrightPngDiff';
import {
  evaluateClickableActionCandidate,
  normalizeCrawlUrl,
  selectClickableNodesForPage,
  selectInputNodesForPage,
} from './crawlPolicy';
import {
  DEFAULT_DEAD_END_TIMEOUT_MS,
  DEFAULT_NETWORK_IDLE_DEBOUNCE_MS,
  detectA11yViolations,
  detectConsoleDefects,
  detectDeadEndDefect,
  detectNetworkDefects,
  detectVisualOverlaps,
  type CandidateDefect,
} from './defectDetector';
import { generateSyntheticValue } from './formFiller';
import { PageGraph } from './pageGraph';
import { verifyDefectWithReplayGate } from './replayGate';
import { synthesizePlaywrightScript } from './scriptSynthesizer';
import {
  attachPageListeners,
  capturePngDataUrl,
  extractAllFramesA11yNodes,
  extractPageA11yNodes,
  resolvePlaywrightLocator,
  resolvePlaywrightLocatorWithHealing,
  waitForDomMutationStability,
  waitForFontsAndFreezeAnimations,
} from './telemetryCollector';
import {
  isExplicitLoopbackHostname,
  isPrivateOrLoopbackHostname,
  validateCrawlTargetUrl,
} from './urlSecurity';
import { analyzeScreenshotWithGeminiVision } from './visualDiff';
import { detectCdpShadowAndAxInfo } from './a11yParser';
import { evaluateAgainstLockedBaseline, type VisualBaselineRecord } from './baselineStore';
import { normalizeRouteKey } from './defectSignature';
import type { RouteFlakeInput } from './flakeMemory';
import type { FlowSpec } from './flows/flowSpec';
import { runStatefulFlow } from './flows/flowRunner';
import { isFeatureEnabled } from '../lib/featureFlags';

export { normalizeCrawlUrl };

function resolveTargetSecurityPolicy(
  baseUrl: string,
  explicitAllowPrivate?: boolean
): { allowLocalhostOrigin?: string; allowLoopbackFrames?: boolean } {
  const isProd = process.env.NODE_ENV === 'production';
  const allowPrivateEnv =
    explicitAllowPrivate ?? (!isProd || process.env.QAFORGE_ALLOW_PRIVATE_TARGETS === 'true');
  const check = validateCrawlTargetUrl(baseUrl, { allowLocalhost: allowPrivateEnv });
  if (!check.valid) {
    throw new Error(check.reason);
  }
  const allowLocalhostOrigin = isPrivateOrLoopbackHostname(check.url.hostname)
    ? check.url.origin
    : undefined;
  return {
    allowLocalhostOrigin,
    allowLoopbackFrames: allowPrivateEnv && isExplicitLoopbackHostname(check.url.hostname),
  };
}

async function createSsrfGuardedContext(
  browser: Browser,
  contextOptions: Parameters<Browser['newContext']>[0],
  policy: { allowLocalhostOrigin?: string; allowLoopbackFrames?: boolean }
): Promise<BrowserContext> {
  const ctx = await browser.newContext(contextOptions);
  const originAllowedCache = new Map<string, boolean>();
  await ctx.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:') || reqUrl === 'about:blank') {
      await route.continue();
      return;
    }
    try {
      const parsed = new URL(reqUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        await route.abort('blockedbyclient');
        return;
      }
      const cached = originAllowedCache.get(parsed.origin);
      if (cached !== undefined) {
        if (cached) {
          await route.continue();
        } else {
          await route.abort('blockedbyclient');
        }
        return;
      }
      const allowed =
        !isPrivateOrLoopbackHostname(parsed.hostname) ||
        Boolean(
          (policy.allowLocalhostOrigin && parsed.origin === policy.allowLocalhostOrigin) ||
          (policy.allowLoopbackFrames && isExplicitLoopbackHostname(parsed.hostname))
        );
      originAllowedCache.set(parsed.origin, allowed);
      if (!allowed) {
        await route.abort('blockedbyclient');
        return;
      }
    } catch {
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return ctx;
}

export const DEFAULT_DESKTOP_VIEWPORT = { width: 1366, height: 900 };
export const DEFAULT_MOBILE_VIEWPORT = { width: 390, height: 844 };

export interface ViewportSpec {
  width: number;
  height: number;
}

export interface PlaywrightAuditOptions {
  triggerType?: TriggerType;
  maxPages?: number;
  maxDepth?: number;
  maxActionsPerPage?: number;
  replayConcurrency?: number;
  workerSecret?: string;
  captureScreenshots?: boolean;
  recordVideo?: boolean;
  allowPrivateTargets?: boolean;
  geminiApiKey?: string;
  viewport?: ViewportSpec;
  viewports?: ViewportSpec[];
  scratchDir?: string;
  skipInlineMediaBase64?: boolean;
  reuseBrowserPool?: boolean;
  signal?: AbortSignal;
  enableEngineV2?: boolean;
  jobId?: string;
  flows?: FlowSpec[];
  routeStatsByRoute?: Record<string, RouteFlakeInput>;
  approvedBaselinesByKey?: Record<string, VisualBaselineRecord>;
  evaluateBaselines?: boolean;
  suppressedSignatures?: string[];
  onLog?: (line: string) => void;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.min(limit, items.length));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function runNext() {
    while (nextIdx < items.length) {
      const currentIdx = nextIdx;
      nextIdx += 1;
      results[currentIdx] = await worker(items[currentIdx], currentIdx);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => runNext()));
  return results;
}

async function performAutoLoginIfConfigured(
  browser: Browser,
  autoLogin: AutoLoginConfig,
  baseStorageState: StorageState | undefined,
  securityPolicy: { allowLocalhostOrigin?: string },
  log: (msg: string) => void
): Promise<StorageState | undefined> {
  if (!autoLogin.loginUrl?.trim() || !autoLogin.username?.trim() || !autoLogin.password) {
    return baseStorageState;
  }
  const ctx = await createSsrfGuardedContext(
    browser,
    { viewport: DEFAULT_DESKTOP_VIEWPORT, storageState: baseStorageState },
    securityPolicy
  );
  const page = await ctx.newPage();
  try {
    log(`[Auth] Running managed auto-login flow at ${autoLogin.loginUrl}...`);
    await page.goto(autoLogin.loginUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    await page.waitForTimeout(250);

    const userField = page
      .locator(
        'input[type="email"], input[name*="user" i], input[name*="email" i], input[type="text"]'
      )
      .first();
    if ((await userField.count()) > 0) {
      await userField.fill(autoLogin.username).catch(() => {});
    }
    const passField = page.locator('input[type="password"]').first();
    if ((await passField.count()) > 0) {
      await passField.fill(autoLogin.password).catch(() => {});
    }
    if (autoLogin.totpSecret?.trim()) {
      const otpField = page
        .locator(
          'input[name*="otp" i], input[name*="totp" i], input[name*="code" i], input[autocomplete="one-time-code"]'
        )
        .first();
      if ((await otpField.count()) > 0) {
        const otp = await generateTotpCode(autoLogin.totpSecret.trim());
        await otpField.fill(otp).catch(() => {});
        log('[Auth] Populated RFC 6238 TOTP 2FA code.');
      }
    }
    const submitBtn = page
      .locator(
        'button[type="submit"], input[type="submit"], button:has-text("Sign in"), button:has-text("Log in")'
      )
      .first();
    if ((await submitBtn.count()) > 0) {
      await submitBtn.click({ timeout: 4000 }).catch(() => {});
      await waitForDomMutationStability(page, 400, 1200);
    }
    const updatedState = (await ctx.storageState()) as StorageState;
    return updatedState;
  } finally {
    await ctx.close().catch(() => {});
  }
}

interface BfsQueueEntry {
  url: string;
  depth: number;
  trailSteps: ActionStep[];
  parentStateHash?: string;
  viaLocator?: string;
  viaLabel?: string;
}

async function runResponsiveSweep(params: {
  browser: Browser;
  viewports: ViewportSpec[];
  discoveredUrls: string[];
  project: Project;
  storageStateOption?: StorageState;
  captureScreenshots: boolean;
  candidateDefects: CandidateDefect[];
  securityPolicy: { allowLocalhostOrigin?: string };
  log: (msg: string) => void;
}): Promise<void> {
  await runWithConcurrency(params.viewports, 2, async (secViewport) => {
    params.log(
      `Running responsive viewport pass (${secViewport.width}x${secViewport.height}) across ${params.discoveredUrls.length} URL(s)`
    );
    const vpContext = await createSsrfGuardedContext(
      params.browser,
      {
        viewport: secViewport,
        storageState: params.storageStateOption,
      },
      params.securityPolicy
    );

    try {
      await runWithConcurrency(params.discoveredUrls, 2, async (targetUrl) => {
        const vpPage = await vpContext.newPage();
        const vpConsole: ConsoleEvent[] = [];
        const vpNetwork: NetworkEvent[] = [];
        attachPageListeners(vpPage, vpConsole, vpNetwork);
        try {
          await vpPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          await waitForDomMutationStability(vpPage, DEFAULT_NETWORK_IDLE_DEBOUNCE_MS, 800);

          const [vpState, screenshotDataUrl] = await Promise.all([
            extractPageA11yNodes(vpPage, params.project.destructiveActionsBlocked),
            params.captureScreenshots ? capturePngDataUrl(vpPage) : Promise.resolve(undefined),
          ]);
          const vpSnap: SnapshotFrame = {
            stepIndex: 1,
            title: vpState.title,
            url: targetUrl,
            viewport: secViewport,
            domSignature: vpState.domSignature,
            domSummary: vpState.domSummary,
            htmlPreview: vpState.htmlPreview,
            screenshotDataUrl,
            consoleEvents: vpConsole,
            networkEvents: vpNetwork,
            capturedAt: new Date().toISOString(),
          };
          const vpSteps: ActionStep[] = [
            {
              stepIndex: 1,
              actionType: 'goto',
              targetLocator: 'page.goto',
              targetLabel: targetUrl,
              urlBefore: 'about:blank',
              urlAfter: targetUrl,
              domSummaryBefore: `Responsive viewport ${secViewport.width}x${secViewport.height}`,
              domSummaryAfter: vpState.domSummary,
              snapshotAfter: vpSnap,
              durationMs: DEFAULT_NETWORK_IDLE_DEBOUNCE_MS,
              timestamp: new Date().toISOString(),
            },
          ];

          params.candidateDefects.push(
            ...detectVisualOverlaps({
              nodes: vpState.nodes,
              pageUrl: targetUrl,
              viewport: secViewport,
              documentScrollWidth: vpState.scrollWidth,
              reproductionSteps: vpSteps,
              snapshots: [vpSnap],
            })
          );
        } finally {
          await vpPage.close().catch(() => {});
        }
      });
    } finally {
      await vpContext.close();
    }
  });
}

async function runPlaywrightReplayGate(params: {
  browser: Browser;
  candidateDefects: CandidateDefect[];
  project: Project;
  runId: string;
  primaryViewport: ViewportSpec;
  storageStateOption?: StorageState;
  securityPolicy: { allowLocalhostOrigin?: string; allowLoopbackFrames?: boolean };
  replayConcurrency?: number;
  enableEngineV2?: boolean;
  routeStatsByRoute?: Record<string, RouteFlakeInput>;
  scratchDir?: string;
  skipInlineMediaBase64?: boolean;
}): Promise<{
  verifiedDefects: DetectedDefect[];
  scripts: PlaywrightScript[];
  intermittentWarningsCount: number;
  traceUrl?: string;
  traceZipPath?: string;
}> {
  const uniqueCandidates = Array.from(
    new Map(params.candidateDefects.map((c) => [c.signature, c])).values()
  );

  let traceUrl: string | undefined;
  let traceZipPath: string | undefined;

  const evaluated = await runWithConcurrency(
    uniqueCandidates,
    params.replayConcurrency ?? 2,
    async (candidate, i) => {
      const replayViewport =
        candidate.visualEvidence?.viewport ??
        candidate.snapshots[0]?.viewport ??
        params.primaryViewport;
      const shouldTrace = i === 0;
      let candidateTraceUrl: string | undefined;
      let candidateTracePath: string | undefined;
      const routeKey = normalizeRouteKey(candidate.pageUrl);
      const routeStats = params.routeStatsByRoute?.[routeKey] ?? null;

      const gateResult = await verifyDefectWithReplayGate({
        candidate,
        testRunId: params.runId,
        defectId: `def-${params.runId}-${i + 1}`,
        projectId: params.project.id,
        routeStats,
        parallel: true,
        replayExecutor: async (reproSteps, targetCandidate, attemptIndex) => {
          const checkpointStep = reproSteps.find((s) => Boolean(s.checkpointStorageState));
          const replayCtx = await createSsrfGuardedContext(
            params.browser,
            {
              viewport: replayViewport,
              storageState: checkpointStep?.checkpointStorageState ?? params.storageStateOption,
            },
            params.securityPolicy
          );
          if (shouldTrace && attemptIndex === 1 && !candidateTraceUrl) {
            await replayCtx.tracing.start({ screenshots: true, snapshots: true }).catch(() => {});
          }
          const replayPage = await replayCtx.newPage();
          const rConsole: ConsoleEvent[] = [];
          const rNetwork: NetworkEvent[] = [];
          const rProtocol: CandidateDefect[] = [];
          attachPageListeners(replayPage, rConsole, rNetwork, {
            enabled: Boolean(params.enableEngineV2),
            onCandidates: (cands) => rProtocol.push(...cands),
          });

          try {
            const firstGoto = reproSteps.find((s) => s.actionType === 'goto');
            await replayPage.goto(firstGoto?.urlAfter || params.project.baseUrl, {
              waitUntil: 'domcontentloaded',
              timeout: 15_000,
            });
            await replayPage.waitForTimeout(300);

            for (const st of reproSteps) {
              if (st.actionType === 'goto') {
                const currentNorm = normalizeCrawlUrl(replayPage.url(), params.project.baseUrl);
                const targetNorm = normalizeCrawlUrl(st.urlAfter, params.project.baseUrl);
                if (targetNorm && currentNorm !== targetNorm) {
                  await replayPage.goto(st.urlAfter, {
                    waitUntil: 'domcontentloaded',
                    timeout: 15_000,
                  });
                  await replayPage.waitForTimeout(250);
                }
                continue;
              }
              const stateNow = await extractPageA11yNodes(
                replayPage,
                params.project.destructiveActionsBlocked
              );
              const match = stateNow.nodes.find((n) => n.semanticLocator === st.targetLocator);
              const fallbackNode =
                match ??
                ({
                  id: 'replay-fallback',
                  role: 'button',
                  name: st.targetLabel,
                  semanticLocator: st.targetLocator,
                  fallbackLocators: st.fallbackLocators,
                  tagName: 'button',
                  disabled: false,
                  destructiveBlocked: false,
                  boundingBox: { x: 0, y: 0, width: 0, height: 0 },
                } as const);
              const resolved = await resolvePlaywrightLocatorWithHealing(replayPage, fallbackNode);
              const loc = resolved.locator;
              if (resolved.healedToLocator && !targetCandidate.healedToLocator) {
                targetCandidate.healedFromLocator = resolved.healedFromLocator;
                targetCandidate.healedToLocator = resolved.healedToLocator;
              }
              if (st.actionType === 'fill') {
                await loc.fill(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
              } else if (st.actionType === 'select') {
                await loc.selectOption(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
              } else if (st.actionType === 'click') {
                await loc.click({ timeout: 2500 }).catch(() => {});
                await waitForDomMutationStability(replayPage, 300, 700);
              }
            }

            if (targetCandidate.type === 'Console') {
              return { reproduced: rConsole.some((e) => e.level === 'error') };
            }
            if (targetCandidate.type === 'Network500') {
              return { reproduced: rNetwork.some((e) => e.status >= 400) };
            }
            if (targetCandidate.type === 'ProtocolError') {
              return { reproduced: rProtocol.length > 0 };
            }
            if (targetCandidate.type === 'VisualOverlap') {
              if (
                targetCandidate.visualBaselineStatus === 'approved_diff' &&
                targetCandidate.baselineScreenshotUrl
              ) {
                await waitForFontsAndFreezeAnimations(replayPage).catch(() => {});
                const replayShot = await capturePngDataUrl(replayPage).catch(() => '');
                if (!replayShot) return { reproduced: false };
                const vpKey = `${replayViewport.width}x${replayViewport.height}`;
                const routeKeyNow = normalizeRouteKey(replayPage.url());
                const baselineEval = evaluateAgainstLockedBaseline({
                  projectId: params.project.id,
                  routeKey: routeKeyNow,
                  viewport: vpKey,
                  browser: 'chromium',
                  screenshotDataUrl: replayShot,
                  approvedBaseline: {
                    projectId: params.project.id,
                    routeKey: routeKeyNow,
                    viewport: vpKey,
                    browser: 'chromium',
                    status: 'approved',
                    r2Key: targetCandidate.baselineR2Key || '',
                    sha256: targetCandidate.baselineSha256 || '',
                    masks: targetCandidate.baselineMasks || [],
                    screenshotDataUrl: targetCandidate.baselineScreenshotUrl,
                  },
                });
                return { reproduced: baselineEval.outcome === 'regression' };
              }
              const after = await extractPageA11yNodes(
                replayPage,
                params.project.destructiveActionsBlocked
              );
              const vis = detectVisualOverlaps({
                nodes: after.nodes,
                pageUrl: replayPage.url(),
                viewport: replayViewport,
                documentScrollWidth: after.scrollWidth,
                reproductionSteps: reproSteps,
                snapshots: [],
              });
              return { reproduced: vis.length > 0 };
            }
            if (targetCandidate.type === 'A11yViolation') {
              const after = params.enableEngineV2
                ? await extractAllFramesA11yNodes(
                    replayPage,
                    params.project.destructiveActionsBlocked,
                    { allowPrivateTargets: Boolean(params.securityPolicy.allowLoopbackFrames) }
                  )
                : await extractPageA11yNodes(replayPage, params.project.destructiveActionsBlocked);
              const a11yIssues = detectA11yViolations({
                nodes: after.nodes,
                pageUrl: replayPage.url(),
                reproductionSteps: reproSteps,
                snapshots: [],
              });
              return { reproduced: a11yIssues.length > 0 };
            }

            const afterDeadEnd = await extractPageA11yNodes(
              replayPage,
              params.project.destructiveActionsBlocked
            );
            if (targetCandidate.signature.startsWith('DeadEnd:Spinner:')) {
              return { reproduced: afterDeadEnd.hasActiveSpinner };
            }
            return { reproduced: rConsole.length === 0 && rNetwork.length === 0 };
          } finally {
            if (shouldTrace && !candidateTraceUrl && !candidateTracePath) {
              const targetTracePath = params.scratchDir
                ? path.join(params.scratchDir, `trace-${params.runId}-${i}.zip`)
                : path.join(os.tmpdir(), `qaforge-trace-${params.runId}-${i}.zip`);
              await replayCtx.tracing.stop({ path: targetTracePath }).catch(() => {});
              if (fs.existsSync(targetTracePath)) {
                const st = fs.statSync(targetTracePath);
                if (params.scratchDir && params.skipInlineMediaBase64 && st.size > 0) {
                  candidateTracePath = targetTracePath;
                } else {
                  const zipBuf = fs.readFileSync(targetTracePath);
                  if (zipBuf.byteLength > 0 && zipBuf.byteLength <= 3_500_000) {
                    candidateTraceUrl = `data:application/zip;base64,${zipBuf.toString('base64')}`;
                  }
                  fs.rmSync(targetTracePath, { force: true });
                }
              }
            }
            await replayCtx.close();
          }
        },
      });

      if (gateResult.verificationStatus === 'VERIFIED_DEFECT') {
        if (!traceUrl && candidateTraceUrl) traceUrl = candidateTraceUrl;
        if (!traceZipPath && candidateTracePath) traceZipPath = candidateTracePath;
      } else if (candidateTracePath && fs.existsSync(candidateTracePath)) {
        fs.rmSync(candidateTracePath, { force: true });
      }
      return gateResult;
    }
  );

  const verifiedDefects: DetectedDefect[] = [];
  const scripts: PlaywrightScript[] = [];
  let intermittentWarningsCount = 0;

  for (const gateResult of evaluated) {
    if (gateResult.verificationStatus === 'VERIFIED_DEFECT') {
      const script = synthesizePlaywrightScript(gateResult.defect, params.project);
      gateResult.defect.scriptId = script.id;
      scripts.push(script);
      verifiedDefects.push(gateResult.defect);
    } else {
      intermittentWarningsCount += 1;
      verifiedDefects.push(gateResult.defect);
    }
  }

  return { verifiedDefects, scripts, intermittentWarningsCount, traceUrl, traceZipPath };
}

/**
 * Executes a real headless Chromium multi-page BFS crawl + responsive multi-viewport sweep +
 * PNG screenshot capture + MutationObserver stability + 2x Replay Verification Gate.
 */
export async function runPlaywrightAudit(
  project: Project,
  options: PlaywrightAuditOptions = {}
): Promise<TestRun> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const runId = `run-${startedAtMs}`;
  const viewports: ViewportSpec[] = options.viewport
    ? [options.viewport]
    : (options.viewports ?? [DEFAULT_DESKTOP_VIEWPORT, DEFAULT_MOBILE_VIEWPORT]);
  const primaryViewport = viewports[0];
  const captureScreenshots = options.captureScreenshots ?? true;

  const logs: string[] = [];
  const log = (msg: string) => {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
    logs.push(line);
    options.onLog?.(line);
  };

  const resolvedStorageJson = await resolveWorkerStorageState(
    project,
    options.workerSecret ?? process.env.QAFORGE_VAULT_SECRET
  );
  const setupBeforeStats = sharedCrawlSetupCache.getStats();
  const parsedAuth = sharedCrawlSetupCache.getOrParseAuth(
    project.id,
    project.baseUrl,
    resolvedStorageJson || ''
  );
  const setupCacheHit = sharedCrawlSetupCache.getStats().hits > setupBeforeStats.hits;
  const maxPages = options.maxPages ?? 15;
  const maxDepth = options.maxDepth ?? 3;
  const maxActions = options.maxActionsPerPage ?? 8;
  const graph = new PageGraph({ maxPages, maxDepth, startedAtMs });
  const steps: ActionStep[] = [];
  const candidateDefects: CandidateDefect[] = [];
  const candidateBaselines: NonNullable<TestRun['candidateBaselines']> = [];
  const seenBaselineRoutes = new Set<string>();
  const discoveredUrls: string[] = [];
  const queuedUrls = new Set<string>();
  const clickedGlobalNavLocators = new Set<string>();

  const startUrl = normalizeCrawlUrl(project.baseUrl, project.baseUrl) ?? project.baseUrl;
  const securityPolicy = resolveTargetSecurityPolicy(startUrl, options.allowPrivateTargets);
  const queue: BfsQueueEntry[] = [{ url: startUrl, depth: 0, trailSteps: [] }];
  queuedUrls.add(startUrl);

  if (options.signal?.aborted) {
    throw new Error('Audit aborted prior to launch');
  }

  const shouldRecordVideo = options.recordVideo ?? true;
  const ownsVideoTempDir = Boolean(shouldRecordVideo && !options.scratchDir);
  const videoTempDir = shouldRecordVideo
    ? options.scratchDir
      ? path.join(options.scratchDir, 'video')
      : fs.mkdtempSync(path.join(os.tmpdir(), 'qaforge-video-'))
    : null;
  if (videoTempDir && !fs.existsSync(videoTempDir)) {
    fs.mkdirSync(videoTempDir, { recursive: true });
  }
  let replayVideoUrl: string | undefined;
  let replayVideoPath: string | undefined;

  const usePool = Boolean(options.reuseBrowserPool ?? process.env.QAFORGE_BROWSER_POOL === 'true');
  let browserLease: AcquiredBrowserLease | null = null;
  let ownedBrowser: Browser | null = null;
  let browser: Browser;
  let context: BrowserContext | null = null;
  let warmReused = false;
  let acquireMs: number;

  const onAbort = () => {
    void context?.close().catch(() => {});
    if (!usePool) {
      void ownedBrowser?.close().catch(() => {});
    }
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    if (usePool) {
      browserLease = await sharedBrowserPool.acquire();
      browser = browserLease.browser;
      warmReused = browserLease.warmReused;
      acquireMs = browserLease.acquireMs;
    } else {
      const launchStart = performance.now();
      ownedBrowser = await chromium.launch(getPlaywrightLaunchOptions());
      browser = ownedBrowser;
      acquireMs = Math.round((performance.now() - launchStart) * 100) / 100;
    }

    const baseStorageOption = parsedAuth.storageStateOption;
    const storageStateOption = project.autoLogin
      ? await performAutoLoginIfConfigured(
          browser,
          project.autoLogin,
          baseStorageOption,
          securityPolicy,
          log
        )
      : baseStorageOption;

    context = await createSsrfGuardedContext(
      browser,
      {
        viewport: primaryViewport,
        storageState: storageStateOption,
        ...(videoTempDir
          ? { recordVideo: { dir: videoTempDir, size: { width: 640, height: 420 } } }
          : {}),
      },
      securityPolicy
    );
    const page: Page = await context.newPage();
    const recordedVideo = videoTempDir ? page.video() : null;
    const engineV2Enabled = Boolean(options.enableEngineV2 ?? isFeatureEnabled('FF_ENGINE_V2'));
    const coverageGaps: CoverageGap[] = [];
    let protocolSkippedCount = 0;

    let cdpSession: Awaited<ReturnType<BrowserContext['newCDPSession']>> | null = null;
    if (engineV2Enabled) {
      cdpSession = await context.newCDPSession(page).catch(() => null);
      if (cdpSession) {
        await cdpSession
          .send('Target.setAutoAttach', {
            autoAttach: true,
            waitForDebuggerOnStart: false,
            flatten: true,
          })
          .catch(() => {});
      }
    }

    const consoleEvents: ConsoleEvent[] = [];
    const networkEvents: NetworkEvent[] = [];
    const protocolCandidates: CandidateDefect[] = [];
    attachPageListeners(page, consoleEvents, networkEvents, {
      enabled: engineV2Enabled,
      onCandidates: (cands) => protocolCandidates.push(...cands),
      onGap: (gap) => {
        if (gap.type === 'protocol_body_skipped') protocolSkippedCount += 1;
        coverageGaps.push(gap);
      },
    });

    log(
      `Launching headless Chromium (${primaryViewport.width}x${primaryViewport.height}) -> ${startUrl}`
    );

    // Phase 1: Multi-page BFS frontier crawl on primary viewport
    while (queue.length > 0 && !graph.hasExceededBudget()) {
      if (options.signal?.aborted) {
        throw new Error('Audit aborted');
      }
      const entry = queue.shift()!;
      const navStart = Date.now();
      const urlBeforeNav = page.url();
      const consoleBeforeNav = consoleEvents.length;
      const networkBeforeNav = networkEvents.length;
      const protoBeforeNav = protocolCandidates.length;

      try {
        await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      } catch (navErr) {
        const isTimeout =
          navErr instanceof Error &&
          (navErr.name === 'TimeoutError' || /Timeout/i.test(navErr.message));
        if (!isTimeout) throw navErr;
        log(`Navigation timeout on ${entry.url}; retrying once with 35s deadline...`);
        await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      }
      if (engineV2Enabled) {
        await page.waitForLoadState('load', { timeout: 2500 }).catch(() => {});
      }
      await waitForDomMutationStability(page, DEFAULT_NETWORK_IDLE_DEBOUNCE_MS, 900);

      if (engineV2Enabled && cdpSession) {
        const cdpInfo = await detectCdpShadowAndAxInfo(cdpSession, page.url());
        coverageGaps.push(...cdpInfo.closedShadowGaps);
      }

      const pageState = engineV2Enabled
        ? await extractAllFramesA11yNodes(page, project.destructiveActionsBlocked, {
            allowPrivateTargets: Boolean(options.allowPrivateTargets),
          })
        : await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      if (pageState.coverageGaps) {
        coverageGaps.push(...pageState.coverageGaps);
      }
      if (engineV2Enabled && captureScreenshots) {
        await waitForFontsAndFreezeAnimations(page);
      }
      const landedUrl = normalizeCrawlUrl(page.url(), entry.url) ?? page.url();
      const { node: crawlNode, isNew } = graph.registerState({
        url: landedUrl,
        title: pageState.title,
        depth: entry.depth,
        a11yNodes: pageState.nodes,
      });

      if (!discoveredUrls.includes(landedUrl)) discoveredUrls.push(landedUrl);

      if (entry.parentStateHash && entry.viaLocator) {
        graph.recordTransition({
          fromHash: entry.parentStateHash,
          toHash: crawlNode.stateHash,
          actionLocator: entry.viaLocator,
          actionLabel: entry.viaLabel || entry.url,
        });
      }

      if (!isNew) {
        log(`Skipping already-visited state hash=${crawlNode.stateHash} (${landedUrl})`);
        continue;
      }

      const gotoScreenshot = captureScreenshots ? await capturePngDataUrl(page) : undefined;
      const gotoSnap: SnapshotFrame = {
        stepIndex: steps.length + 1,
        title: pageState.title,
        url: landedUrl,
        viewport: primaryViewport,
        domSignature: pageState.domSignature,
        domSummary: pageState.domSummary,
        htmlPreview: pageState.htmlPreview,
        screenshotDataUrl: gotoScreenshot,
        consoleEvents: consoleEvents.slice(consoleBeforeNav),
        networkEvents: networkEvents.slice(networkBeforeNav),
        capturedAt: new Date().toISOString(),
      };

      const gotoStep: ActionStep = {
        stepIndex: steps.length + 1,
        actionType: 'goto',
        targetLocator: 'page.goto',
        targetLabel: entry.url,
        urlBefore: urlBeforeNav || 'about:blank',
        urlAfter: landedUrl,
        domSummaryBefore: entry.depth === 0 ? 'Fresh Chromium context' : 'BFS frontier transition',
        domSummaryAfter: pageState.domSummary,
        snapshotAfter: gotoSnap,
        durationMs: Date.now() - navStart,
        timestamp: new Date().toISOString(),
      };
      steps.push(gotoStep);

      const pageTrailSteps: ActionStep[] = [...entry.trailSteps, gotoStep].map((s, idx) => ({
        ...s,
        stepIndex: idx + 1,
      }));

      if (
        engineV2Enabled &&
        gotoScreenshot &&
        (options.evaluateBaselines || options.approvedBaselinesByKey !== undefined)
      ) {
        const routeKeyNow = normalizeRouteKey(landedUrl);
        const vpKey = `${primaryViewport.width}x${primaryViewport.height}`;
        const baselineMapKey = `${routeKeyNow}::${vpKey}::chromium`;
        if (!seenBaselineRoutes.has(baselineMapKey)) {
          seenBaselineRoutes.add(baselineMapKey);
          const approvedRecord = options.approvedBaselinesByKey?.[baselineMapKey] ?? null;
          const evalRes = evaluateAgainstLockedBaseline({
            projectId: project.id,
            routeKey: routeKeyNow,
            viewport: vpKey,
            browser: 'chromium',
            screenshotDataUrl: gotoScreenshot,
            approvedBaseline: approvedRecord,
            sourceJobId: options.jobId ?? null,
          });
          if (evalRes.candidate) {
            candidateBaselines.push(evalRes.candidate);
          }
          if (evalRes.outcome === 'regression' && evalRes.approved) {
            if (evalRes.heatmapDataUrl) {
              gotoSnap.heatmapDataUrl = evalRes.heatmapDataUrl;
            }
            gotoSnap.baselineScreenshotUrl = evalRes.approved.screenshotDataUrl;
            gotoSnap.pixelMismatchPct = evalRes.mismatchPct;
            candidateDefects.push({
              signature: `VisualOverlap:Baseline:${routeKeyNow}:${vpKey}`,
              type: 'VisualOverlap',
              severity: 'HIGH',
              errorMessage: `Locked visual baseline drift (${(evalRes.mismatchPct ?? 0).toFixed(2)}%) on ${routeKeyNow} at ${vpKey}`,
              pageUrl: landedUrl,
              failingLocator: `route:${routeKeyNow}`,
              visualBaselineStatus: 'approved_diff',
              baselineScreenshotUrl: evalRes.approved.screenshotDataUrl,
              baselineMasks: evalRes.approved.masks,
              baselineR2Key: evalRes.approved.r2Key,
              baselineSha256: evalRes.approved.sha256,
              visualEvidence: {
                reason: 'PERCEPTUAL_SHIFT',
                viewport: primaryViewport,
                primaryElement: routeKeyNow,
                perceptualDiffPct: evalRes.mismatchPct,
              },
              reproductionSteps: [...pageTrailSteps],
              snapshots: [gotoSnap],
            });
          }
        }
      }

      log(
        `[Depth ${entry.depth}] Mapped ${pageState.nodes.length} A11y nodes at ${landedUrl} (hash=${crawlNode.stateHash})`
      );

      candidateDefects.push(
        ...detectConsoleDefects({
          consoleEvents: consoleEvents.slice(consoleBeforeNav),
          pageUrl: landedUrl,
          failingLocator: 'page.goto',
          reproductionSteps: [...pageTrailSteps],
          snapshots: [gotoSnap],
        }),
        ...detectNetworkDefects({
          networkEvents: networkEvents.slice(networkBeforeNav),
          pageUrl: landedUrl,
          failingLocator: 'page.goto',
          reproductionSteps: [...pageTrailSteps],
          snapshots: [gotoSnap],
        }),
        ...detectVisualOverlaps({
          nodes: pageState.nodes,
          pageUrl: landedUrl,
          viewport: primaryViewport,
          documentScrollWidth: pageState.scrollWidth,
          reproductionSteps: [...pageTrailSteps],
          snapshots: [gotoSnap],
        }),
        ...detectA11yViolations({
          nodes: pageState.nodes,
          pageUrl: landedUrl,
          reproductionSteps: [...pageTrailSteps],
          snapshots: [gotoSnap],
        }),
        ...protocolCandidates.slice(protoBeforeNav).map((cand) => ({
          ...cand,
          pageUrl: landedUrl,
          reproductionSteps: [...pageTrailSteps],
          snapshots: [gotoSnap],
        }))
      );

      if (graph.canVisitDepth(entry.depth + 1)) {
        for (const node of pageState.nodes) {
          if (node.role !== 'link' || !node.href || node.destructiveBlocked) continue;
          if (node.href.startsWith('#')) continue;
          if (!isUrlWithinDomainBounds(node.href, project.baseUrl, project.allowedDomains))
            continue;
          const resolvedHref = normalizeCrawlUrl(node.href, landedUrl);
          if (!resolvedHref || queuedUrls.has(resolvedHref)) continue;
          queuedUrls.add(resolvedHref);
          queue.push({
            url: resolvedHref,
            depth: entry.depth + 1,
            trailSteps: pageTrailSteps,
            parentStateHash: crawlNode.stateHash,
            viaLocator: node.semanticLocator,
            viaLabel: node.name,
          });
        }
      }

      const inputs = selectInputNodesForPage(pageState.nodes, 6);

      for (const inputNode of inputs) {
        const locator = await resolvePlaywrightLocator(page, inputNode);
        const val = generateSyntheticValue(inputNode);
        try {
          if (inputNode.role === 'combobox') {
            await locator.selectOption(val, { timeout: 2500 });
          } else {
            await locator.fill(val, { timeout: 2500 });
          }
          const fillStep: ActionStep = {
            stepIndex: steps.length + 1,
            actionType: inputNode.role === 'combobox' ? 'select' : 'fill',
            targetLocator: inputNode.semanticLocator,
            fallbackLocators: inputNode.fallbackLocators,
            frameChain: inputNode.frameChain,
            targetLabel: inputNode.name,
            inputValue: val,
            urlBefore: landedUrl,
            urlAfter: landedUrl,
            domSummaryBefore: pageState.domSummary,
            domSummaryAfter: pageState.domSummary,
            durationMs: 40,
            timestamp: new Date().toISOString(),
          };
          steps.push(fillStep);
          pageTrailSteps.push({ ...fillStep, stepIndex: pageTrailSteps.length + 1 });
          log(`Filled ${inputNode.semanticLocator} with "${val}"`);
        } catch {
          // Element may be hidden or detached
        }
      }

      const clickables = selectClickableNodesForPage(pageState.nodes, maxActions);
      let currentLandedState = inputs.length === 0 ? pageState : null;

      for (const actionNode of clickables) {
        if (graph.hasExceededBudget()) break;
        const gate = evaluateClickableActionCandidate({
          node: actionNode,
          baseUrl: project.baseUrl,
          allowedDomains: project.allowedDomains,
          landedUrl,
          queuedUrls,
          clickedGlobalNavLocators,
        });
        if (!gate.execute) {
          if (gate.logMessage) log(gate.logMessage);
          continue;
        }

        const activeNormalized = normalizeCrawlUrl(page.url(), landedUrl);
        if (activeNormalized !== landedUrl) {
          await page.goto(landedUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          await page.waitForTimeout(250);
          currentLandedState = null;
        }

        const [resolvedClick, beforeState, beforeClickShot] = await Promise.all([
          resolvePlaywrightLocatorWithHealing(page, actionNode),
          currentLandedState
            ? Promise.resolve(currentLandedState)
            : extractPageA11yNodes(page, project.destructiveActionsBlocked),
          captureScreenshots ? capturePngDataUrl(page) : Promise.resolve(undefined),
        ]);
        const locator = resolvedClick.locator;
        const urlBefore = page.url();
        const consoleBefore = consoleEvents.length;
        const networkBefore = networkEvents.length;
        const protoBefore = protocolCandidates.length;
        const clickStart = Date.now();
        let fullDocLoaded = false;
        const onLoad = () => {
          fullDocLoaded = true;
        };
        page.once('load', onLoad);

        try {
          await locator.click({ timeout: 3000 });
        } catch {
          page.off('load', onLoad);
          continue;
        }

        await waitForDomMutationStability(
          page,
          DEFAULT_NETWORK_IDLE_DEBOUNCE_MS,
          DEFAULT_DEAD_END_TIMEOUT_MS
        );
        page.off('load', onLoad);
        const [afterState, clickScreenshot] = await Promise.all([
          extractPageA11yNodes(page, project.destructiveActionsBlocked),
          captureScreenshots ? capturePngDataUrl(page) : Promise.resolve(undefined),
        ]);
        const urlAfter = page.url();
        const normalizedAfter = normalizeCrawlUrl(urlAfter, landedUrl) ?? urlAfter;
        currentLandedState = normalizedAfter === landedUrl ? afterState : null;
        const pixelDiff =
          beforeClickShot && clickScreenshot
            ? diffPngDataUrls(beforeClickShot, clickScreenshot)
            : null;

        const snapBefore: SnapshotFrame | undefined = beforeClickShot
          ? {
              stepIndex: steps.length + 1,
              title: beforeState.title,
              url: urlBefore,
              viewport: primaryViewport,
              domSignature: beforeState.domSignature,
              domSummary: beforeState.domSummary,
              htmlPreview: beforeState.htmlPreview,
              screenshotDataUrl: beforeClickShot,
              consoleEvents: [],
              networkEvents: [],
              capturedAt: new Date().toISOString(),
            }
          : undefined;

        const snapAfter: SnapshotFrame = {
          stepIndex: steps.length + 1,
          title: afterState.title,
          url: urlAfter,
          viewport: primaryViewport,
          domSignature: afterState.domSignature,
          domSummary: afterState.domSummary,
          htmlPreview: afterState.htmlPreview,
          screenshotDataUrl: clickScreenshot,
          heatmapDataUrl: pixelDiff?.heatmapDataUrl,
          pixelMismatchPct: pixelDiff?.mismatchPct,
          highlightedBox: actionNode.boundingBox,
          consoleEvents: consoleEvents.slice(consoleBefore),
          networkEvents: networkEvents.slice(networkBefore),
          capturedAt: new Date().toISOString(),
        };

        const clickStep: ActionStep = {
          stepIndex: steps.length + 1,
          actionType: 'click',
          targetLocator: resolvedClick.resolvedExpression,
          fallbackLocators: actionNode.fallbackLocators,
          frameChain: actionNode.frameChain,
          targetLabel: actionNode.name,
          urlBefore,
          urlAfter,
          domSummaryBefore: beforeState.domSummary,
          domSummaryAfter: afterState.domSummary,
          snapshotBefore: snapBefore,
          snapshotAfter: snapAfter,
          durationMs: Date.now() - clickStart,
          timestamp: new Date().toISOString(),
        };
        steps.push(clickStep);
        const reproStepsForClick: ActionStep[] = [
          ...pageTrailSteps,
          { ...clickStep, stepIndex: pageTrailSteps.length + 1 },
        ];
        log(`Clicked ${actionNode.semanticLocator} -> ${urlAfter}`);

        const newConsoles = consoleEvents.slice(consoleBefore);
        const newNetworks = networkEvents.slice(networkBefore);
        const newProtocols = protocolCandidates.slice(protoBefore).map((cand) => ({
          ...cand,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: reproStepsForClick,
          snapshots: [snapAfter],
        }));

        candidateDefects.push(
          ...detectConsoleDefects({
            consoleEvents: newConsoles,
            pageUrl: urlAfter,
            failingLocator: actionNode.semanticLocator,
            reproductionSteps: reproStepsForClick,
            snapshots: [snapAfter],
          }),
          ...detectNetworkDefects({
            networkEvents: newNetworks,
            pageUrl: urlAfter,
            failingLocator: actionNode.semanticLocator,
            reproductionSteps: reproStepsForClick,
            snapshots: [snapAfter],
          }),
          ...newProtocols
        );

        const deadEnd = detectDeadEndDefect({
          clickedNode: actionNode,
          urlBefore,
          urlAfter,
          domSignatureBefore: beforeState.domSignature,
          domSignatureAfter: afterState.domSignature,
          newConsoleErrorCount: newConsoles.filter((e) => e.level === 'error').length,
          newNetworkEventCount: newNetworks.length + newProtocols.length,
          pageTitleAfter: afterState.title,
          hasInfiniteSpinner: afterState.hasActiveSpinner,
          waitDurationMs: DEFAULT_DEAD_END_TIMEOUT_MS,
          reproductionSteps: reproStepsForClick,
          snapshots: [snapAfter],
        });
        if (deadEnd) candidateDefects.push(deadEnd);

        if (
          (fullDocLoaded || normalizedAfter !== landedUrl) &&
          graph.canVisitDepth(entry.depth + 1) &&
          normalizedAfter !== landedUrl &&
          isUrlWithinDomainBounds(normalizedAfter, project.baseUrl, project.allowedDomains) &&
          !queuedUrls.has(normalizedAfter)
        ) {
          queuedUrls.add(normalizedAfter);
          if (!discoveredUrls.includes(normalizedAfter)) discoveredUrls.push(normalizedAfter);
          queue.push({
            url: normalizedAfter,
            depth: entry.depth + 1,
            trailSteps: reproStepsForClick,
            parentStateHash: crawlNode.stateHash,
            viaLocator: actionNode.semanticLocator,
            viaLabel: actionNode.name,
          });
        } else {
          const { node: nextNode } = graph.registerState({
            url: normalizedAfter,
            title: afterState.title,
            depth: entry.depth + 1,
            a11yNodes: afterState.nodes,
          });
          graph.recordTransition({
            fromHash: crawlNode.stateHash,
            toHash: nextNode.stateHash,
            actionLocator: actionNode.semanticLocator,
            actionLabel: actionNode.name,
          });
        }
      }
    }

    let failedUnverifiedFlowCount = 0;
    if (engineV2Enabled && options.flows && options.flows.length > 0) {
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      for (const flow of options.flows) {
        const flowResult = await runStatefulFlow({
          page,
          context,
          flow,
          baseUrl: startUrl,
          allowTransactionalFlows: project.allowTransactionalFlows,
        });
        if (flowResult.candidates.length > 0) {
          candidateDefects.push(...flowResult.candidates);
        } else if (flowResult.status === 'failed') {
          failedUnverifiedFlowCount += 1;
        }
        log(`[Flow:${flow.id}] status=${flowResult.status}`);
      }
    }

    await context.close();
    context = null;

    if (recordedVideo) {
      try {
        const videoPath = await recordedVideo.path();
        if (videoPath && fs.existsSync(videoPath)) {
          const st = fs.statSync(videoPath);
          if (st.size > 0) {
            if (options.scratchDir && options.skipInlineMediaBase64) {
              replayVideoPath = videoPath;
              log(
                `[Video] Recorded ${(st.size / 1024).toFixed(1)}KB WebM session replay (zero-copy scratch stream).`
              );
            } else if (st.size <= 2_500_000) {
              const buf = fs.readFileSync(videoPath);
              replayVideoUrl = `data:video/webm;base64,${buf.toString('base64')}`;
              log(`[Video] Recorded ${(buf.byteLength / 1024).toFixed(1)}KB WebM session replay.`);
            }
          }
        }
      } catch {
        // Ignore unavailable video file
      }
    }

    if (options.signal?.aborted) {
      throw new Error('Audit aborted');
    }

    // Phase 2: Multi-viewport responsive sweep
    await runResponsiveSweep({
      browser,
      viewports: viewports.slice(1),
      discoveredUrls,
      project,
      storageStateOption,
      captureScreenshots,
      candidateDefects,
      securityPolicy,
      log,
    });

    if (options.signal?.aborted) {
      throw new Error('Audit aborted');
    }

    // Phase 3: Replay Verification Gate
    const { verifiedDefects, scripts, traceUrl, traceZipPath } = await runPlaywrightReplayGate({
      browser,
      candidateDefects,
      project,
      runId,
      primaryViewport,
      storageStateOption,
      securityPolicy,
      replayConcurrency: options.replayConcurrency,
      enableEngineV2: engineV2Enabled,
      routeStatsByRoute: options.routeStatsByRoute,
      scratchDir: options.scratchDir,
      skipInlineMediaBase64: options.skipInlineMediaBase64,
    });

    const suppressedSet = new Set(options.suppressedSignatures ?? []);
    if (suppressedSet.size > 0) {
      for (const defect of verifiedDefects) {
        if (defect.signatureHash && suppressedSet.has(defect.signatureHash)) {
          defect.suppressedByPolicy = true;
          if (defect.verificationStatus === 'VERIFIED_DEFECT') {
            defect.verificationStatus = 'INTERMITTENT_WARNING';
          }
        }
      }
    }

    const geminiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    if (geminiKey) {
      for (const defect of verifiedDefects) {
        if (
          defect.verificationStatus !== 'VERIFIED_DEFECT' ||
          defect.suppressedByPolicy ||
          !defect.screenshotUrl
        ) {
          continue;
        }
        const vision = await analyzeScreenshotWithGeminiVision({
          screenshotBase64: defect.screenshotUrl,
          pageUrl: defect.pageUrl,
          apiKey: geminiKey,
        });
        if (vision.analyzed) {
          defect.geminiVisionReport = vision.summary;
        }
      }
    }

    const verifiedOnly = verifiedDefects.filter(
      (d) => d.verificationStatus === 'VERIFIED_DEFECT' && !d.suppressedByPolicy
    ).length;
    const coverageIncomplete =
      verifiedOnly === 0 &&
      (coverageGaps.length > 0 || failedUnverifiedFlowCount > 0 || graph.getVisitedCount() === 0);

    return {
      id: runId,
      projectId: project.id,
      projectName: project.name,
      targetUrl: project.baseUrl,
      triggerType: options.triggerType ?? 'MANUAL',
      status: verifiedOnly > 0 ? 'FAILED' : coverageIncomplete ? 'COVERAGE_INCOMPLETE' : 'PASSED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: graph.getVisitedCount(),
      actionsExecutedCount: steps.length,
      defectsCount: verifiedOnly,
      intermittentWarningsCount: verifiedDefects.filter(
        (d) => d.verificationStatus !== 'VERIFIED_DEFECT' || d.suppressedByPolicy
      ).length,
      durationMs: Math.max(150, Date.now() - startedAtMs),
      crawlNodes: graph.getNodes(),
      steps,
      defects: verifiedDefects,
      scripts,
      replayVideoUrl,
      traceUrl,
      artifactFiles:
        replayVideoPath || traceZipPath
          ? {
              ...(replayVideoPath ? { replayVideoPath } : {}),
              ...(traceZipPath ? { traceZipPath } : {}),
            }
          : undefined,
      startupMetrics: {
        warmReused,
        acquireMs,
        setupCacheHit,
      },
      coverageGaps: coverageGaps.length > 0 ? coverageGaps : undefined,
      protocolSkippedCount: protocolSkippedCount > 0 ? protocolSkippedCount : undefined,
      candidateBaselines: candidateBaselines.length > 0 ? candidateBaselines : undefined,
      logs,
      startedAt,
      completedAt: new Date().toISOString(),
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    if (context) await context.close().catch(() => {});
    if (browserLease) {
      await browserLease.release().catch(() => {});
    } else if (ownedBrowser) {
      await ownedBrowser.close().catch(() => {});
    }
    if (videoTempDir && ownsVideoTempDir) {
      fs.rmSync(videoTempDir, { recursive: true, force: true });
    }
  }
}

export interface FastDefectReplayResult {
  reproduced: boolean;
  durationMs: number;
  message: string;
  healedFromLocator?: string;
  healedToLocator?: string;
}

/**
 * Replays ONLY a single verified defect's reproduction steps in an isolated Chromium context (<5s)
 * so developers can re-verify whether a bug fix resolved the regression without a full BFS crawl.
 */
export async function replaySingleDefect(
  project: Project,
  defect: DetectedDefect,
  options: { workerSecret?: string; allowPrivateTargets?: boolean; reuseBrowserPool?: boolean } = {}
): Promise<FastDefectReplayResult> {
  const startedAt = Date.now();
  const securityPolicy = resolveTargetSecurityPolicy(project.baseUrl, options.allowPrivateTargets);
  const resolvedStorageJson = await resolveWorkerStorageState(
    project,
    options.workerSecret ?? process.env.QAFORGE_VAULT_SECRET
  );
  const parsedAuth = sharedCrawlSetupCache.getOrParseAuth(
    project.id,
    project.baseUrl,
    resolvedStorageJson || ''
  );
  const storageStateOption = parsedAuth.storageStateOption;

  const usePool = Boolean(options.reuseBrowserPool ?? process.env.QAFORGE_BROWSER_POOL === 'true');
  let browserLease: AcquiredBrowserLease | null = null;
  let ownedBrowser: Browser | null = null;
  let browser: Browser;
  if (usePool) {
    browserLease = await sharedBrowserPool.acquire();
    browser = browserLease.browser;
  } else {
    ownedBrowser = await chromium.launch(getPlaywrightLaunchOptions());
    browser = ownedBrowser;
  }

  const viewport = defect.visualEvidence?.viewport ?? DEFAULT_DESKTOP_VIEWPORT;
  const ctx = await createSsrfGuardedContext(
    browser,
    {
      viewport,
      storageState: storageStateOption,
    },
    securityPolicy
  );
  const page = await ctx.newPage();
  const rConsole: ConsoleEvent[] = [];
  const rNetwork: NetworkEvent[] = [];
  attachPageListeners(page, rConsole, rNetwork);

  let healedFromLocator: string | undefined;
  let healedToLocator: string | undefined;

  try {
    const firstGoto = defect.reproductionSteps.find((s) => s.actionType === 'goto');
    await page.goto(firstGoto?.urlAfter || defect.pageUrl || project.baseUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 15_000,
    });
    await page.waitForTimeout(250);

    for (const st of defect.reproductionSteps) {
      if (st.actionType === 'goto') {
        const curr = normalizeCrawlUrl(page.url(), project.baseUrl);
        const dest = normalizeCrawlUrl(st.urlAfter, project.baseUrl);
        if (dest && curr !== dest) {
          await page.goto(st.urlAfter, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          await page.waitForTimeout(200);
        }
        continue;
      }
      const stateNow = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      const match = stateNow.nodes.find((n) => n.semanticLocator === st.targetLocator);
      const targetNode =
        match ??
        ({
          id: 'single-replay',
          role: 'button',
          name: st.targetLabel,
          semanticLocator: st.targetLocator,
          fallbackLocators: st.fallbackLocators ?? defect.fallbackLocators,
          tagName: 'button',
          disabled: false,
          destructiveBlocked: false,
          boundingBox: { x: 0, y: 0, width: 0, height: 0 },
        } as const);
      const resolved = await resolvePlaywrightLocatorWithHealing(page, targetNode);
      if (resolved.healedToLocator) {
        healedFromLocator = resolved.healedFromLocator;
        healedToLocator = resolved.healedToLocator;
      }
      if (st.actionType === 'fill') {
        await resolved.locator.fill(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
      } else if (st.actionType === 'select') {
        await resolved.locator.selectOption(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
      } else if (st.actionType === 'click') {
        await resolved.locator.click({ timeout: 2500 }).catch(() => {});
        await waitForDomMutationStability(page, 300, 700);
      }
    }

    let reproduced = false;
    if (defect.type === 'Console') {
      reproduced = rConsole.some((e) => e.level === 'error');
    } else if (defect.type === 'Network500') {
      reproduced = rNetwork.some((e) => e.status >= 400);
    } else if (defect.type === 'VisualOverlap') {
      const after = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      const vis = detectVisualOverlaps({
        nodes: after.nodes,
        pageUrl: page.url(),
        viewport,
        documentScrollWidth: after.scrollWidth,
        reproductionSteps: defect.reproductionSteps,
        snapshots: [],
      });
      reproduced = vis.length > 0;
    } else if (defect.type === 'A11yViolation') {
      const after = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      reproduced =
        detectA11yViolations({
          nodes: after.nodes,
          pageUrl: page.url(),
          reproductionSteps: defect.reproductionSteps,
          snapshots: [],
        }).length > 0;
    } else {
      const after = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      reproduced = after.hasActiveSpinner || (rConsole.length === 0 && rNetwork.length === 0);
    }

    return {
      reproduced,
      durationMs: Date.now() - startedAt,
      message: reproduced
        ? `Defect still reproduces (${defect.type}) during targeted replay.`
        : `Resolved! Defect no longer triggers on targeted replay.`,
      healedFromLocator,
      healedToLocator,
    };
  } finally {
    await ctx.close().catch(() => {});
    if (browserLease) {
      await browserLease.release().catch(() => {});
    } else if (ownedBrowser) {
      await ownedBrowser.close().catch(() => {});
    }
  }
}
