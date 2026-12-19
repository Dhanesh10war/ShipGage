import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QualityAnalyticsPanel } from '../../src/components/QualityAnalyticsPanel';
import { SharePage } from '../../src/pages/SharePage';
import type { QualityAnalyticsSummary, ShareSnapshotPayload } from '../../src/types';

describe('Wave 4 UI: QualityAnalyticsPanel & SharePage', () => {
  it('renders insufficient-data states honestly and discloses metric definitions', () => {
    const lowSampleSummary: QualityAnalyticsSummary = {
      windowDays: 30,
      escapeRate: {
        sufficient: false,
        sampleSize: 4,
        minRequired: 10,
        escapedCount: 1,
        valuePct: null,
        message: 'Not enough data yet (n = 4 of 10 signatures)',
      },
      mttr: {
        sufficient: false,
        sampleSize: 2,
        minRequired: 5,
        medianMs: null,
        message: 'Not enough data yet (n = 2 of 5 resolved signatures)',
      },
      flakiestRoutes: [],
      endpointLatencies: [
        {
          method: 'POST',
          endpointTemplate: '/api/checkout',
          sampleCount: 14,
          p50Ms: 80,
          p95Ms: 420,
          p99Ms: 900,
          approximate: true,
          bucketNote: 'Approximate to +/-1 log bucket',
        },
      ],
      dailySignatureCounts: [
        { day: '2026-12-07', count: 1 },
        { day: '2026-12-08', count: 3 },
      ],
    };

    render(<QualityAnalyticsPanel projectId="proj-1" summaryOverride={lowSampleSummary} />);

    expect(screen.getByText(/Not enough data yet \(n = 4 of 10 signatures\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Not enough data yet \(n = 2 of 5 resolved\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Approximate to ±1 log bucket/i)).toBeInTheDocument();
    expect(screen.getAllByText(/POST \/api\/checkout/i).length).toBeGreaterThanOrEqual(1);

    const tipBtn = screen.getByRole('button', { name: /Regression Escape Rate definition/i });
    fireEvent.click(tipBtn);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/first_seen_env = production/i);
  });

  it('renders read-only SharePage with noindex meta, scrubber, root cause, spec actions, and attribution CTA', () => {
    const snap: ShareSnapshotPayload = {
      defectId: 'def-99',
      defectIdHash: 'a1b2c3d4e5f60708',
      routeKey: '/checkout',
      type: 'Network500',
      severity: 'CRITICAL',
      errorMessage: 'HTTP 500 on POST /api/pay',
      pageUrl: 'https://staging.example.com/checkout',
      failingLocator: 'button#pay-now',
      rootCause: {
        category: 'Backend Server Failure (HTTP 500)',
        suspectedCause: 'Payment API returned 500 after click.',
        suggestedFix: 'Add idempotency key and surface error state.',
        confidenceScore: 98,
      },
      steps: [
        {
          stepIndex: 0,
          actionType: 'goto',
          targetLocator: 'https://staging.example.com/checkout',
          targetLabel: 'Open checkout',
          urlBefore: 'about:blank',
          urlAfter: 'https://staging.example.com/checkout',
          domSummaryBefore: '',
          domSummaryAfter: 'Loaded Checkout',
          durationMs: 42,
          timestamp: '2026-12-08T00:00:00.000Z',
        },
        {
          stepIndex: 1,
          actionType: 'click',
          targetLocator: 'button#pay-now',
          targetLabel: 'Pay Now',
          urlBefore: 'https://staging.example.com/checkout',
          urlAfter: 'https://staging.example.com/checkout',
          domSummaryBefore: 'Loaded Checkout',
          domSummaryAfter: 'HTTP 500 error',
          durationMs: 25,
          timestamp: '2026-12-08T00:00:01.000Z',
        },
      ],
      script: {
        fileName: 'checkout-pay.spec.ts',
        scriptTitle: 'Reproduce HTTP 500 on Pay Now',
        codeContent: 'test("pay", async ({ page }) => { await page.click("#pay-now"); });',
      },
      expiresAt: '2026-12-15T00:00:00.000Z',
      createdAt: '2026-12-08T00:00:00.000Z',
      viewCount: 3,
    };

    const toggle = vi.fn();
    render(
      <SharePage token="demo-token" theme="dark" onToggleTheme={toggle} snapshotOverride={snap} />
    );

    const robotsMeta = document.querySelector('meta[name="robots"]');
    const refMeta = document.querySelector('meta[name="referrer"]');
    expect(robotsMeta?.getAttribute('content')).toBe('noindex');
    expect(refMeta?.getAttribute('content')).toBe('no-referrer');

    expect(screen.getByText('HTTP 500 on POST /api/pay')).toBeInTheDocument();
    expect(screen.getByText('98% confidence')).toBeInTheDocument();
    expect(screen.getByText('checkout-pay.spec.ts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /2\. click/i }));
    expect(screen.getByText(/CLICK: Pay Now/i)).toBeInTheDocument();

    const cta = screen.getByRole('link', { name: /Run ShipGage on your app/i });
    expect(cta.getAttribute('href')).toBe('/signup?ref=share&d=a1b2c3d4e5f60708');
  });

  it('renders identical 404 state cleanly when SharePage receives null snapshot', () => {
    render(
      <SharePage
        token="expired-token"
        theme="light"
        onToggleTheme={() => {}}
        snapshotOverride={null}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/Share link not found/i);
  });
});
