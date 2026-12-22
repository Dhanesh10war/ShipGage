import { describe, expect, it } from 'vitest';
import { buildFallbackLocators, detectActiveSpinnerInDocument } from '../../src/engine/a11yParser';
import {
  evaluateClickableActionCandidate,
  normalizeCrawlUrl,
  selectClickableNodesForPage,
} from '../../src/engine/crawlPolicy';
import {
  detectA11yViolations,
  detectConsoleDefects,
  detectDeadEndDefect,
  detectNetworkDefects,
  detectVisualOverlaps,
} from '../../src/engine/defectDetector';
import { generateSyntheticValue } from '../../src/engine/formFiller';
import { verifyDefectWithReplayGate } from '../../src/engine/replayGate';
import type { A11yNode, ActionStep } from '../../src/types';

const sampleSteps: ActionStep[] = [
  {
    stepIndex: 1,
    actionType: 'goto',
    targetLocator: 'page.goto',
    targetLabel: 'https://staging.app.com',
    urlBefore: 'about:blank',
    urlAfter: 'https://staging.app.com',
    domSummaryBefore: 'empty',
    domSummaryAfter: 'loaded',
    durationMs: 25,
    timestamp: '2026-11-30T08:00:00.000Z',
  },
];

describe('Multi-Vector Defect Detector & Replay Gate (Days 4 & 5)', () => {
  it('Vector 1: captures unhandled console errors and stack traces', () => {
    const defects = detectConsoleDefects({
      consoleEvents: [
        {
          level: 'error',
          message:
            "Uncaught TypeError: Cannot read properties of undefined (reading 'serializeReport')",
          stack:
            'TypeError: Cannot read properties of undefined\n    at HTMLButtonElement.<anonymous>',
          timestamp: '2026-11-30T08:00:01.000Z',
        },
      ],
      pageUrl: 'https://crash-demo.qaforge.local',
      failingLocator: "page.getByRole('button', { name: 'Generate Export' })",
      reproductionSteps: sampleSteps,
      snapshots: [],
    });

    expect(defects).toHaveLength(1);
    expect(defects[0].type).toBe('Console');
    expect(defects[0].severity).toBe('HIGH');
    expect(defects[0].stackTrace).toContain('TypeError');
  });

  it('Vector 2: flags HTTP 500/400 background fetch failures', () => {
    const defects = detectNetworkDefects({
      networkEvents: [
        {
          url: '/api/pay',
          method: 'POST',
          status: 500,
          requestPayload: '{"plan":"growth"}',
          responseBody: '{"error":"PAYMENT_GATEWAY_TIMEOUT"}',
          durationMs: 42,
          timestamp: '2026-11-30T08:00:02.000Z',
        },
      ],
      pageUrl: 'https://checkout-demo.qaforge.local',
      failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
      reproductionSteps: sampleSteps,
      snapshots: [],
    });

    expect(defects).toHaveLength(1);
    expect(defects[0].type).toBe('Network500');
    expect(defects[0].severity).toBe('CRITICAL');
    expect(defects[0].httpStatus).toBe(500);
    expect(defects[0].endpointUrl).toBe('/api/pay');
  });

  it('Vector 3: flags Dead-End CTA when click produces zero DOM mutation or navigation', () => {
    const ctaNode: A11yNode = {
      id: 'submit-review-btn',
      role: 'button',
      name: 'Submit Review',
      semanticLocator: "page.getByRole('button', { name: 'Submit Review' })",
      tagName: 'button',
      disabled: false,
      destructiveBlocked: false,
      boundingBox: { x: 20, y: 120, width: 150, height: 40 },
    };

    const defect = detectDeadEndDefect({
      clickedNode: ctaNode,
      urlBefore: 'https://review-demo.qaforge.local',
      urlAfter: 'https://review-demo.qaforge.local',
      domSignatureBefore: 'abc123',
      domSignatureAfter: 'abc123',
      newConsoleErrorCount: 0,
      newNetworkEventCount: 0,
      pageTitleAfter: 'Storefront — Product Review',
      reproductionSteps: sampleSteps,
      snapshots: [],
    });

    expect(defect).not.toBeNull();
    expect(defect!.type).toBe('DeadEnd');
    expect(defect!.failingLocator).toBe("page.getByRole('button', { name: 'Submit Review' })");

    const activeTabDefect = detectDeadEndDefect({
      clickedNode: { ...ctaNode, name: 'Overview', isAlreadyActive: true },
      urlBefore: 'https://app.qaforge.local',
      urlAfter: 'https://app.qaforge.local',
      domSignatureBefore: 'abc123',
      domSignatureAfter: 'abc123',
      newConsoleErrorCount: 0,
      newNetworkEventCount: 0,
      pageTitleAfter: 'App',
      reproductionSteps: sampleSteps,
      snapshots: [],
    });
    expect(activeTabDefect).toBeNull();

    const selfLinkDefect = detectDeadEndDefect({
      clickedNode: {
        ...ctaNode,
        role: 'link',
        name: 'About',
        href: '/about',
        semanticLocator: "page.getByRole('link', { name: 'About' })",
      },
      urlBefore: 'https://app.qaforge.local/about',
      urlAfter: 'https://app.qaforge.local/about',
      domSignatureBefore: 'abc123',
      domSignatureAfter: 'abc123',
      newConsoleErrorCount: 0,
      newNetworkEventCount: 0,
      pageTitleAfter: 'About',
      reproductionSteps: sampleSteps,
      snapshots: [],
    });
    expect(selfLinkDefect).toBeNull();

    document.body.innerHTML = `<div role="progressbar" aria-busy="true">Loading...</div>`;
    expect(detectActiveSpinnerInDocument(document)).toBe(true);
    const spinnerDefect = detectDeadEndDefect({
      clickedNode: ctaNode,
      urlBefore: 'https://app.qaforge.local',
      urlAfter: 'https://app.qaforge.local',
      domSignatureBefore: 'abc123',
      domSignatureAfter: 'def456',
      newConsoleErrorCount: 0,
      newNetworkEventCount: 0,
      pageTitleAfter: 'App',
      hasInfiniteSpinner: true,
      reproductionSteps: sampleSteps,
      snapshots: [],
    });
    expect(spinnerDefect).not.toBeNull();
    expect(spinnerDefect!.signature).toContain('DeadEnd:Spinner:');
  });

  it('Vector 4: detects overlapping bounding boxes and horizontal viewport overflow', () => {
    const nodes: A11yNode[] = [
      {
        id: 'pro-cta',
        role: 'button',
        name: 'Start Pro Trial',
        semanticLocator: "page.getByRole('button', { name: 'Start Pro Trial' })",
        tagName: 'button',
        disabled: false,
        destructiveBlocked: false,
        boundingBox: { x: 24, y: 64, width: 180, height: 40 },
      },
      {
        id: 'enterprise-cta',
        role: 'button',
        name: 'Contact Enterprise Sales',
        semanticLocator: "page.getByRole('button', { name: 'Contact Enterprise Sales' })",
        tagName: 'button',
        disabled: false,
        destructiveBlocked: false,
        boundingBox: { x: 90, y: 72, width: 280, height: 40 },
      },
    ];

    const defects = detectVisualOverlaps({
      nodes,
      pageUrl: 'https://layout-demo.qaforge.local',
      viewport: { width: 390, height: 844 },
      documentScrollWidth: 420,
      reproductionSteps: sampleSteps,
      snapshots: [],
    });

    expect(defects).toHaveLength(1);
    expect(defects[0].type).toBe('VisualOverlap');
    expect(defects[0].visualEvidence?.reason).toBe('ELEMENT_OVERLAP');
  });

  it('Replay Verification Gate requires 2 consecutive reproductions for VERIFIED_DEFECT and blocks flaky anomalies', async () => {
    const candidate = detectNetworkDefects({
      networkEvents: [
        {
          url: '/api/pay',
          method: 'POST',
          status: 500,
          durationMs: 12,
          timestamp: '2026-11-30T08:00:00.000Z',
        },
      ],
      pageUrl: 'https://checkout-demo.qaforge.local',
      failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
      reproductionSteps: sampleSteps,
      snapshots: [],
    })[0];

    const verified = await verifyDefectWithReplayGate({
      candidate,
      testRunId: 'run-1',
      defectId: 'def-1',
      requiredPasses: 2,
      replayExecutor: async () => ({ reproduced: true }),
    });
    expect(verified.verificationStatus).toBe('VERIFIED_DEFECT');
    expect(verified.reproductionCount).toBe(2);

    let callNum = 0;
    const flaky = await verifyDefectWithReplayGate({
      candidate,
      testRunId: 'run-2',
      defectId: 'def-2',
      requiredPasses: 2,
      replayExecutor: async () => {
        callNum += 1;
        return { reproduced: callNum === 1 };
      },
    });
    expect(flaky.verificationStatus).toBe('INTERMITTENT_WARNING');
    expect(flaky.reproducedSuccessfully).toBe(false);
  });

  it('Vector 5: detects unlabeled interactive controls via detectA11yViolations', () => {
    const unlabeledInput: A11yNode = {
      id: 'search-input',
      role: 'textbox',
      name: 'textbox',
      hasAccessibleName: false,
      semanticLocator: "page.locator('input')",
      tagName: 'input',
      disabled: false,
      destructiveBlocked: false,
      boundingBox: { x: 10, y: 10, width: 180, height: 32 },
    };

    const defects = detectA11yViolations({
      nodes: [unlabeledInput],
      pageUrl: 'https://staging.app.com',
      reproductionSteps: sampleSteps,
      snapshots: [],
    });
    expect(defects).toHaveLength(1);
    expect(defects[0].type).toBe('A11yViolation');
    expect(defects[0].severity).toBe('MEDIUM');

    const labeledInput: A11yNode = { ...unlabeledInput, hasAccessibleName: true, name: 'Email' };
    expect(
      detectA11yViolations({
        nodes: [labeledInput],
        pageUrl: 'https://staging.app.com',
        reproductionSteps: sampleSteps,
        snapshots: [],
      })
    ).toEqual([]);
  });

  it('generates prioritized fallback locators and enforces shared crawlPolicy guards', () => {
    const fallbacks = buildFallbackLocators({
      primaryLocator: "page.getByRole('button', { name: 'Pay Now' })",
      role: 'button',
      name: 'Pay Now',
      testId: 'checkout-submit',
      id: 'pay-btn',
      tagName: 'button',
    });
    expect(fallbacks).toContain("page.getByTestId('checkout-submit')");
    expect(fallbacks).toContain("page.locator('#pay-btn')");
    expect(fallbacks).not.toContain("page.getByRole('button', { name: 'Pay Now' })");

    expect(normalizeCrawlUrl('/pricing/#plans', 'https://app.test/home')).toBe(
      'https://app.test/pricing'
    );

    const clickedNav = new Set<string>();
    const navNode: A11yNode = {
      id: 'nav-pricing',
      role: 'link',
      name: 'Pricing',
      semanticLocator: "page.getByRole('link', { name: 'Pricing' })",
      href: '/pricing',
      tagName: 'a',
      disabled: false,
      inGlobalNav: true,
      destructiveBlocked: false,
      boundingBox: { x: 10, y: 10, width: 80, height: 24 },
    };
    expect(
      evaluateClickableActionCandidate({
        node: navNode,
        baseUrl: 'https://app.test',
        allowedDomains: ['app.test'],
        clickedGlobalNavLocators: clickedNav,
      })
    ).toEqual({ execute: true });
    expect(
      evaluateClickableActionCandidate({
        node: navNode,
        baseUrl: 'https://app.test',
        allowedDomains: ['app.test'],
        clickedGlobalNavLocators: clickedNav,
      }).execute
    ).toBe(false);
  });

  it('materializes root-cause forensics, prioritizes revenue CTAs, and fills SaaS checkout tokens', async () => {
    const candidate = detectConsoleDefects({
      consoleEvents: [
        {
          level: 'error',
          message:
            "Uncaught TypeError: Cannot read properties of undefined (reading 'serializeReport')",
          timestamp: '2026-12-07T08:00:00.000Z',
        },
      ],
      pageUrl: 'https://app.test/export',
      failingLocator: "page.getByRole('button', { name: 'Generate Export' })",
      reproductionSteps: sampleSteps,
      snapshots: [],
    })[0];

    expect(candidate).toBeDefined();

    const verified = await verifyDefectWithReplayGate({
      candidate,
      testRunId: 'run-forensics-1',
      defectId: 'def-forensics-1',
      requiredPasses: 2,
      replayExecutor: async () => ({ reproduced: true }),
    });

    expect(verified.defect?.rootCause?.category).toBe('Runtime Null / Undefined Dereference');
    expect(verified.defect?.rootCause?.confidenceScore).toBeGreaterThan(80);
    expect(verified.defect?.rootCause?.suggestedFix).toMatch(/optional chaining|\?\./i);

    const secondaryNav: A11yNode = {
      id: 'nav-about',
      role: 'link',
      name: 'About Us',
      semanticLocator: "page.getByRole('link', { name: 'About Us' })",
      tagName: 'a',
      disabled: false,
      inGlobalNav: true,
      destructiveBlocked: false,
      boundingBox: { x: 0, y: 0, width: 80, height: 20 },
    };
    const revenueBtn: A11yNode = {
      id: 'cta-pay',
      role: 'button',
      name: 'Complete Checkout',
      semanticLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
      tagName: 'button',
      disabled: false,
      inGlobalNav: false,
      destructiveBlocked: false,
      boundingBox: { x: 0, y: 100, width: 150, height: 40 },
    };

    const prioritized = selectClickableNodesForPage([secondaryNav, revenueBtn], 1);
    expect(prioritized[0].id).toBe('cta-pay');

    expect(
      generateSyntheticValue({
        ...revenueBtn,
        role: 'textbox',
        name: 'Postal Code',
        tagName: 'input',
      })
    ).toBe('94107');
    expect(
      generateSyntheticValue({
        ...revenueBtn,
        role: 'textbox',
        name: 'CVC Security Code',
        tagName: 'input',
      })
    ).toBe('424');
  });
});
