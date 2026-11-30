import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type {
  A11yNode,
  A11yRole,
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
  buildSemanticLocator,
  isDestructiveActionLabel,
  isUrlWithinDomainBounds,
} from './a11yParser';
import { parseStorageState } from './authInjector';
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

export interface PlaywrightAuditOptions {
  triggerType?: TriggerType;
  maxPages?: number;
  maxActionsPerPage?: number;
  viewport?: { width: number; height: number };
  onLog?: (line: string) => void;
}

interface RawInPageNode {
  id: string;
  role: A11yRole;
  name: string;
  tagName: string;
  inputType?: string;
  label?: string;
  placeholder?: string;
  href?: string;
  value?: string;
  options?: string[];
  disabled: boolean;
  isAlreadyActive: boolean;
  boundingBox: { x: number; y: number; width: number; height: number };
  isClipped: boolean;
  selectorIndex: number;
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
  const raw = await page.evaluate(() => {
    const selector = [
      'button',
      'a[href]',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      '[role="button"]',
      '[role="link"]',
      '[role="textbox"]',
      '[role="searchbox"]',
      '[role="combobox"]',
      '[role="tab"]',
      '[role="menuitem"]',
    ].join(', ');

    const validRoles = new Set([
      'button',
      'link',
      'textbox',
      'searchbox',
      'combobox',
      'checkbox',
      'radio',
      'tab',
      'menuitem',
    ]);

    const inferRole = (el: Element): string | null => {
      const explicit = el.getAttribute('role')?.trim().toLowerCase();
      if (explicit && validRoles.has(explicit)) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'button') return 'button';
      if (tag === 'a' && el.hasAttribute('href')) return 'link';
      if (tag === 'select') return 'combobox';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'input') {
        const type = (el.getAttribute('type') || 'text').toLowerCase();
        if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
        if (type === 'checkbox') return 'checkbox';
        if (type === 'radio') return 'radio';
        if (type === 'search') return 'searchbox';
        return 'textbox';
      }
      return null;
    };

    const resolveLabel = (el: Element): string | undefined => {
      const id = el.getAttribute('id');
      if (id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (lbl?.textContent?.trim()) return lbl.textContent.trim();
      }
      const wrap = el.closest('label');
      return wrap?.textContent?.trim() || undefined;
    };

    const elements = Array.from(document.querySelectorAll(selector));
    const items: RawInPageNode[] = [];

    elements.forEach((el, idx) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const role = inferRole(el);
      if (!role) return;

      const ariaLabel = el.getAttribute('aria-label')?.trim();
      const labelText = resolveLabel(el);
      const placeholder = el.getAttribute('placeholder')?.trim() || undefined;
      const title = el.getAttribute('title')?.trim();
      const tag = el.tagName.toLowerCase();
      const inputType =
        tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
      const inputVal =
        tag === 'input' && ['submit', 'button', 'reset'].includes(inputType || '')
          ? el.getAttribute('value')?.trim()
          : undefined;
      const text = el.textContent?.replace(/\s+/g, ' ').trim();
      const name =
        ariaLabel || labelText || inputVal || text || placeholder || title || `${role}-${idx}`;

      const htmlEl = el as HTMLElement;
      const style = window.getComputedStyle(el);
      const isClipped =
        (style.overflowX === 'hidden' || style.textOverflow === 'ellipsis') &&
        htmlEl.clientWidth > 0 &&
        htmlEl.scrollWidth > htmlEl.clientWidth + 2;

      const options =
        tag === 'select'
          ? Array.from(el.querySelectorAll('option')).map(
              (o) => o.getAttribute('value') || o.textContent?.trim() || ''
            )
          : undefined;

      items.push({
        id: el.getAttribute('id') || `pw-${role}-${idx}`,
        role: role as A11yRole,
        name,
        tagName: tag,
        inputType,
        label: ariaLabel || labelText,
        placeholder,
        href: el.getAttribute('href') || undefined,
        value: (el as HTMLInputElement).value ?? undefined,
        options,
        disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
        isAlreadyActive:
          el.getAttribute('aria-selected') === 'true' ||
          el.getAttribute('aria-pressed') === 'true' ||
          el.getAttribute('aria-current') === 'page' ||
          el.getAttribute('aria-current') === 'true',
        boundingBox: {
          x: Math.round(rect.left * 100) / 100,
          y: Math.round(rect.top * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        isClipped,
        selectorIndex: idx,
      });
    });

    const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    const htmlStr = document.body?.innerHTML || '';
    let h = 2166136261;
    const key = `${location.href}::${htmlStr}`;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }

