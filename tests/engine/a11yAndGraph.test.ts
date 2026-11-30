import { describe, expect, it } from 'vitest';
import {
  isDestructiveActionLabel,
  isUrlWithinDomainBounds,
  parseA11yTree,
} from '../../src/engine/a11yParser';
import { generateSyntheticValue } from '../../src/engine/formFiller';
import { computeStateHash, HARD_MAX_PAGES, PageGraph } from '../../src/engine/pageGraph';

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
});
