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

const HIGH_VALUE_ACTION_PATTERN =
  /\b(checkout|pay|submit|save|create|continue|next|confirm|generate|export|sync|upgrade|subscribe|start|buy|trial|sign\s*(?:in|up))\b/i;

/**
 * Scores interactive nodes so high-impact revenue, checkout, and state-mutating CTAs
 * are audited before secondary navigation/footer links.
 */
export function scoreClickablePriority(node: A11yNode): number {
  let score = 0;
  if (node.role === 'button') score += 50;
  else if (node.role === 'tab') score += 35;
  else if (node.role === 'link') score += 20;

  if (HIGH_VALUE_ACTION_PATTERN.test(node.name)) score += 100;
  if (!node.inGlobalNav) score += 25;
  if (node.isAlreadyActive) score -= 60;
  return score;
}

/**
 * Returns enabled clickable elements sorted by conversion/regression priority up to page budget.
 */
export function selectClickableNodesForPage(nodes: A11yNode[], maxActions = 8): A11yNode[] {
  return nodes
    .filter((n) => (n.role === 'button' || n.role === 'tab' || n.role === 'link') && !n.disabled)
    .sort((a, b) => scoreClickablePriority(b) - scoreClickablePriority(a))
    .slice(0, maxActions);
}
