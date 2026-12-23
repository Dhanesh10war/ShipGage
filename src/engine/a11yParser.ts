import type { A11yNode, A11yRole, BoundingBox, CoverageGap } from '../types';

export const DESTRUCTIVE_ACTION_KEYWORDS = [
  'delete',
  'purge',
  'cancel',
  'terminate',
  'drop',
  'destroy',
  'wipe',
  'revoke all',
] as const;

export const INTERACTIVE_SELECTOR = [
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
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
].join(', ');

export interface RawDomA11yItem {
  id: string;
  role: A11yRole;
  name: string;
  hasAccessibleName: boolean;
  tagName: string;
  inputType?: string;
  label?: string;
  placeholder?: string;
  testId?: string;
  href?: string;
  value?: string;
  options?: string[];
  disabled: boolean;
  isAlreadyActive: boolean;
  inGlobalNav: boolean;
  inShadowDom?: boolean;
  frameChain?: string[];
  boundingBox: BoundingBox;
  isClipped: boolean;
}

export interface CdpSessionLike {
  send: {
    (method: 'DOM.getDocument', params?: { depth?: number; pierce?: boolean }): Promise<unknown>;
    (method: 'Accessibility.getFullAXTree', params?: Record<string, unknown>): Promise<unknown>;
  };
}

export interface CdpShadowAndAxResult {
  closedShadowGaps: CoverageGap[];
  axNodeCount: number;
  openShadowRootsCount: number;
}

/**
 * Inspects a frame via Chrome DevTools Protocol (`DOM.getDocument({ depth: -1, pierce: true })` +
 * `Accessibility.getFullAXTree()`), counting open shadow roots and logging closed shadow roots
 * as `coverage_gap` entries rather than defects.
 */
export async function detectCdpShadowAndAxInfo(
  cdp: CdpSessionLike,
  frameUrl?: string
): Promise<CdpShadowAndAxResult> {
  const closedShadowGaps: CoverageGap[] = [];
  let openShadowRootsCount = 0;
  let axNodeCount = 0;

  try {
    const domDoc = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as {
      root?: Record<string, unknown>;
    } | null;
    const queue: Array<Record<string, unknown>> = [];
    if (domDoc && typeof domDoc.root === 'object' && domDoc.root !== null) {
      queue.push(domDoc.root);
    }

    while (queue.length > 0) {
      const node = queue.shift()!;
      const shadowRoots = Array.isArray(node.shadowRoots)
        ? (node.shadowRoots as Array<Record<string, unknown>>)
        : [];
      for (const sr of shadowRoots) {
        const srType = String(sr.shadowRootType || '');
        if (srType === 'closed') {
          const hostName = String(
            node.localName || node.nodeName || 'custom-element'
          ).toLowerCase();
          closedShadowGaps.push({
            type: 'closed_shadow_root',
            frameUrl,
            selector: hostName,
            reason: `Closed shadow root on <${hostName}> cannot be pierced cleanly by DOM inspection.`,
            ts: new Date().toISOString(),
          });
        } else if (srType === 'open') {
          openShadowRootsCount += 1;
        }
        queue.push(sr);
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children as Array<Record<string, unknown>>) {
          queue.push(child);
        }
      }
      if (node.contentDocument && typeof node.contentDocument === 'object') {
        queue.push(node.contentDocument as Record<string, unknown>);
      }
    }
  } catch {
    // Ignore CDP DOM failures when frame navigates mid-inspection
  }

  try {
    const axTree = (await cdp.send('Accessibility.getFullAXTree')) as {
      nodes?: unknown[];
    } | null;
    if (Array.isArray(axTree?.nodes)) {
      axNodeCount = axTree.nodes.length;
    }
  } catch {
    // Ignore unavailable AXTree on detached targets
  }

  return { closedShadowGaps, axNodeCount, openShadowRootsCount };
}

/**
 * Wraps a base `page.*` locator expression in a `page.frameLocator(...)` chain when the target
 * resides inside one or more nested iframes.
 */
export function applyFrameChainToLocator(locator: string, frameChain?: string[]): string {
  if (!frameChain || frameChain.length === 0) return locator;
  const escapedChain = frameChain
    .map((sel) => `.frameLocator('${sel.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}')`)
    .join('');
  if (locator.startsWith('page.')) {
    return `page${escapedChain}.${locator.slice(5)}`;
  }
  return locator;
}

export interface RawDomSnapshot {
  items: RawDomA11yItem[];
  domSignature: string;
  domSummary: string;
  title: string;
  scrollWidth: number;
  htmlPreview: string;
  hasActiveSpinner: boolean;
}