    return {
      items,
      domSignature: (h >>> 0).toString(16).padStart(8, '0'),
      domSummary: `${document.title || 'Untitled'} | ${items.length} interactive nodes | ${bodyText.length} chars`,
      title: document.title || 'Untitled',
      scrollWidth: document.documentElement?.scrollWidth || window.innerWidth,
      htmlPreview: htmlStr.slice(0, 2400),
    };
  });

  const nodes: A11yNode[] = raw.items.map((item) => ({
    id: item.id,
    role: item.role,
    name: item.name,
    semanticLocator: buildSemanticLocator({
      role: item.role,
      name: item.name,
      label: item.label,
      placeholder: item.placeholder,
      id: item.id.startsWith('pw-') ? undefined : item.id,
    }),
    tagName: item.tagName,
    inputType: item.inputType,
    label: item.label,
    placeholder: item.placeholder,
    href: item.href,
    value: item.value,
    options: item.options,
    disabled: item.disabled,
    isAlreadyActive: item.isAlreadyActive,
    destructiveBlocked:
      destructiveActionsBlocked &&
      (item.role === 'button' || item.role === 'link' || item.role === 'menuitem') &&
      isDestructiveActionLabel(item.name),
    boundingBox: item.boundingBox,
    isClipped: item.isClipped,
  }));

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
 * Executes a real headless Chromium crawl using Playwright + A11y discovery +
 * Multi-Vector Defect Detection + 2x Replay Verification Gate + .spec.ts Synthesis.
 */
