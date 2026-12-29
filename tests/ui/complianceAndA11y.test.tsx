import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import {
  isTelemetryOptedOut,
  loadProductEvents,
  setTelemetryOptedOut,
  trackProductEvent,
} from '../../src/engine/telemetryEvents';
import { rateWebVital, recordWebVital } from '../../src/lib/vitals';
import { AuthPage } from '../../src/pages/AuthPage';
import { BillingPage } from '../../src/pages/BillingPage';
import { DemoPage } from '../../src/pages/DemoPage';
import { Error500Page } from '../../src/pages/Error500Page';
import { HomePage } from '../../src/pages/HomePage';
import { LegalPage } from '../../src/pages/LegalPage';
import { NotFoundPage } from '../../src/pages/NotFoundPage';
import { PlatformPage } from '../../src/pages/PlatformPage';
import { SecurityPage } from '../../src/pages/SecurityPage';
import { DocsPage } from '../../src/pages/DocsPage';
import { ReadinessGauge, StatusBadge } from '../../src/components/ui';
import { SettingsPage } from '../../src/pages/SettingsPage';
import { SharePage } from '../../src/pages/SharePage';
import { deleteOrganizationWorkspaceData } from '../../src/storage/supabaseClient';

function relativeLuminance(r: number, g: number, b: number): number {
  const linear = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(rgb1: [number, number, number], rgb2: [number, number, number]): number {
  const l1 = relativeLuminance(...rgb1);
  const l2 = relativeLuminance(...rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Compliance, Consent, Deletion & WCAG AA Accessibility', () => {
  it('verifies core light and dark palette tokens meet WCAG AA (>= 4.5:1)', () => {
    // Light mode: ink & muted on warm architectural surface/elevated, white on accent
    expect(contrastRatio([24, 23, 20], [250, 249, 246])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([92, 89, 82], [235, 231, 223])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([255, 255, 255], [67, 56, 202])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([67, 56, 202], [235, 231, 223])).toBeGreaterThanOrEqual(4.5);

    // Dark mode: calibrated #0A0A0A / #18181B ground/panel, muted #A1A1AA, indigo CTA #4F46E5, link #818CF8
    expect(contrastRatio([255, 255, 255], [10, 10, 10])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([161, 161, 170], [24, 24, 27])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([255, 255, 255], [79, 70, 229])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio([129, 140, 248], [24, 24, 27])).toBeGreaterThanOrEqual(4.5);
  });

  it('renders Privacy, Terms, Cookie/Storage, and Refund policies with operator placeholders', () => {
    const { rerender } = render(
      <LegalPage topic="privacy" theme="dark" onToggleTheme={() => {}} />
    );
    expect(screen.getByText(/Privacy & Data Retention Policy/i)).toBeInTheDocument();
    expect(screen.getByText(/Minimum Age Eligibility/i)).toBeInTheDocument();
    expect(screen.getAllByText(/\[TO FILL: Legal Entity Name\]/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('link', { name: /Skip to main content/i })).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);

    rerender(<LegalPage topic="cookies" theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/Cookie & Browser Storage Policy/i)).toBeInTheDocument();
    expect(screen.getByText(/Zero Third-Party Tracking Cookies/i)).toBeInTheDocument();

    rerender(<LegalPage topic="refunds" theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/Refund & Subscription Cancellation Policy/i)).toBeInTheDocument();
  });

  it('requires unchecked Terms/Privacy consent before signup and demo submission', () => {
    const { unmount } = render(<AuthPage mode="signup" theme="dark" onToggleTheme={() => {}} />);
    const policyBox = screen.getByLabelText(/I am 18 or older and agree/i) as HTMLInputElement;
    const marketingBox = screen.getByLabelText(
      /Optional: Send product changelog updates/i
    ) as HTMLInputElement;
    expect(policyBox.checked).toBe(false);
    expect(marketingBox.checked).toBe(false);

    fireEvent.change(screen.getByLabelText(/Work Email/i), {
      target: { value: 'eng@acme.dev' },
    });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'pass123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Create Workspace Account/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 18 years old/i);
    unmount();

    render(<DemoPage theme="dark" onToggleTheme={() => {}} />);
    const demoBox = screen.getByLabelText(/I agree to ShipGage storing/i) as HTMLInputElement;
    expect(demoBox.checked).toBe(false);
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText(/Work Email/i), { target: { value: 'alex@acme.dev' } });
    fireEvent.click(screen.getByRole('button', { name: /Book Pilot Demo/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Privacy Policy and Terms consent/i);
  });

  it('displays transparent pre-checkout disclosures and supports keyboard tab navigation', () => {
    render(<BillingPage />);
    expect(screen.getByText(/Pre-Checkout Disclosure/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Refund & Cancellation Policy/i })).toBeInTheDocument();

    render(<HomePage theme="dark" onToggleTheme={() => {}} />);
    const firstTab = screen.getByRole('tab', { name: /Checkout Payment Edge Cases/i });
    const secondTab = screen.getByRole('tab', { name: /Auth & Unhandled Crash Audit/i });
    expect(firstTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(firstTab, { key: 'ArrowRight' });
    expect(secondTab).toHaveAttribute('aria-selected', 'true');
  });

  it('supports telemetry opt-out, local/cloud deletion, and single-main landmark on SharePage', async () => {
    trackProductEvent('audit_started', { source: 'test' });
    expect(loadProductEvents()).toHaveLength(1);

    const { unmount } = render(<SettingsPage theme="dark" onToggleTheme={() => {}} />);
    const workspaceTab = screen.getByRole('tab', { name: /Workspace & Privacy/i });
    fireEvent.click(workspaceTab);

    fireEvent.click(screen.getByRole('button', { name: /Opt Out & Clear/i }));
    expect(isTelemetryOptedOut()).toBe(true);
    expect(loadProductEvents()).toHaveLength(0);
    trackProductEvent('audit_started', { source: 'after-optout' });
    expect(loadProductEvents()).toHaveLength(0);

    // Re-enable for clean test isolation
    fireEvent.click(screen.getByRole('button', { name: /Telemetry Disabled/i }));
    expect(isTelemetryOptedOut()).toBe(false);

    // Two-step full local deletion
    window.localStorage.setItem('qaforge.demo_requests.v1', '[{"name":"test"}]');
    fireEvent.click(screen.getByRole('button', { name: /Delete All Local Data/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Full Local Deletion/i }));
    await screen.findByText(/Deleted all local workspace configs/i);
    expect(window.localStorage.getItem('qaforge.demo_requests.v1')).toBeNull();
    unmount();

    // Cloud workspace cascade deletion helper
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await deleteOrganizationWorkspaceData({
      config: { url: 'https://proj.supabase.co', anonKey: 'anon-key' },
      session: {
        accessToken: 'jwt-token',
        userId: 'u-1',
        email: 'ops@acme.dev',
        orgId: 'org-1',
        orgName: 'Acme',
      },
      fetchFn: fetchMock as unknown as typeof fetch,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/rest/v1/projects?org_id=eq.org-1');

    // SharePage accessibility landmark
    render(
      <SharePage token="tok-a11y" theme="dark" onToggleTheme={() => {}} snapshotOverride={null} />
    );
    expect(screen.getByRole('link', { name: /Skip to main content/i })).toBeInTheDocument();
  });

  it('supports Hero probe mode hover/focus, quickstart stack switching, 3-pane Mission Control inspection, Trust Boundary tabs, scrubbable Timeline, and Cmd+K on HomePage', () => {
    render(<HomePage theme="dark" onToggleTheme={() => {}} />);

    // Hero probe physics mode pills respond to hover/click
    const parallelBtn = screen.getByRole('button', { name: /Parallel Suites/i });
    expect(parallelBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.mouseEnter(parallelBtn);
    expect(parallelBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.mouseLeave(parallelBtn);
    expect(parallelBtn).toHaveAttribute('aria-pressed', 'false');

    // Stack-aware quickstart bar keyboard navigation (CLI -> GitHub Action)
    const cliTab = screen.getByRole('tab', { name: /^CLI$/i });
    const ghActionTab = screen.getByRole('tab', { name: /GitHub Action/i });
    expect(cliTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(cliTab, { key: 'ArrowRight' });
    expect(ghActionTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/uses: qaforge\/action@v1/i)).toBeInTheDocument();

    // Environment switcher + 3-pane Mission Control inspection tabs
    fireEvent.click(screen.getByRole('tab', { name: /Cloud Runner Dashboard/i }));
    expect(screen.getByText(/stateless Postgres SKIP LOCKED executor pods/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Suggested Fix Diff/i }));
    expect(screen.getByText(/INVALID_BILLING_PAYLOAD/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Browser Snapshot \/ Assertion View/i }));
    expect(screen.getByText(/2 \/ 2 Isolated Contexts/i)).toBeInTheDocument();

    // Interactive Trust Boundary Diagram
    const sandboxTab = screen.getByRole('tab', {
      name: /Isolated Container & Browser Runners/i,
    });
    const vaultTab = screen.getByRole('tab', {
      name: /Masked Staging Credentials & Secret Redaction/i,
    });
    expect(sandboxTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(sandboxTab, { key: 'ArrowDown' });
    expect(vaultTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/AES-GCM-256 \+ automatic \[redacted\] scrub/i)).toBeInTheDocument();

    // Scrubbable Workflow Comparison Timeline (slider + stage tab)
    fireEvent.change(screen.getByLabelText(/Workflow stage comparison scrubber/i), {
      target: { value: '3' },
    });
    expect(screen.getByText(/Parallel ShipGage Runs \(04 · Ship & Guard\)/i)).toBeInTheDocument();

    // Global Cmd+K / Ctrl+K palette on public marketing pages
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: /Command Palette/i })).toBeInTheDocument();

    // New landing bands (01 Engine tiles, 02 Spectrum field + Hz readout, 03 Stats, 04 Native FAQ)
    expect(screen.getByText(/01 · ENGINE/i)).toBeInTheDocument();
    expect(screen.getByText(/ARIA Graph Traversal/i)).toBeInTheDocument();
    expect(screen.getByText(/ISOLATED TRACE BAND 16%–44%/i)).toBeInTheDocument();
    expect(screen.getByText(/118\.4 HZ/i)).toBeInTheDocument();
    expect(screen.getByText(/04 · FAQ/i)).toBeInTheDocument();
    expect(screen.getByText(/Ship every release with proof\./i)).toBeInTheDocument();
  });

  it('renders branded 404 page with navigation recovery actions', () => {
    render(<NotFoundPage pathname="/missing-route-abc" theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/HTTP 404/i)).toBeInTheDocument();
    expect(screen.getByText(/Route Not Found/i)).toBeInTheDocument();
    expect(screen.getByText('/missing-route-abc')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Return Home/i })).toHaveAttribute('href', '/');
    expect(screen.getAllByRole('link', { name: /Open Workbench/i })[0]).toHaveAttribute(
      'href',
      '/dashboard'
    );
  });

  it('captures client crash in ErrorBoundary with redacted secret logging and retry recovery', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldCrash = true;
    function CrashOnce() {
      if (shouldCrash) {
        throw new Error('Boom with Authorization: Bearer top-secret-bearer-token-value');
      }
      return <div>Recovered Workspace</div>;
    }

    render(
      <ErrorBoundary>
        <CrashOnce />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Workspace Encountered an Error/i)).toBeInTheDocument();
    const detail = screen.getByTestId('error-boundary-detail').textContent || '';
    expect(detail).toMatch(/ERR-[A-F0-9]{8}/);
    expect(detail).not.toContain('top-secret-bearer-token-value');

    shouldCrash = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry Workspace/i }));
    expect(screen.getByText('Recovered Workspace')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });

  it('rates Web Vitals accurately and respects telemetry opt-out', () => {
    expect(rateWebVital('LCP', 1800)).toBe('good');
    expect(rateWebVital('LCP', 3200)).toBe('needs-improvement');
    expect(rateWebVital('CLS', 0.35)).toBe('poor');
    expect(rateWebVital('INP', 120)).toBe('good');

    setTelemetryOptedOut(true);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    recordWebVital({ name: 'LCP', value: 1400, pathname: '/' });
    expect(fetchSpy).not.toHaveBeenCalled();
    setTelemetryOptedOut(false);
    fetchSpy.mockRestore();
  });

  it('renders Platform, 3-column Docs, Security Architecture, System 500, and Design System Primitives', () => {
    const { unmount } = render(<PlatformPage theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/Release Gate Scoring Model/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /1x Network500/i }));
    expect(screen.getByRole('meter', { name: /Release readiness score/i })).toHaveAttribute(
      'aria-valuenow',
      '45'
    );
    unmount();

    const docsRender = render(<DocsPage theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/Quickstart & Technical Manual/i)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Search CLI flags/i), {
      target: { value: '--junit' },
    });
    expect(screen.getByText('--junit <path>')).toBeInTheDocument();
    docsRender.unmount();

    const secRender = render(<SecurityPage theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/Isolation by construction/i)).toBeInTheDocument();
    expect(screen.getByText(/CTRL-01/i)).toBeInTheDocument();
    secRender.unmount();

    const err500Render = render(<Error500Page theme="dark" onToggleTheme={() => {}} />);
    expect(screen.getByText(/HTTP 500/i)).toBeInTheDocument();
    expect(screen.getByText(/Unexpected Runtime Fault/i)).toBeInTheDocument();
    err500Render.unmount();

    render(
      <div>
        <ReadinessGauge score={96} tone="ready" statusLabel="READY" />
        <StatusBadge tone="degraded" label="DEGRADED" />
      </div>
    );
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '96');
    expect(screen.getByText('DEGRADED')).toBeInTheDocument();
  });
});