function escapeSingleQuotes(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Checks whether an element's accessible name contains destructive action keywords
 * (Safe-Action Boundary Gate).
 */
export function isDestructiveActionLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  if (!normalized) return false;
  return DESTRUCTIVE_ACTION_KEYWORDS.some((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(normalized);
  });
}

/**
 * Enforces strict domain whitelist bounds so the crawler never leaves the
 * configured staging domain or explicitly allowed subdomains/hosts.
 */
export function isUrlWithinDomainBounds(
  candidateUrl: string,
  baseUrl: string,
  allowedDomains: string[] = []
): boolean {
  if (!candidateUrl || candidateUrl.startsWith('#') || candidateUrl.startsWith('javascript:')) {
    return true;
  }

  let baseHost: string;
  try {
    baseHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }

  let parsedCandidate: URL;
  try {
    parsedCandidate = new URL(candidateUrl, baseUrl);
  } catch {
    return false;
  }

  if (
    parsedCandidate.protocol !== 'http:' &&
    parsedCandidate.protocol !== 'https:' &&
    parsedCandidate.protocol !== 'about:'
  ) {
    return false;
  }

  const host = parsedCandidate.hostname.toLowerCase();
  if (!host) return true;

  if (host === baseHost || host.endsWith(`.${baseHost}`)) {
    return true;
  }

  return allowedDomains.some((domain) => {
    const clean = domain.trim().toLowerCase();
    if (!clean) return false;
    return host === clean || host.endsWith(`.${clean}`);
  });
}

/**
 * Builds a resilient semantic Playwright locator prioritizing role, label, and placeholder.
 */
export function buildSemanticLocator(params: {
  role: A11yRole;
  name: string;
  label?: string;
  placeholder?: string;
  id?: string;
  testId?: string;
}): string {
  const { role, name, label, placeholder, id, testId } = params;
  if ((role === 'textbox' || role === 'searchbox' || role === 'combobox') && label) {
    return `page.getByLabel('${escapeSingleQuotes(label)}')`;
  }
  if ((role === 'textbox' || role === 'searchbox') && placeholder) {
    return `page.getByPlaceholder('${escapeSingleQuotes(placeholder)}')`;
  }
  if (name) {
    return `page.getByRole('${role}', { name: '${escapeSingleQuotes(name)}' })`;
  }
  if (testId) {
    return `page.getByTestId('${escapeSingleQuotes(testId)}')`;
  }
  if (id) {
    return `page.locator('#${escapeSingleQuotes(id)}')`;
  }
  return `page.getByRole('${role}')`;
}

/**
 * Generates ordered multi-candidate fallback locators for selector self-healing
 * when the primary semantic locator shifts or breaks across builds.
 */
export function buildFallbackLocators(params: {
  primaryLocator: string;
  role: A11yRole;
  name: string;
  label?: string;
  placeholder?: string;
  id?: string;
  testId?: string;
  tagName: string;
}): string[] {
  const candidates: string[] = [];
  if (params.testId) {
    candidates.push(`page.getByTestId('${escapeSingleQuotes(params.testId)}')`);
  }
  if (params.label) {
    candidates.push(`page.getByLabel('${escapeSingleQuotes(params.label)}')`);
  }
  if (params.placeholder) {
    candidates.push(`page.getByPlaceholder('${escapeSingleQuotes(params.placeholder)}')`);
  }
  if (params.name) {
    candidates.push(
      `page.getByRole('${params.role}', { name: '${escapeSingleQuotes(params.name)}' })`
    );
    if (params.role === 'button' || params.role === 'link' || params.role === 'tab') {
      candidates.push(`page.getByText('${escapeSingleQuotes(params.name)}')`);
    }
  }
  if (params.id && !params.id.startsWith('a11y-') && !params.id.startsWith('pw-')) {
    candidates.push(`page.locator('#${escapeSingleQuotes(params.id)}')`);
  }
  return Array.from(new Set(candidates)).filter((c) => c !== params.primaryLocator);
}

/**
 * Self-contained browser/DOM extraction routine shared by both `parseA11yTree`
 * (JSDOM / iframe sandbox) and `playwrightRunner` (`page.evaluate`).
 * Must not reference module-scoped helper functions so Playwright can serialize it cleanly.
 */