export async function runPlaywrightAudit(
  project: Project,
  options: PlaywrightAuditOptions = {}
): Promise<TestRun> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const runId = `run-${startedAtMs}`;
  const viewport = options.viewport ?? { width: 1280, height: 800 };
  const logs: string[] = [];
  const log = (msg: string) => {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
    logs.push(line);
    options.onLog?.(line);
  };

  const parsedAuth = parseStorageState(project.storageStateJson || '', project.baseUrl);
  const graph = new PageGraph({
    maxPages: options.maxPages ?? 15,
    startedAtMs,
  });
  const steps: ActionStep[] = [];
  const candidateDefects: CandidateDefect[] = [];

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;

  try {
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    });
    context = await browser.newContext({
      viewport,
      storageState:
        parsedAuth.cookieCount > 0 || parsedAuth.localStorageKeyCount > 0
          ? parsedAuth.storageState
          : undefined,
    });
    const page = await context.newPage();

    const consoleEvents: ConsoleEvent[] = [];
    const networkEvents: NetworkEvent[] = [];
    attachPageListeners(page, consoleEvents, networkEvents);

    log(`Launching headless Chromium -> ${project.baseUrl}`);
    await page.goto(project.baseUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForTimeout(DEFAULT_NETWORK_IDLE_DEBOUNCE_MS);

    const initialState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
    const { node: rootNode } = graph.registerState({
      url: page.url(),
      title: initialState.title,
      depth: 0,
      a11yNodes: initialState.nodes,
    });

    const gotoSnap: SnapshotFrame = {
      stepIndex: 1,
      title: initialState.title,
      url: page.url(),
      viewport,
      domSignature: initialState.domSignature,
      domSummary: initialState.domSummary,
      htmlPreview: initialState.htmlPreview,
      consoleEvents: [...consoleEvents],
      networkEvents: [...networkEvents],
      capturedAt: new Date().toISOString(),
    };

    steps.push({
      stepIndex: 1,
      actionType: 'goto',
      targetLocator: 'page.goto',
      targetLabel: project.baseUrl,
      urlBefore: 'about:blank',
      urlAfter: page.url(),
      domSummaryBefore: 'Fresh Chromium context',
      domSummaryAfter: initialState.domSummary,
      snapshotAfter: gotoSnap,
      durationMs: Date.now() - startedAtMs,
      timestamp: new Date().toISOString(),
    });

    log(`Discovered ${initialState.nodes.length} semantic A11y nodes (hash=${rootNode.stateHash})`);

    // Initial load console/network/visual checks
    candidateDefects.push(
      ...detectConsoleDefects({
        consoleEvents,
        pageUrl: page.url(),
        failingLocator: 'page.goto',
        reproductionSteps: [...steps],
        snapshots: [gotoSnap],
      }),
      ...detectNetworkDefects({
        networkEvents,
        pageUrl: page.url(),
        failingLocator: 'page.goto',
        reproductionSteps: [...steps],
        snapshots: [gotoSnap],
      }),
      ...detectVisualOverlaps({
        nodes: initialState.nodes,
        pageUrl: page.url(),
        viewport,
        documentScrollWidth: initialState.scrollWidth,
        reproductionSteps: [...steps],
        snapshots: [gotoSnap],
      })
    );

    // Fill inputs
    const inputs = initialState.nodes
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
        steps.push({
          stepIndex: steps.length + 1,
          actionType: inputNode.role === 'combobox' ? 'select' : 'fill',
          targetLocator: inputNode.semanticLocator,
          targetLabel: inputNode.name,
          inputValue: val,
          urlBefore: page.url(),
          urlAfter: page.url(),
          domSummaryBefore: initialState.domSummary,
          domSummaryAfter: initialState.domSummary,
          durationMs: 40,
          timestamp: new Date().toISOString(),
        });
        log(`Filled ${inputNode.semanticLocator} with "${val}"`);
      } catch {
        // Element may be hidden or dynamically detached
      }
    }

    // Click safe actions
    const maxActions = options.maxActionsPerPage ?? 8;
    const clickables = initialState.nodes
      .filter((n) => (n.role === 'button' || n.role === 'tab' || n.role === 'link') && !n.disabled)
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

      const locator = await resolvePlaywrightLocator(page, actionNode);
      const beforeState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      const urlBefore = page.url();
      const consoleBefore = consoleEvents.length;
      const networkBefore = networkEvents.length;
      const clickStart = Date.now();

      try {
        await locator.click({ timeout: 3000 });
      } catch {
        continue;
      }

      await page.waitForTimeout(DEFAULT_DEAD_END_TIMEOUT_MS);
      const afterState = await extractPageA11yNodes(page, project.destructiveActionsBlocked);
      const urlAfter = page.url();

      const snapAfter: SnapshotFrame = {
        stepIndex: steps.length + 1,
        title: afterState.title,
        url: urlAfter,
        viewport,
        domSignature: afterState.domSignature,
        domSummary: afterState.domSummary,
        htmlPreview: afterState.htmlPreview,
        highlightedBox: actionNode.boundingBox,
        consoleEvents: consoleEvents.slice(consoleBefore),
        networkEvents: networkEvents.slice(networkBefore),
        capturedAt: new Date().toISOString(),
      };

      const step: ActionStep = {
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
      steps.push(step);
      log(`Clicked ${actionNode.semanticLocator} -> ${urlAfter}`);

      const newConsoles = consoleEvents.slice(consoleBefore);
      const newNetworks = networkEvents.slice(networkBefore);

      candidateDefects.push(
        ...detectConsoleDefects({
          consoleEvents: newConsoles,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
          snapshots: [snapAfter],
        }),
        ...detectNetworkDefects({
          networkEvents: newNetworks,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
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
        reproductionSteps: [...steps],
        snapshots: [snapAfter],
      });
      if (deadEnd) candidateDefects.push(deadEnd);

      const { node: nextNode } = graph.registerState({
        url: urlAfter,
        title: afterState.title,
        depth: 1,
        a11yNodes: afterState.nodes,
      });
      graph.recordTransition({
        fromHash: rootNode.stateHash,
        toHash: nextNode.stateHash,
        actionLocator: actionNode.semanticLocator,
        actionLabel: actionNode.name,
      });
    }

    await context.close();
    context = null;

    // Replay Verification Gate: 2 isolated browser.newContext() runs
    const verifiedDefects: DetectedDefect[] = [];
    const scripts: PlaywrightScript[] = [];
    let intermittentWarningsCount = 0;

    const uniqueCandidates = Array.from(
      new Map(candidateDefects.map((c) => [c.signature, c])).values()
    );

    for (let i = 0; i < uniqueCandidates.length; i++) {
      const candidate = uniqueCandidates[i];
      const gateResult = await verifyDefectWithReplayGate({
        candidate,
        testRunId: runId,
        defectId: `def-${runId}-${i + 1}`,
        requiredPasses: 2,
        replayExecutor: async (reproSteps, targetCandidate) => {
          const replayCtx = await browser!.newContext({
            viewport,
            storageState:
              parsedAuth.cookieCount > 0 || parsedAuth.localStorageKeyCount > 0
                ? parsedAuth.storageState
                : undefined,
          });
          const replayPage = await replayCtx.newPage();
          const rConsole: ConsoleEvent[] = [];
          const rNetwork: NetworkEvent[] = [];
          attachPageListeners(replayPage, rConsole, rNetwork);

          try {
            await replayPage.goto(project.baseUrl, {
              waitUntil: 'domcontentloaded',
              timeout: 15_000,
            });
            await replayPage.waitForTimeout(300);

            for (const st of reproSteps) {
              if (st.actionType === 'goto') continue;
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
                viewport,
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
