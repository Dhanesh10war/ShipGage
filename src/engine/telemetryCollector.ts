import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Frame, type FrameLocator, type Page } from 'playwright';
import type { A11yNode, ConsoleEvent, CoverageGap, NetworkEvent } from '../types';
import { collectDomA11ySnapshot, INTERACTIVE_SELECTOR, normalizeRawA11yItems } from './a11yParser';
import type { CandidateDefect } from './defectDetector';
import { inspectProtocolResponse, MAX_PROTOCOL_BODY_BYTES } from './protocolInspector';
import { validateCrawlTargetUrl } from './urlSecurity';

export interface ExtractedPageState {
  nodes: A11yNode[];
  domSignature: string;
  domSummary: string;
  title: string;
  scrollWidth: number;
  htmlPreview: string;
  hasActiveSpinner: boolean;
  coverageGaps?: CoverageGap[];
}

export async function extractPageA11yNodes(
  page: Page,
  destructiveActionsBlocked: boolean
): Promise<ExtractedPageState> {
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
    hasActiveSpinner: raw.hasActiveSpinner,
  };
}

/**
 * Computes the Playwright `frameLocator` selector chain from `page.mainFrame()` down to `frame`.
 */
async function buildFrameSelectorChain(frame: Frame): Promise<string[]> {
  const chain: string[] = [];
  let cursor: Frame | null = frame;
  while (cursor && cursor.parentFrame()) {
    const parent: Frame = cursor.parentFrame()!;
    let selector = `iframe[src="${cursor.url().replace(/"/g, '\\"')}"]`;
    try {
      const frameElem = await cursor.frameElement();
      const attrSel = await frameElem.evaluate((node) => {
        const el = node as Element;
        const id = el.getAttribute('id');
        if (id) return `iframe#${id}`;
        const name = el.getAttribute('name');
        if (name) return `iframe[name="${name}"]`;
        const title = el.getAttribute('title');
        if (title) return `iframe[title="${title}"]`;
        const src = el.getAttribute('src');
        return src ? `iframe[src="${src}"]` : 'iframe';
      });
      if (attrSel) selector = attrSel;
    } catch {
      // Frame detached or cross-origin restricted; fall back to URL selector
    }
    chain.unshift(selector);
    cursor = parent;
  }
  return chain;
}

/**
 * Recursively traverses `page.frames()`, validating each iframe URL through `urlSecurity.ts`
 * before inspection. Blocked/private frames emit a `CoverageGap` instead of being inspected.
 */
export async function extractAllFramesA11yNodes(
  page: Page,
  destructiveActionsBlocked: boolean,
  options: { allowPrivateTargets?: boolean; maxFrames?: number } = {}
): Promise<ExtractedPageState> {
  const mainState = await extractPageA11yNodes(page, destructiveActionsBlocked);
  const coverageGaps: CoverageGap[] = [];
  const allNodes: A11yNode[] = [...mainState.nodes];
  let hasActiveSpinner = mainState.hasActiveSpinner;

  // Check declared <iframe src="..."> tags up front so blocked SSRF targets report their real URL
  const declaredIframeSrcs = await page
    .evaluate(() =>
      Array.from(document.querySelectorAll('iframe[src]'))
        .map((el) => el.getAttribute('src') || '')
        .filter(Boolean)
    )
    .catch(() => [] as string[]);
  for (const srcUrl of declaredIframeSrcs) {
    const check = validateCrawlTargetUrl(srcUrl, {
      allowLocalhost: Boolean(options.allowPrivateTargets),
    });
    if (!check.valid) {
      coverageGaps.push({
        type: 'ssrf_blocked_iframe',
        frameUrl: srcUrl,
        reason: check.reason,
        ts: new Date().toISOString(),
      });
    }
  }

  const childFrames = page
    .frames()
    .filter((f) => f !== page.mainFrame() && f.url() && f.url() !== 'about:blank')
    .slice(0, options.maxFrames ?? 12);

  for (const frame of childFrames) {
    const frameUrl = frame.url();
    if (frameUrl.startsWith('chrome-error://')) continue;
    const safety = validateCrawlTargetUrl(frameUrl, {
      allowLocalhost: Boolean(options.allowPrivateTargets),
    });
    if (!safety.valid) {
      coverageGaps.push({
        type: 'ssrf_blocked_iframe',
        frameUrl,
        reason: safety.reason,
        ts: new Date().toISOString(),
      });
      continue;
    }

    try {
      const chain = await buildFrameSelectorChain(frame);
      const rawChild = await frame.evaluate(collectDomA11ySnapshot, {
        selector: INTERACTIVE_SELECTOR,
        requireVisibleBounds: false,
      });
      if (rawChild.hasActiveSpinner) {
        hasActiveSpinner = true;
      }
      const childItems = rawChild.items.map((item) => ({
        ...item,
        frameChain: chain,
      }));
      const normalizedChild = normalizeRawA11yItems(childItems, { destructiveActionsBlocked });
      allNodes.push(...normalizedChild);
    } catch (err) {
      coverageGaps.push({
        type: 'blocked_iframe',
        frameUrl,
        reason: err instanceof Error ? err.message : 'Unable to evaluate child iframe DOM.',
        ts: new Date().toISOString(),
      });
    }
  }

  return {
    ...mainState,
    nodes: allNodes,
    hasActiveSpinner,
    coverageGaps,
  };
}

