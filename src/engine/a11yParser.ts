import type { A11yNode, A11yRole, BoundingBox } from '../types';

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

const INTERACTIVE_SELECTOR = [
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

function inferRole(el: Element): A11yRole | null {
  const explicitRole = el.getAttribute('role')?.trim().toLowerCase();
  const validRoles: Set<string> = new Set([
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
  if (explicitRole && validRoles.has(explicitRole)) {
    return explicitRole as A11yRole;
  }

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
}

function resolveLabelText(el: Element, doc: Document): string | undefined {
  const id = el.getAttribute('id');
  if (id) {
    const label = doc.querySelector(`label[for="${CSS.escape ? CSS.escape(id) : id}"]`);
    if (label?.textContent?.trim()) {
      return label.textContent.trim();
    }
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel?.textContent?.trim()) {
    return wrappingLabel.textContent.trim();
  }
  return undefined;
}

function resolveAccessibleName(
  el: Element,
  doc: Document
): { name: string; label?: string; placeholder?: string } {
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  const labelText = resolveLabelText(el, doc);
  const placeholder = el.getAttribute('placeholder')?.trim() || undefined;
  const title = el.getAttribute('title')?.trim();
  const inputVal =
    el.tagName.toLowerCase() === 'input' &&
    ['submit', 'button', 'reset'].includes((el.getAttribute('type') || '').toLowerCase())
      ? el.getAttribute('value')?.trim()
      : undefined;
  const text = el.textContent?.replace(/\s+/g, ' ').trim();

  const name = ariaLabel || labelText || inputVal || text || placeholder || title || '';
  return { name, label: ariaLabel || labelText, placeholder };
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
}): string {
  const { role, name, label, placeholder, id } = params;
  if ((role === 'textbox' || role === 'searchbox' || role === 'combobox') && label) {
    return `page.getByLabel('${escapeSingleQuotes(label)}')`;
  }
  if ((role === 'textbox' || role === 'searchbox') && placeholder) {
    return `page.getByPlaceholder('${escapeSingleQuotes(placeholder)}')`;
  }
  if (name) {
    return `page.getByRole('${role}', { name: '${escapeSingleQuotes(name)}' })`;
  }
  if (id) {
    return `page.locator('#${escapeSingleQuotes(id)}')`;
  }
  return `page.getByRole('${role}')`;
}

function readBoundingBox(el: Element): BoundingBox {
  const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
  if (!rect) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return {
    x: Math.round(rect.left * 100) / 100,
    y: Math.round(rect.top * 100) / 100,
    width: Math.round(rect.width * 100) / 100,
    height: Math.round(rect.height * 100) / 100,
  };
}

/**
 * Parses a DOM Document into normalized semantic A11yNodes for autonomous exploration.
 */
export function parseA11yTree(
  doc: Document,
  options: { destructiveActionsBlocked?: boolean } = {}
): A11yNode[] {
  const blockDestructive = options.destructiveActionsBlocked ?? true;
  const elements = Array.from(doc.querySelectorAll(INTERACTIVE_SELECTOR));
  const nodes: A11yNode[] = [];

  elements.forEach((el, index) => {
    const role = inferRole(el);
    if (!role) return;

    const { name, label, placeholder } = resolveAccessibleName(el, doc);
    const idAttr = el.getAttribute('id') || undefined;
    const tagName = el.tagName.toLowerCase();
    const inputType =
      tagName === 'input' ? (el.getAttribute('type') || 'text').toLowerCase() : undefined;
    const disabled = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
    const isAlreadyActive =
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-pressed') === 'true' ||
      el.getAttribute('aria-current') === 'page' ||
      el.getAttribute('aria-current') === 'true';

    const destructiveBlocked =
      blockDestructive && (role === 'button' || role === 'link' || role === 'menuitem')
        ? isDestructiveActionLabel(name)
        : false;

    const optionsList =
      tagName === 'select'
        ? Array.from(el.querySelectorAll('option')).map(
            (opt) => opt.getAttribute('value') || opt.textContent?.trim() || ''
          )
        : undefined;

    const htmlEl = el as HTMLElement;
    const isClipped =
      typeof htmlEl.scrollWidth === 'number' &&
      typeof htmlEl.clientWidth === 'number' &&
      htmlEl.clientWidth > 0 &&
      htmlEl.scrollWidth > htmlEl.clientWidth + 2;

    nodes.push({
      id: idAttr || `a11y-${role}-${index}`,
      role,
      name: name || idAttr || `${role}-${index}`,
      semanticLocator: buildSemanticLocator({ role, name, label, placeholder, id: idAttr }),
      tagName,
      inputType,
      label,
      placeholder,
      href: el.getAttribute('href') || undefined,
      value: (el as HTMLInputElement).value ?? el.getAttribute('value') ?? undefined,
      options: optionsList,
      disabled,
      isAlreadyActive,
      destructiveBlocked,
      boundingBox: readBoundingBox(el),
      isClipped,
    });
  });

  return nodes;
}
