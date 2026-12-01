import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type {
  A11yNode,
  ActionStep,
  ConsoleEvent,
  DetectedDefect,
  NetworkEvent,
  PlaywrightScript,
  Project,
  SnapshotFrame,
  TestRun,
  TriggerType,
} from '../types';
import {
  collectDomA11ySnapshot,
  INTERACTIVE_SELECTOR,
  isUrlWithinDomainBounds,
  normalizeRawA11yItems,
} from './a11yParser';
import { parseStorageState, resolveWorkerStorageState } from './authInjector';
import {
  DEFAULT_DEAD_END_TIMEOUT_MS,
  DEFAULT_NETWORK_IDLE_DEBOUNCE_MS,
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
  workerSecret?: string;
  viewport?: ViewportSpec;
  viewports?: ViewportSpec[];
  onLog?: (line: string) => void;
}

interface BfsQueueEntry {
  url: string;
  depth: number;
  trailSteps: ActionStep[];
  parentStateHash?: string;
  viaLocator?: string;
  viaLabel?: string;
}

export function normalizeCrawlUrl(rawHref: string, currentUrl: string): string | null {
  if (!rawHref || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:')) {
    return null;
  }
  try {
    const resolved = new URL(rawHref, currentUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return null;
    }
    resolved.hash = '';
    const str = resolved.toString();
    return resolved.pathname.length > 1 && str.endsWith('/') ? str.slice(0, -1) : str;
  } catch {
    return null;
  }
}

async function extractPageA11yNodes(
  page: Page,
  destructiveActionsBlocked: boolean
): Promise<{
  nodes: A11yNode[];
  domSignature: string;
  domSummary: string;
  title: string;
  scrollWidth: number;
  htmlPreview: string;
}> {
  const raw = await page.evaluate(collectDomA11ySnapshot, {
    selector: INTERACTIVE_SELECTOR,
    requireVisibleBounds: true,
  });
  const nodes = normalizeRawA11yItems(raw.items, { destructiveActionsBlocked });

  return {
    nodes,
    domSignature: raw.domSignature,
    domSummary: raw.domSummary,
    title: raw.title,
    scrollWidth: raw.scrollWidth,
    htmlPreview: raw.htmlPreview,
  };
}

function attachPageListeners(
  page: Page,
  consoleEvents: ConsoleEvent[],
  networkEvents: NetworkEvent[]
): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleEvents.push({
        level: 'error',
        message: msg.text(),
        source: msg.location()?.url || page.url(),
        timestamp: new Date().toISOString(),
      });
    }
  });

  page.on('pageerror', (err) => {
    consoleEvents.push({
      level: 'error',
      message: err.message,
      stack: err.stack,
      source: page.url(),
      timestamp: new Date().toISOString(),
    });
  });

  page.on('response', async (res) => {
    const status = res.status();
    if (status < 400) return;
    let responseBody: string;
    try {
      responseBody = (await res.text()).slice(0, 600);
    } catch {
      responseBody = '';
    }
    const req = res.request();
    networkEvents.push({
      url: res.url(),
      method: req.method(),
      status,
      requestPayload: req.postData() ?? undefined,
      responseBody,
      durationMs: 0,
      timestamp: new Date().toISOString(),
    });
  });
}

async function resolvePlaywrightLocator(page: Page, node: A11yNode) {
  if (
    (node.role === 'textbox' || node.role === 'searchbox' || node.role === 'combobox') &&
    node.label
  ) {
    return page.getByLabel(node.label).first();
  }
  if ((node.role === 'textbox' || node.role === 'searchbox') && node.placeholder) {
    return page.getByPlaceholder(node.placeholder).first();
  }
  return page.getByRole(node.role, { name: node.name }).first();
}