export function collectDomA11ySnapshot(params: {
  selector: string;
  requireVisibleBounds?: boolean;
  rootDocument?: Document;
}): RawDomSnapshot {
  const doc = params.rootDocument ?? document;
  const requireVisible = params.requireVisibleBounds ?? false;
  const win = doc.defaultView ?? (typeof window !== 'undefined' ? window : null);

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

  const inferRole = (el: Element): A11yRole | null => {
    const explicit = el.getAttribute('role')?.trim().toLowerCase();
    if (explicit && validRoles.has(explicit)) return explicit as A11yRole;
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

  const resolveLabel = (el: Element, scopeRoot: Document | ShadowRoot): string | undefined => {
    const id = el.getAttribute('id');
    if (id) {
      const escapedId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id;
      const lbl =
        scopeRoot.querySelector(`label[for="${escapedId}"]`) ??
        doc.querySelector(`label[for="${escapedId}"]`);
      if (lbl?.textContent?.trim()) return lbl.textContent.trim();
    }
    const wrap = el.closest('label');
    return wrap?.textContent?.trim() || undefined;
  };

  // Traverse Document + all open ShadowRoot trees iteratively so custom web components are inspected cleanly
  const rootEntries: Array<{ root: Document | ShadowRoot; inShadow: boolean }> = [
    { root: doc, inShadow: false },
  ];
  const discoveredRoots: Array<{ root: Document | ShadowRoot; inShadow: boolean }> = [];
  while (rootEntries.length > 0) {
    const current = rootEntries.shift()!;
    discoveredRoots.push(current);
    const descendants = Array.from(current.root.querySelectorAll('*'));
    for (const host of descendants) {
      if ((host as HTMLElement).shadowRoot) {
        rootEntries.push({ root: (host as HTMLElement).shadowRoot!, inShadow: true });
      }
    }
  }

  const collectedTargets: Array<{ el: Element; root: Document | ShadowRoot; inShadow: boolean }> =
    [];
  let hasActiveSpinner = false;

  for (const entry of discoveredRoots) {
    if (
      !hasActiveSpinner &&
      entry.root.querySelector(
        '[aria-busy="true"], [role="progressbar"], [data-loading="true"], .animate-spin'
      )
    ) {
      hasActiveSpinner = true;
    }
    const matched = Array.from(entry.root.querySelectorAll(params.selector));
    for (const el of matched) {
      collectedTargets.push({ el, root: entry.root, inShadow: entry.inShadow });
    }
  }

  const items: RawDomA11yItem[] = [];

  collectedTargets.forEach(({ el, root, inShadow }, idx) => {
    const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
    if (requireVisible && (!rect || rect.width <= 0 || rect.height <= 0)) return;

    const role = inferRole(el);
    if (!role) return;

    const ariaLabel = el.getAttribute('aria-label')?.trim();
    const labelText = resolveLabel(el, root);
    const placeholder = el.getAttribute('placeholder')?.trim() || undefined;
    const titleAttr = el.getAttribute('title')?.trim();
    const tag = el.tagName.toLowerCase();
    const inputType =
      tag === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
    const inputVal =
      tag === 'input' && ['submit', 'button', 'reset'].includes(inputType || '')
        ? el.getAttribute('value')?.trim()
        : undefined;
    const text = el.textContent?.replace(/\s+/g, ' ').trim();
    const name = ariaLabel || labelText || inputVal || text || placeholder || titleAttr || '';

    const htmlEl = el as HTMLElement;
    const style = win?.getComputedStyle ? win.getComputedStyle(el) : null;
    const isVisuallyHidden =
      (Boolean(el.classList?.contains('sr-only')) &&
        (!rect || (rect.width <= 2 && rect.height <= 2))) ||
      Boolean(
        style &&
        rect &&
        rect.width <= 2 &&
        rect.height <= 2 &&
        style.overflow === 'hidden' &&
        (style.clip === 'rect(0px, 0px, 0px, 0px)' ||
          style.clipPath === 'inset(50%)' ||
          style.position === 'absolute')
      );
    const overflowClipped =
      !style || style.overflowX === 'hidden' || style.textOverflow === 'ellipsis';
    const isClipped =
      !isVisuallyHidden &&
      overflowClipped &&
      typeof htmlEl.scrollWidth === 'number' &&
      typeof htmlEl.clientWidth === 'number' &&
      htmlEl.clientWidth > 0 &&
      htmlEl.scrollWidth > htmlEl.clientWidth + 2;

    const options =
      tag === 'select'
        ? Array.from(el.querySelectorAll('option')).map(
            (o) => o.getAttribute('value') || o.textContent?.trim() || ''
          )
        : undefined;

    items.push({
      id: el.getAttribute('id') || `a11y-${role}-${idx}`,
      role,
      name: name || el.getAttribute('id') || `${role}-${idx}`,
      hasAccessibleName: Boolean(name),
      tagName: tag,
      inputType,
      label: ariaLabel || labelText,
      placeholder,
      testId: el.getAttribute('data-testid')?.trim() || undefined,
      href: el.getAttribute('href') || undefined,
      value: (el as HTMLInputElement).value ?? el.getAttribute('value') ?? undefined,
      options,
      disabled: el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true',
      isAlreadyActive:
        el.getAttribute('aria-selected') === 'true' ||
        el.getAttribute('aria-pressed') === 'true' ||
        el.getAttribute('aria-checked') === 'true' ||
        el.getAttribute('aria-current') === 'page' ||
        el.getAttribute('aria-current') === 'true' ||
        el.getAttribute('data-state') === 'active' ||
        el.getAttribute('data-active') === 'true' ||
        el.getAttribute('data-selected') === 'true',
      inGlobalNav: Boolean(el.closest('header, nav, [role="navigation"]')),
      inShadowDom: inShadow,
      boundingBox: rect
        ? {
            x: Math.round(rect.left * 100) / 100,
            y: Math.round(rect.top * 100) / 100,
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          }
        : { x: 0, y: 0, width: 0, height: 0 },
      isClipped,
    });
  });

  const bodyText = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
  const htmlStr = doc.body?.innerHTML || '';
  const locHref = doc.location?.href || '';
  let h = 2166136261;
  const key = `${locHref}::${htmlStr}`;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return {
    items,
    domSignature: (h >>> 0).toString(16).padStart(8, '0'),
    domSummary: `${doc.title || 'Untitled'} | ${items.length} interactive nodes | ${bodyText.length} chars`,
    title: doc.title || 'Untitled',
    scrollWidth: doc.documentElement?.scrollWidth || win?.innerWidth || 0,
    htmlPreview: htmlStr.slice(0, 2400),
    hasActiveSpinner,
  };
}

/**
 * Checks whether a DOM Document (including any open ShadowRoot subtrees) currently shows an
 * unresolved loading spinner or aria-busy indicator.
 */
export function detectActiveSpinnerInDocument(doc: Document): boolean {
  const stack: Array<Document | ShadowRoot> = [doc];
  while (stack.length > 0) {
    const root = stack.shift()!;
    if (
      root.querySelector(
        '[aria-busy="true"], [role="progressbar"], [data-loading="true"], .animate-spin'
      )
    ) {
      return true;
    }
    const all = Array.from(root.querySelectorAll('*'));
    for (const el of all) {
      if ((el as HTMLElement).shadowRoot) {
        stack.push(hostShadow(el) as ShadowRoot);
      }
    }
  }
  return false;
}

function hostShadow(el: Element): ShadowRoot | null {
  return (el as HTMLElement).shadowRoot;
}

/**
 * Converts raw DOM A11y items into normalized semantic A11yNodes with locators and safety flags.
 */
export function normalizeRawA11yItems(
  items: RawDomA11yItem[],
  options: { destructiveActionsBlocked?: boolean } = {}
): A11yNode[] {
  const blockDestructive = options.destructiveActionsBlocked ?? true;

  return items.map((item) => {
    const isSyntheticId = item.id.startsWith('a11y-') || item.id.startsWith('pw-');
    const cleanId = isSyntheticId ? undefined : item.id;
    const rawLocator = buildSemanticLocator({
      role: item.role,
      name: item.name,
      label: item.label,
      placeholder: item.placeholder,
      id: cleanId,
      testId: item.testId,
    });
    const frameChain = item.frameChain;
    const semanticLocator = applyFrameChainToLocator(rawLocator, frameChain);
    const fallbackLocators = buildFallbackLocators({
      primaryLocator: rawLocator,
      role: item.role,
      name: item.name,
      label: item.label,
      placeholder: item.placeholder,
      id: cleanId,
      testId: item.testId,
      tagName: item.tagName,
    }).map((loc) => applyFrameChainToLocator(loc, frameChain));
    return {
      id: item.id,
      role: item.role,
      name: item.name,
      semanticLocator,
      fallbackLocators,
      hasAccessibleName: item.hasAccessibleName,
      tagName: item.tagName,
      inputType: item.inputType,
      label: item.label,
      placeholder: item.placeholder,
      testId: item.testId,
      href: item.href,
      value: item.value,
      options: item.options,
      disabled: item.disabled,
      isAlreadyActive: item.isAlreadyActive,
      inGlobalNav: item.inGlobalNav,
      inShadowDom: item.inShadowDom,
      frameChain,
      destructiveBlocked:
        blockDestructive &&
        (item.role === 'button' || item.role === 'link' || item.role === 'menuitem')
          ? isDestructiveActionLabel(item.name)
          : false,
      boundingBox: item.boundingBox,
      isClipped: item.isClipped,
    };
  });
}

/**
 * Parses a DOM Document into normalized semantic A11yNodes for autonomous exploration.
 */
export function parseA11yTree(
  doc: Document,
  options: { destructiveActionsBlocked?: boolean } = {}
): A11yNode[] {
  const snapshot = collectDomA11ySnapshot({
    selector: INTERACTIVE_SELECTOR,
    requireVisibleBounds: false,
    rootDocument: doc,
  });
  return normalizeRawA11yItems(snapshot.items, options);
}
