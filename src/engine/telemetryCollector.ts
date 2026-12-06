import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright';
import type { A11yNode, ConsoleEvent, NetworkEvent } from '../types';
import { collectDomA11ySnapshot, INTERACTIVE_SELECTOR, normalizeRawA11yItems } from './a11yParser';

export interface ExtractedPageState {
  nodes: A11yNode[];
  domSignature: string;
  domSummary: string;
  title: string;
  scrollWidth: number;
  htmlPreview: string;
  hasActiveSpinner: boolean;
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

export async function resolvePlaywrightLocatorFromExpression(page: Page, expr: string) {
  const testIdMatch = expr.match(/page\.getByTestId\('([^']+)'\)/);
  if (testIdMatch) return page.getByTestId(testIdMatch[1]).first();

  const labelMatch = expr.match(/page\.getByLabel\('([^']+)'\)/);
  if (labelMatch) return page.getByLabel(labelMatch[1]).first();

  const placeholderMatch = expr.match(/page\.getByPlaceholder\('([^']+)'\)/);
  if (placeholderMatch) return page.getByPlaceholder(placeholderMatch[1]).first();

  const textMatch = expr.match(/page\.getByText\('([^']+)'\)/);
  if (textMatch) return page.getByText(textMatch[1]).first();

  const idMatch = expr.match(/page\.locator\('#([^']+)'\)/);
  if (idMatch) return page.locator(`#${idMatch[1]}`).first();

  const roleMatch = expr.match(/page\.getByRole\('([^']+)'(?:,\s*\{\s*name:\s*'([^']+)'\s*\})?\)/);
  if (roleMatch) {
    const role = roleMatch[1] as Parameters<Page['getByRole']>[0];
    return roleMatch[2]
      ? page.getByRole(role, { name: roleMatch[2] }).first()
      : page.getByRole(role).first();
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