function resolveChromiumExecutable(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (defaultPath && fs.existsSync(defaultPath)) {
    return defaultPath;
  }
  const cacheDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const dirs = fs.readdirSync(cacheDir).filter((d) => d.startsWith('chromium-'));
    for (const dir of dirs) {
      const candidate = path.join(cacheDir, dir, 'chrome-linux64', 'chrome');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

/**
 * Executes a real headless Chromium multi-page BFS crawl + responsive multi-viewport sweep +
 * Multi-Vector Defect Detection + 2x Replay Verification Gate + .spec.ts Synthesis.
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
  const parsedAuth = parseStorageState(resolvedStorageJson || '', project.baseUrl);
  const maxPages = options.maxPages ?? 15;
  const maxDepth = options.maxDepth ?? 3;
  const maxActions = options.maxActionsPerPage ?? 8;
  const graph = new PageGraph({
    maxPages,
    maxDepth,
    startedAtMs,
  });
  const steps: ActionStep[] = [];
  const candidateDefects: CandidateDefect[] = [];
  const discoveredUrls: string[] = [];
  const queuedUrls = new Set<string>();
  const clickedGlobalNavLocators = new Set<string>();

  const startUrl = normalizeCrawlUrl(project.baseUrl, project.baseUrl) ?? project.baseUrl;
  const queue: BfsQueueEntry[] = [{ url: startUrl, depth: 0, trailSteps: [] }];
  queuedUrls.add(startUrl);

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    });
    const storageStateOption =
      parsedAuth.cookieCount > 0 || parsedAuth.localStorageKeyCount > 0
        ? parsedAuth.storageState
        : undefined;

    context = await browser.newContext({
      viewport: primaryViewport,
      storageState: storageStateOption,
    });
    const page = await context.newPage();

    const consoleEvents: ConsoleEvent[] = [];
    const networkEvents: NetworkEvent[] = [];
    attachPageListeners(page, consoleEvents, networkEvents);

    log(
      `Launching headless Chromium (${primaryViewport.width}x${primaryViewport.height}) -> ${startUrl}`
    );

    // Phase 1: Multi-page BFS frontier crawl on primary viewport
    while (queue.length > 0 && !graph.hasExceededBudget()) {
      const entry = queue.shift()!;
      const navStart = Date.now();
      const urlBeforeNav = page.url();
      const consoleBeforeNav = consoleEvents.length;
      const networkBeforeNav = networkEvents.length;

      await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await page.waitForTimeout(DEFAULT_NETWORK_IDLE_DEBOUNCE_MS);

      const pageState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      const landedUrl = normalizeCrawlUrl(page.url(), entry.url) ?? page.url();
      const { node: crawlNode, isNew } = graph.registerState({
        url: landedUrl,
        title: pageState.title,
        depth: entry.depth,
        a11yNodes: pageState.nodes,
      });

      if (!discoveredUrls.includes(landedUrl)) {
        discoveredUrls.push(landedUrl);
      }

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

      const gotoSnap: SnapshotFrame = {
        stepIndex: steps.length + 1,
        title: pageState.title,
        url: landedUrl,
        viewport: primaryViewport,
        domSignature: pageState.domSignature,
        domSummary: pageState.domSummary,
        htmlPreview: pageState.htmlPreview,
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

      log(
        `[Depth ${entry.depth}] Mapped ${pageState.nodes.length} A11y nodes at ${landedUrl} (hash=${crawlNode.stateHash})`
      );

      // Page-load console/network/visual checks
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
        })
      );

      // Enqueue newly discovered in-bounds non-hash links into BFS frontier within maxDepth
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

      // Fill inputs on current page
      const inputs = pageState.nodes
        .filter(
          (n) =>
            (n.role === 'textbox' || n.role === 'searchbox' || n.role === 'combobox') && !n.disabled
        )
        .slice(0, 6);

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

      // Click safe interactive controls on current page
      const clickables = pageState.nodes
        .filter(
          (n) => (n.role === 'button' || n.role === 'tab' || n.role === 'link') && !n.disabled
        )
        .slice(0, maxActions);

      for (const actionNode of clickables) {
        if (graph.hasExceededBudget()) break;
        if (actionNode.destructiveBlocked) {
          log(`Blocked destructive element: "${actionNode.name}"`);
          continue;
        }
        if (
          actionNode.href &&
          !isUrlWithinDomainBounds(actionNode.href, project.baseUrl, project.allowedDomains)
        ) {
          log(`Blocked out-of-bounds link: ${actionNode.href}`);
          continue;
        }
        if (actionNode.role === 'link' && actionNode.href && !actionNode.href.startsWith('#')) {
          const resolvedLink = normalizeCrawlUrl(actionNode.href, landedUrl);
          if (resolvedLink && resolvedLink !== landedUrl && queuedUrls.has(resolvedLink)) {
            continue;
          }
        }
        if (actionNode.inGlobalNav && clickedGlobalNavLocators.has(actionNode.semanticLocator)) {
          log(`Deduplicated shared global nav control: ${actionNode.semanticLocator}`);
          continue;
        }
        if (actionNode.inGlobalNav) {
          clickedGlobalNavLocators.add(actionNode.semanticLocator);
        }

        // Return to current BFS page if a previous click navigated away
        const activeNormalized = normalizeCrawlUrl(page.url(), landedUrl);
        if (activeNormalized !== landedUrl) {
          await page.goto(landedUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          await page.waitForTimeout(250);
        }

        const locator = await resolvePlaywrightLocator(page, actionNode);
        const beforeState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
        const urlBefore = page.url();
        const consoleBefore = consoleEvents.length;
        const networkBefore = networkEvents.length;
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

        await page.waitForTimeout(DEFAULT_DEAD_END_TIMEOUT_MS);
        page.off('load', onLoad);
        const afterState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
        const urlAfter = page.url();
        const normalizedAfter = normalizeCrawlUrl(urlAfter, landedUrl) ?? urlAfter;

        const snapAfter: SnapshotFrame = {
          stepIndex: steps.length + 1,
          title: afterState.title,
          url: urlAfter,
          viewport: primaryViewport,
          domSignature: afterState.domSignature,
          domSummary: afterState.domSummary,
          htmlPreview: afterState.htmlPreview,
          highlightedBox: actionNode.boundingBox,
          consoleEvents: consoleEvents.slice(consoleBefore),
          networkEvents: networkEvents.slice(networkBefore),
          capturedAt: new Date().toISOString(),
        };

        const clickStep: ActionStep = {
          stepIndex: steps.length + 1,
          actionType: 'click',
          targetLocator: actionNode.semanticLocator,
          targetLabel: actionNode.name,
          urlBefore,
          urlAfter,
          domSummaryBefore: beforeState.domSummary,
          domSummaryAfter: afterState.domSummary,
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
          })
        );

        const deadEnd = detectDeadEndDefect({
          clickedNode: actionNode,
          urlBefore,
          urlAfter,
          domSignatureBefore: beforeState.domSignature,
          domSignatureAfter: afterState.domSignature,
          newConsoleErrorCount: newConsoles.filter((e) => e.level === 'error').length,
          newNetworkEventCount: newNetworks.length,
          pageTitleAfter: afterState.title,
          waitDurationMs: DEFAULT_DEAD_END_TIMEOUT_MS,
          reproductionSteps: reproStepsForClick,
          snapshots: [snapAfter],
        });
        if (deadEnd) candidateDefects.push(deadEnd);

        if (
          fullDocLoaded &&
          graph.canVisitDepth(entry.depth + 1) &&
          normalizedAfter !== landedUrl &&
          isUrlWithinDomainBounds(normalizedAfter, project.baseUrl, project.allowedDomains) &&
          !queuedUrls.has(normalizedAfter)
        ) {
          queuedUrls.add(normalizedAfter);
          if (!discoveredUrls.includes(normalizedAfter)) {
            discoveredUrls.push(normalizedAfter);
          }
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

    await context.close();
    context = null;

    // Phase 2: Multi-viewport responsive sweep (e.g., Mobile 390x844) across discovered URLs
    for (const secViewport of viewports.slice(1)) {
      log(
        `Running responsive viewport pass (${secViewport.width}x${secViewport.height}) across ${discoveredUrls.length} URL(s)`
      );
      const vpContext = await browser.newContext({
        viewport: secViewport,
        storageState: storageStateOption,
      });
      const vpPage = await vpContext.newPage();
      const vpConsole: ConsoleEvent[] = [];
      const vpNetwork: NetworkEvent[] = [];
      attachPageListeners(vpPage, vpConsole, vpNetwork);

      try {
        for (const targetUrl of discoveredUrls) {
          const cBefore = vpConsole.length;
          const nBefore = vpNetwork.length;
          await vpPage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
          await vpPage.waitForTimeout(DEFAULT_NETWORK_IDLE_DEBOUNCE_MS);

          const vpState = await extractPageA11yNodes(vpPage, project.destructiveActionsBlocked);
          const vpSnap: SnapshotFrame = {
            stepIndex: 1,
            title: vpState.title,
            url: targetUrl,
            viewport: secViewport,
            domSignature: vpState.domSignature,
            domSummary: vpState.domSummary,
            htmlPreview: vpState.htmlPreview,
            consoleEvents: vpConsole.slice(cBefore),
            networkEvents: vpNetwork.slice(nBefore),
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

          candidateDefects.push(
            ...detectVisualOverlaps({
              nodes: vpState.nodes,
              pageUrl: targetUrl,
              viewport: secViewport,
              documentScrollWidth: vpState.scrollWidth,
              reproductionSteps: vpSteps,
              snapshots: [vpSnap],
            })
          );
        }
      } finally {
        await vpContext.close();
      }
    }

    // Phase 3: Replay Verification Gate (2 isolated browser.newContext() runs per candidate)
    const verifiedDefects: DetectedDefect[] = [];
    const scripts: PlaywrightScript[] = [];
    let intermittentWarningsCount = 0;

    const uniqueCandidates = Array.from(
      new Map(candidateDefects.map((c) => [c.signature, c])).values()
    );

    for (let i = 0; i < uniqueCandidates.length; i++) {
      const candidate = uniqueCandidates[i];
      const replayViewport =
        candidate.visualEvidence?.viewport ?? candidate.snapshots[0]?.viewport ?? primaryViewport;

      const gateResult = await verifyDefectWithReplayGate({
        candidate,
        testRunId: runId,
        defectId: `def-${runId}-${i + 1}`,
        requiredPasses: 2,
        replayExecutor: async (reproSteps, targetCandidate) => {
          const replayCtx = await browser!.newContext({
            viewport: replayViewport,
            storageState: storageStateOption,
          });
          const replayPage = await replayCtx.newPage();
          const rConsole: ConsoleEvent[] = [];
          const rNetwork: NetworkEvent[] = [];
          attachPageListeners(replayPage, rConsole, rNetwork);

          try {
            const firstGoto = reproSteps.find((s) => s.actionType === 'goto');
            await replayPage.goto(firstGoto?.urlAfter || project.baseUrl, {
              waitUntil: 'domcontentloaded',
              timeout: 15_000,
            });
            await replayPage.waitForTimeout(300);

            for (const st of reproSteps) {
              if (st.actionType === 'goto') {
                const currentNorm = normalizeCrawlUrl(replayPage.url(), project.baseUrl);
                const targetNorm = normalizeCrawlUrl(st.urlAfter, project.baseUrl);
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
                project.destructiveActionsBlocked
              );
              const match = stateNow.nodes.find((n) => n.semanticLocator === st.targetLocator);
              if (!match) continue;
              const loc = await resolvePlaywrightLocator(replayPage, match);
              if (st.actionType === 'fill') {
                await loc.fill(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
              } else if (st.actionType === 'select') {
                await loc.selectOption(st.inputValue ?? '', { timeout: 2500 }).catch(() => {});
              } else if (st.actionType === 'click') {
                await loc.click({ timeout: 2500 }).catch(() => {});
                await replayPage.waitForTimeout(500);
              }
            }

            if (targetCandidate.type === 'Console') {
              return { reproduced: rConsole.some((e) => e.level === 'error') };
            }
            if (targetCandidate.type === 'Network500') {
              return { reproduced: rNetwork.some((e) => e.status >= 400) };
            }
            if (targetCandidate.type === 'VisualOverlap') {
              const after = await extractPageA11yNodes(
                replayPage,
                project.destructiveActionsBlocked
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
            return { reproduced: rConsole.length === 0 && rNetwork.length === 0 };
          } finally {
            await replayCtx.close();
          }
        },
      });

      if (gateResult.verificationStatus === 'VERIFIED_DEFECT') {
        const script = synthesizePlaywrightScript(gateResult.defect, project);
        gateResult.defect.scriptId = script.id;
        scripts.push(script);
        verifiedDefects.push(gateResult.defect);
      } else {
        intermittentWarningsCount += 1;
        verifiedDefects.push(gateResult.defect);
      }
    }

    const verifiedOnly = verifiedDefects.filter(
      (d) => d.verificationStatus === 'VERIFIED_DEFECT'
    ).length;

    return {
      id: runId,
      projectId: project.id,
      projectName: project.name,
      targetUrl: project.baseUrl,
      triggerType: options.triggerType ?? 'MANUAL',
      status: verifiedOnly > 0 ? 'FAILED' : 'PASSED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: graph.getVisitedCount(),
      actionsExecutedCount: steps.length,
      defectsCount: verifiedOnly,
      intermittentWarningsCount,
      durationMs: Math.max(150, Date.now() - startedAtMs),
      crawlNodes: graph.getNodes(),
      steps,
      defects: verifiedDefects,
      scripts,
      logs,
      startedAt,
      completedAt: new Date().toISOString(),
    };
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }
}