/**
 * Awaits web-font completion (`document.fonts.ready`) and disables animations/carets prior to
 * baseline PNG capture so late web fonts never cause spurious visual regression diffs.
 */
export async function waitForFontsAndFreezeAnimations(page: Page): Promise<void> {
  await page
    .addStyleTag({
      content:
        '*, *::before, *::after { animation-duration: 0s !important; animation-delay: 0s !important; transition-duration: 0s !important; caret-color: transparent !important; }',
    })
    .catch(() => {});
  await page
    .evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ]);
      }
    })
    .catch(() => {});
}

/**
 * Captures a real PNG screenshot from the active Playwright page as a data URL.
 */
export async function capturePngDataUrl(page: Page): Promise<string | undefined> {
  try {
    const buffer = await page.screenshot({ type: 'png', fullPage: false, timeout: 4000 });
    return `data:image/png;base64,${buffer.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/**
 * Observes live DOM mutations inside the browser page and waits until DOM changes
 * have settled for `debounceMs` (or until `maxWaitMs` expires).
 */
export async function waitForDomMutationStability(
  page: Page,
  debounceMs = 500,
  maxWaitMs = 1000
): Promise<void> {
  try {
    await page.evaluate(
      ({ debounce, maxWait }) =>
        new Promise<void>((resolve) => {
          const root = document.body || document.documentElement;
          if (!root || typeof MutationObserver === 'undefined') {
            setTimeout(resolve, maxWait);
            return;
          }
          let settleTimer = window.setTimeout(finish, debounce);
          const hardTimer = window.setTimeout(finish, maxWait);
          const observer = new MutationObserver(() => {
            window.clearTimeout(settleTimer);
            settleTimer = window.setTimeout(finish, debounce);
          });
          observer.observe(root, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
          });
          function finish() {
            window.clearTimeout(settleTimer);
            window.clearTimeout(hardTimer);
            observer.disconnect();
            resolve();
          }
        }),
      { debounce: debounceMs, maxWait: maxWaitMs }
    );
  } catch {
    await page.waitForTimeout(maxWaitMs);
  }
}

export function attachPageListeners(
  page: Page,
  consoleEvents: ConsoleEvent[],
  networkEvents: NetworkEvent[],
  protocolHooks?: {
    enabled?: boolean;
    onCandidates?: (candidates: CandidateDefect[]) => void;
    onGap?: (gap: CoverageGap) => void;
  }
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
    const req = res.request();

    if (status < 400) {
      if (!protocolHooks?.enabled) return;
      const contentType = res.headers()['content-type'] || '';
      const isCandidateMime =
        contentType.includes('json') ||
        res.url().includes('/graphql') ||
        res.url().includes('/trpc/');
      if (!isCandidateMime) return;

      const contentLength = Number(res.headers()['content-length'] || 0);
      if (contentLength > MAX_PROTOCOL_BODY_BYTES) {
        const resSizeCheck = inspectProtocolResponse({
          url: res.url(),
          method: req.method(),
          status,
          contentType,
          responseBodyBytes: contentLength,
          pageUrl: page.url(),
        });
        if (resSizeCheck.skippedGap) {
          protocolHooks.onGap?.(resSizeCheck.skippedGap);
        }
        return;
      }

      try {
        const bodyBuf = await res.body();
        if (bodyBuf.byteLength > MAX_PROTOCOL_BODY_BYTES) {
          const skip = inspectProtocolResponse({
            url: res.url(),
            method: req.method(),
            status,
            contentType,
            responseBodyBytes: bodyBuf.byteLength,
            pageUrl: page.url(),
          });
          if (skip.skippedGap) protocolHooks.onGap?.(skip.skippedGap);
          return;
        }
        const inspected = inspectProtocolResponse({
          url: res.url(),
          method: req.method(),
          status,
          contentType,
          requestPayload: req.postData() ?? undefined,
          responseBodyText: bodyBuf.toString('utf8'),
          responseBodyBytes: bodyBuf.byteLength,
          pageUrl: page.url(),
        });
        if (inspected.candidates.length > 0) {
          protocolHooks.onCandidates?.(inspected.candidates);
        }
      } catch {
        // Ignore streaming/aborted responses
      }
      return;
    }

    let responseBody: string;
    try {
      responseBody = (await res.text()).slice(0, 600);
    } catch {
      responseBody = '';
    }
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

export async function resolvePlaywrightLocatorFromExpression(page: Page, expr: string) {
  let root: Page | FrameLocator = page;
  let innerExpr = expr;
  const frameMatches = Array.from(expr.matchAll(/\.frameLocator\('([^']+)'\)/g));
  if (frameMatches.length > 0) {
    for (const m of frameMatches) {
      root = root.frameLocator(m[1]);
    }
    const lastMatch = frameMatches[frameMatches.length - 1];
    const startIdx = (lastMatch.index ?? 0) + lastMatch[0].length;
    innerExpr = `page${expr.slice(startIdx)}`;
  }

  const testIdMatch = innerExpr.match(/page\.getByTestId\('([^']+)'\)/);
  if (testIdMatch) return root.getByTestId(testIdMatch[1]).first();

  const labelMatch = innerExpr.match(/page\.getByLabel\('([^']+)'\)/);
  if (labelMatch) return root.getByLabel(labelMatch[1]).first();

  const placeholderMatch = innerExpr.match(/page\.getByPlaceholder\('([^']+)'\)/);
  if (placeholderMatch) return root.getByPlaceholder(placeholderMatch[1]).first();

  const textMatch = innerExpr.match(/page\.getByText\('([^']+)'\)/);
  if (textMatch) return root.getByText(textMatch[1]).first();

  const idMatch = innerExpr.match(/page\.locator\('#([^']+)'\)/);
  if (idMatch) return root.locator(`#${idMatch[1]}`).first();

  const roleMatch = innerExpr.match(
    /page\.getByRole\('([^']+)'(?:,\s*\{\s*name:\s*'([^']+)'\s*\})?\)/
  );
  if (roleMatch) {
    const role = roleMatch[1] as Parameters<Page['getByRole']>[0];
    return roleMatch[2]
      ? root.getByRole(role, { name: roleMatch[2] }).first()
      : root.getByRole(role).first();
  }
  return null;
}

export async function resolvePlaywrightLocatorWithHealing(page: Page, node: A11yNode) {
  const candidates = [node.semanticLocator, ...(node.fallbackLocators ?? [])];
  for (let i = 0; i < candidates.length; i += 1) {
    const expr = candidates[i];
    const loc = await resolvePlaywrightLocatorFromExpression(page, expr);
    if (!loc) continue;
    try {
      const count = await loc.count();
      if (count > 0) {
        return {
          locator: loc,
          resolvedExpression: expr,
          healedFromLocator: i > 0 ? node.semanticLocator : undefined,
          healedToLocator: i > 0 ? expr : undefined,
        };
      }
    } catch {
      // Try next fallback candidate
    }
  }
  return {
    locator: await resolvePlaywrightLocator(page, node),
    resolvedExpression: node.semanticLocator,
    healedFromLocator: undefined,
    healedToLocator: undefined,
  };
}

export async function resolvePlaywrightLocator(page: Page, node: A11yNode) {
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

export function resolveChromiumExecutable(): string | undefined {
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
