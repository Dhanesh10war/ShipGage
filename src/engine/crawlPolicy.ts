import type { A11yNode } from '../types';
import { isUrlWithinDomainBounds } from './a11yParser';

/**
 * Normalizes discovered URLs relative to the active page URL, stripping hashes
 * and trailing slashes on non-root paths.
 */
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

/**
 * Selects enabled form inputs for synthetic data population up to page budget.
 */
export function selectInputNodesForPage(nodes: A11yNode[], maxInputs = 6): A11yNode[] {
  return nodes
    .filter(
      (n) =>
        (n.role === 'textbox' || n.role === 'searchbox' || n.role === 'combobox') && !n.disabled
    )
    .slice(0, maxInputs);
}

/**
 * Evaluates whether a clickable element should be explored or skipped/blocked,
 * shared uniformly across browser sandbox and headless Playwright crawlers.
 */
export function evaluateClickableActionCandidate(params: {
  node: A11yNode;
  baseUrl: string;
  allowedDomains: string[];
  landedUrl?: string;
  queuedUrls?: Set<string>;
  clickedGlobalNavLocators?: Set<string>;
}): { execute: true } | { execute: false; logMessage?: string } {
  const { node, baseUrl, allowedDomains, landedUrl, queuedUrls, clickedGlobalNavLocators } = params;

  if (node.destructiveBlocked) {
    return {
      execute: false,
      logMessage: `Safe-Action Boundary Gate blocked destructive element: "${node.name}"`,
    };
  }

  if (node.href && !isUrlWithinDomainBounds(node.href, baseUrl, allowedDomains)) {
    return {
      execute: false,
      logMessage: `Domain Whitelist blocked external link: ${node.href}`,
    };
  }

  if (node.role === 'link' && node.href && !node.href.startsWith('#') && landedUrl && queuedUrls) {
    const resolvedLink = normalizeCrawlUrl(node.href, landedUrl);
    if (resolvedLink && resolvedLink !== landedUrl && queuedUrls.has(resolvedLink)) {
      return { execute: false };
    }
  }

  if (node.inGlobalNav && clickedGlobalNavLocators) {
    if (clickedGlobalNavLocators.has(node.semanticLocator)) {
      return {
        execute: false,
        logMessage: `Deduplicated shared global nav control: ${node.semanticLocator}`,
      };
    }
    clickedGlobalNavLocators.add(node.semanticLocator);
  }

  return { execute: true };
}

/**
 * Returns enabled clickable elements up to the action limit per page.
 */
export function selectClickableNodesForPage(nodes: A11yNode[], maxActions = 8): A11yNode[] {
  return nodes
    .filter((n) => (n.role === 'button' || n.role === 'tab' || n.role === 'link') && !n.disabled)
    .slice(0, maxActions);
}
