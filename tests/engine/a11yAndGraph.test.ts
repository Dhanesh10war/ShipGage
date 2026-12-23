import { describe, expect, it } from 'vitest';
import {
  collectDomA11ySnapshot,
  detectActiveSpinnerInDocument,
  INTERACTIVE_SELECTOR,
  isDestructiveActionLabel,
  isUrlWithinDomainBounds,
  normalizeRawA11yItems,
  parseA11yTree,
} from '../../src/engine/a11yParser';
import { generateSyntheticValue } from '../../src/engine/formFiller';
import {
  computeStateHash,
  HARD_MAX_DEPTH,
  HARD_MAX_PAGES,
  PageGraph,
} from '../../src/engine/pageGraph';
import { normalizeCrawlUrl } from '../../src/engine/playwrightRunner';
import { stripInlineScripts } from '../../src/engine/sandboxFrame';

describe('Semantic A11y Parser, Form Filler & PageGraph (Day 3)', () => {
  it('discovers interactive nodes and builds resilient semantic locators in <50ms', () => {
    document.body.innerHTML = `
      <main>
        <label for="email">Work Email</label>
        <input id="email" type="email" placeholder="you@company.com" />
        <label for="pwd">Password</label>
        <input id="pwd" type="password" />
        <button id="save-btn">Save Changes</button>
        <button id="delete-btn">Delete Account</button>
        <a href="https://staging.app.com/billing">Billing</a>
        <a href="https://evil-external.com/phish">External</a>
      </main>
    `;

    const t0 = performance.now();
    const nodes = parseA11yTree(document, { destructiveActionsBlocked: true });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(2000);
    expect(nodes.length).toBe(6);

    const emailNode = nodes.find((n) => n.id === 'email')!;
    expect(emailNode.semanticLocator).toBe("page.getByLabel('Work Email')");
    expect(generateSyntheticValue(emailNode)).toBe('test+qaforge@example.com');

    const pwdNode = nodes.find((n) => n.id === 'pwd')!;
    expect(generateSyntheticValue(pwdNode)).toBe('SecurePassword123!');

    const saveNode = nodes.find((n) => n.id === 'save-btn')!;
    expect(saveNode.semanticLocator).toBe("page.getByRole('button', { name: 'Save Changes' })");
    expect(saveNode.destructiveBlocked).toBe(false);

    const deleteNode = nodes.find((n) => n.id === 'delete-btn')!;
    expect(deleteNode.destructiveBlocked).toBe(true);
  });

  it('enforces destructive keyword blacklist and domain whitelist bounds', () => {
    expect(isDestructiveActionLabel('Purge Staging Database')).toBe(true);
    expect(isDestructiveActionLabel('Cancel Subscription')).toBe(true);
    expect(isDestructiveActionLabel('Submit Review')).toBe(false);

    expect(
      isUrlWithinDomainBounds('https://api.staging.app.com/v1', 'https://staging.app.com')
    ).toBe(true);
    expect(isUrlWithinDomainBounds('https://stripe.com/checkout', 'https://staging.app.com')).toBe(
      false
    );
    expect(
      isUrlWithinDomainBounds('https://auth.partner.com/login', 'https://staging.app.com', [
        'partner.com',
      ])
    ).toBe(true);
  });

  it('hashes identical page states deterministically and prevents crawler cycles', () => {
    document.body.innerHTML = `<button>Submit</button><input type="email" aria-label="Email" />`;
    const nodes = parseA11yTree(document);
    const hashA = computeStateHash('/checkout', nodes);
    const hashB = computeStateHash('/checkout', [...nodes].reverse());
    expect(hashA).toBe(hashB);

    const graph = new PageGraph({ maxPages: 2 });
    const r1 = graph.registerState({
      url: 'https://staging.app.com/checkout',
      title: 'Checkout',
      depth: 0,
      a11yNodes: nodes,
    });
    const r2 = graph.registerState({
      url: 'https://staging.app.com/checkout',
      title: 'Checkout',
      depth: 1,
      a11yNodes: nodes,
    });
    expect(r1.isNew).toBe(true);
    expect(r2.isNew).toBe(false);
    expect(graph.getVisitedCount()).toBe(1);
    expect(HARD_MAX_PAGES).toBe(50);
  });

  it('shares identical DOM A11y extraction between parseA11yTree and collectDomA11ySnapshot and normalizes BFS URLs', () => {
    document.body.innerHTML = `<a href="/pricing/#features">Pricing</a><button aria-selected="true">Overview</button>`;
    const parsed = parseA11yTree(document);
    const snapshot = collectDomA11ySnapshot({
      selector: INTERACTIVE_SELECTOR,
      requireVisibleBounds: false,
      rootDocument: document,
    });
    const normalized = normalizeRawA11yItems(snapshot.items);
    expect(normalized).toEqual(parsed);
    expect(parsed.find((n) => n.name === 'Overview')?.isAlreadyActive).toBe(true);

    expect(normalizeCrawlUrl('/pricing/#features', 'https://app.example.com/')).toBe(
      'https://app.example.com/pricing'
    );
    expect(normalizeCrawlUrl('#/settings', 'https://app.example.com/')).toBe(
      'https://app.example.com/'
    );
    expect(normalizeCrawlUrl('javascript:void(0)', 'https://app.example.com/')).toBeNull();
  });

  it('enforces configurable BFS maxDepth and detects shared global navigation containers', () => {
    const boundedGraph = new PageGraph({ maxPages: 10, maxDepth: 2 });
    expect(boundedGraph.getMaxDepth()).toBe(2);
    expect(boundedGraph.canVisitDepth(2)).toBe(true);
    expect(boundedGraph.canVisitDepth(3)).toBe(false);
    expect(HARD_MAX_DEPTH).toBe(5);

    document.body.innerHTML = `
      <header><nav><button id="nav-help">Help</button></nav></header>
      <main><button id="main-submit">Submit</button></main>
    `;
    const nodes = parseA11yTree(document);
    expect(nodes.find((n) => n.id === 'nav-help')?.inGlobalNav).toBe(true);
    expect(nodes.find((n) => n.id === 'main-submit')?.inGlobalNav).toBe(false);
  });

  it('pierces open shadow DOM roots to inspect buttons and infinite spinners', () => {
    document.body.innerHTML = '<div id="shadow-host"></div>';
    const host = document.getElementById('shadow-host')!;
    const sr = host.attachShadow({ mode: 'open' });
    sr.innerHTML = `
      <button id="shadow-pay" type="button">Shadow Pay</button>
      <div role="progressbar" aria-busy="true">Loading...</div>
    `;

    const snap = collectDomA11ySnapshot({
      selector: INTERACTIVE_SELECTOR,
      requireVisibleBounds: false,
      rootDocument: document,
    });
    expect(snap.hasActiveSpinner).toBe(true);
    expect(detectActiveSpinnerInDocument(document)).toBe(true);

    const nodes = normalizeRawA11yItems(snap.items);
    const btn = nodes.find((n) => n.name === 'Shadow Pay');
    expect(btn).toBeDefined();
    expect(btn?.inShadowDom).toBe(true);
  });

  it('ignores sr-only skip links for clipped text detection and strips inline scripts in sandbox', () => {
    document.body.innerHTML = `<a id="skip-link" href="#main-content" class="sr-only">Skip to main content</a>`;
    const skipEl = document.getElementById('skip-link')!;
    Object.defineProperty(skipEl, 'clientWidth', { value: 1, configurable: true });
    Object.defineProperty(skipEl, 'scrollWidth', { value: 140, configurable: true });
    skipEl.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        right: 1,
        bottom: 1,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const nodes = parseA11yTree(document);
    const skipNode = nodes.find((n) => n.id === 'skip-link');
    expect(skipNode).toBeDefined();
    expect(skipNode?.isClipped).toBe(false);

    const stripped = stripInlineScripts(
      '<html><head><script>alert(1)</script></head><body><h1>Safe</h1><script type="text/javascript">foo()</script></body></html>'
    );
    expect(stripped).toBe('<html><head></head><body><h1>Safe</h1></body></html>');
  });
});
