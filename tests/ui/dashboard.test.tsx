import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../src/App';
import { DefectEvidencePane } from '../../src/components/DefectEvidencePane';
import { saveProjects, saveTestRuns } from '../../src/storage/persistence';
import type { Project, TestRun } from '../../src/types';

function seedWorkspaceWithRuns() {
  const now = new Date().toISOString();
  const netRun: TestRun = {
    id: 'run-ui-net500',
    projectId: 'proj-mock-network-500',
    projectName: 'Network 500 Failure',
    targetUrl: 'https://checkout-demo.qaforge.local',
    triggerType: 'MANUAL',
    status: 'FAILED',
    executionMode: 'browser-sandbox',
    pagesCrawledCount: 1,
    actionsExecutedCount: 2,
    defectsCount: 1,
    intermittentWarningsCount: 0,
    durationMs: 1850,
    crawlNodes: [],
    steps: [],
    replayVideoUrl: 'https://cdn.qaforge.dev/runs/run-ui-net500/replay.webm',
    defects: [
      {
        id: 'def-ui-1',
        testRunId: 'run-ui-net500',
        type: 'Network500',
        prdType: 'NETWORK_FAILURE',
        severity: 'CRITICAL',
        verificationStatus: 'VERIFIED_DEFECT',
        reproductionCount: 2,
        reproducedSuccessfully: true,
        errorMessage: 'HTTP 500 on POST /api/pay',
        pageUrl: 'https://checkout-demo.qaforge.local',
        failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
        httpStatus: 500,
        endpointUrl: 'https://checkout-demo.qaforge.local/api/pay',
        rootCause: {
          category: 'Server Exception (HTTP 500+)',
          suspectedCause: 'Unhandled exception on POST /api/pay returned HTTP 500.',
          suggestedFix: 'Inspect server logs for /api/pay and validate request payload schema.',
          confidenceScore: 95,
        },
        reproductionSteps: [
          {
            stepIndex: 1,
            actionType: 'fill',
            targetLocator: "page.getByLabel('Billing Email')",
            targetLabel: 'Billing Email',
            inputValue: 'test+qaforge@example.com',
            urlBefore: 'https://checkout-demo.qaforge.local',
            urlAfter: 'https://checkout-demo.qaforge.local',
            domSummaryBefore: 'Checkout form',
            domSummaryAfter: 'Billing Email filled',
            durationMs: 25,
            timestamp: now,
          },
          {
            stepIndex: 2,
            actionType: 'click',
            targetLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
            targetLabel: 'Complete Checkout',
            urlBefore: 'https://checkout-demo.qaforge.local',
            urlAfter: 'https://checkout-demo.qaforge.local',
            domSummaryBefore: 'Checkout form ready',
            domSummaryAfter: 'Payment Failed Banner',
            snapshotAfter: {
              stepIndex: 2,
              title: 'CloudPay — Checkout',
              url: 'https://checkout-demo.qaforge.local',
              viewport: { width: 390, height: 844 },
              domSignature: 'a1b2c3d4',
              domSummary: 'HTTP 500 from POST /api/pay',
              htmlPreview: '<button>Complete Checkout</button>',
              highlightedBox: { x: 20, y: 180, width: 180, height: 40 },
              consoleEvents: [],
              networkEvents: [],
              capturedAt: now,
            },
            durationMs: 140,
            timestamp: now,
          },
        ],
        snapshots: [],
        createdAt: now,
        scriptId: 'script-ui-1',
      },
    ],
    scripts: [
      {
        id: 'script-ui-1',
        defectId: 'def-ui-1',
        scriptTitle: 'Regression (Network500): HTTP 500 on POST /api/pay',
        fileName: 'regression-cloudpay-network500.spec.ts',
        codeContent:
          "import { test, expect } from '@playwright/test';\ntest('regression', async ({ page }) => {\n  await page.goto('https://checkout-demo.qaforge.local');\n});\n",
        createdAt: now,
      },
    ],
    logs: ['[10:00:00] Caught HTTP 500 on POST /api/pay (2/2 replays)'],
    startedAt: now,
  };

  const healthyRun: TestRun = {
    id: 'run-ui-healthy',
    projectId: 'proj-mock-healthy-app',
    projectName: 'Clean Healthy App',
    targetUrl: 'https://healthy-demo.qaforge.local',
    triggerType: 'CI_PULL_REQUEST',
    status: 'PASSED',
    executionMode: 'browser-sandbox',
    pagesCrawledCount: 2,
    actionsExecutedCount: 4,
    defectsCount: 0,
    intermittentWarningsCount: 1,
    durationMs: 920,
    crawlNodes: [],
    steps: [],
    defects: [],
    scripts: [],
    logs: ['[09:50:00] PASSED'],
    startedAt: now,
  };

  saveTestRuns([netRun, healthyRun]);
}

describe('QAForge Verification Bench UI (Phases 3 & 4)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.pushState({}, '', '/dashboard');
  });

  it('starts honestly with zero fake history and guides first-run users in OnboardingHero', () => {
    render(<App />);

    expect(screen.getByRole('heading', { name: 'ShipGage' })).toBeInTheDocument();
    expect(screen.getByText('Open Verified Blockers')).toBeInTheDocument();
    expect(screen.getByText('Flakes Quarantined')).toBeInTheDocument();
    expect(screen.getByText('Executed Audits')).toBeInTheDocument();
    expect(screen.getByText('Regression Specs Ready')).toBeInTheDocument();
    expect(screen.queryByText(/Hours of Manual QA Saved/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Target Staging URL/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Broken Checkout \(HTTP 500\)/i })
    ).toBeInTheDocument();
  });

  it('renders triage inspector, editable/controllable CodeModal, and Escape dismissal', () => {
    seedWorkspaceWithRuns();
    render(<App />);

    expect(screen.getByTestId('bounding-box-primary')).toBeInTheDocument();
    expect(screen.getByText(/Root Cause: Server Exception \(HTTP 500\+\)/i)).toBeInTheDocument();
    expect(screen.getByText(/95% Confidence/i)).toBeInTheDocument();
    expect(screen.getByText(/Suggested Fix:/i)).toBeInTheDocument();

    // Open editable CodeModal, test Controls toggles (including self-healing + test.step) + Edit + Undo + Escape close
    fireEvent.click(screen.getByRole('button', { name: /Edit & Export \.spec\.ts/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Controls/i }));
    fireEvent.click(screen.getByLabelText(/Self-healing fallback helper/i));
    expect(screen.getByRole('dialog').textContent).toContain('resolveResilient');
    fireEvent.click(screen.getByLabelText(/test\.step\(\) structure/i));
    expect(screen.getByRole('dialog').textContent).toContain('test.step(');

    fireEvent.click(screen.getByRole('button', { name: /Edit Script/i }));
    const editor = screen.getByLabelText(
      /Editable Playwright script source/i
    ) as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: '// edited spec\n' } });
    expect(editor.value).toBe('// edited spec\n');

    fireEvent.click(screen.getByRole('button', { name: /Undo/i }));
    expect(
      (screen.getByLabelText(/Editable Playwright script source/i) as HTMLTextAreaElement).value
    ).toContain("import { test, expect } from '@playwright/test'");

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // GitHub modal open + Escape close
    fireEvent.click(screen.getByRole('button', { name: /Create GitHub Issue/i }));
    expect(screen.getByText('1-Click GitHub Issue Draft')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('supports timeline scrubber, Video view mode, keyboard table selection, and TestRunsQueue filtering', () => {
    seedWorkspaceWithRuns();
    render(<App />);

    const prevBtn = screen.getByRole('button', { name: /Previous step/i });
    const nextBtn = screen.getByRole('button', { name: /Next step/i });
    expect(nextBtn).toBeDisabled();

    fireEvent.click(prevBtn);
    expect(screen.getByText(/Billing Email filled/i)).toBeInTheDocument();
    expect(nextBtn).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /^video$/i }));
    expect(screen.getByText(/Recorded Playwright WebM Replay/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^split$/i }));

    fireEvent.click(screen.getByRole('button', { name: /Play replay/i }));
    expect(screen.getByRole('button', { name: /Pause replay/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pause replay/i }));

    const queueSection = screen.getByLabelText('Test Runs Overview');
    const queue = within(queueSection);

    fireEvent.click(queue.getByRole('button', { name: /^Passed$/i }));
    expect(queue.getAllByText('run-ui-healthy').length).toBeGreaterThan(0);
    expect(queue.queryByText('run-ui-net500')).not.toBeInTheDocument();

    fireEvent.click(queue.getByRole('button', { name: /^All$/i }));
    fireEvent.change(queue.getByLabelText('Filter test runs'), {
      target: { value: 'checkout-demo' },
    });
    expect(queue.getAllByText('run-ui-net500').length).toBeGreaterThan(0);
    expect(queue.queryByText('run-ui-healthy')).not.toBeInTheDocument();
  });

  it('supports Command Palette (Ctrl+K), Light/Dark theme switch, Sync & Privacy modal, and ProjectConfigModal', () => {
    seedWorkspaceWithRuns();
    render(<App />);

    // Theme toggle
    fireEvent.click(screen.getByRole('button', { name: /Switch to light theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Switch to dark theme/i }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Command Palette via Ctrl+K
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: /Command Palette/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Sync & Privacy modal (Workspace, Team/API Keys & Billing tabs)
    fireEvent.click(screen.getByRole('button', { name: /Sync & Data/i }));
    expect(screen.getByText(/Privacy & Data Retention Controls/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with GitHub/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Team & CI API Keys/i }));
    expect(screen.getByText(/CI Pipeline API Keys/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Plan & Billing/i }));
    expect(screen.getByText(/Limited Early Access Preview/i)).toBeInTheDocument();
    expect(screen.getByText(/\$199\/mo/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Early Access Invite Code'), {
      target: { value: 'pilot-alpha-2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Access Code/i }));
    expect(screen.getByText(/Early Access invite code saved/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Request Founding Access/i }));
    expect(screen.getByText(/Reserved GROWTH Early Access slot inquiry/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Legal & Security compliance modal from footer
    fireEvent.click(screen.getByRole('button', { name: /^Security$/i }));
    expect(screen.getByText(/Security & Infrastructure Controls/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Edit & Create target project
    fireEvent.change(screen.getByLabelText(/Select Target Project/i), {
      target: { value: 'proj-mock-network-500' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Configure/i }));
    fireEvent.change(screen.getByLabelText(/Slack \/ Discord Webhook URL/i), {
      target: { value: 'https://hooks.slack.com/services/T1/B1/S1' },
    });
    fireEvent.change(screen.getByLabelText(/Remote Playwright Worker URL/i), {
      target: { value: 'https://worker.qaforge.dev' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Configuration/i }));
    expect(screen.getByRole('button', { name: /Send Slack Alert/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /New Target/i }));
    fireEvent.change(screen.getByLabelText('Project Name'), {
      target: { value: 'Staging Portal' },
    });
    fireEvent.change(screen.getByLabelText('Target Base URL'), {
      target: { value: 'https://staging.portal.io' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create Target Project/i }));
    expect(screen.getByDisplayValue(/Staging Portal/i)).toBeInTheDocument();
    expect(screen.getByText(/Saved target: Staging Portal/i)).toBeInTheDocument();
    const dismissButtons = screen.getAllByRole('button', { name: /Dismiss notification/i });
    fireEvent.click(dismissButtons[dismissButtons.length - 1]);
    expect(screen.queryByText(/Saved target: Staging Portal/i)).not.toBeInTheDocument();

    // Duplicate & delete custom project dynamically
    fireEvent.click(screen.getByRole('button', { name: /Configure/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Duplicate$/i }));
    expect(screen.getByDisplayValue(/Staging Portal \(Copy\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Configure/i }));
    fireEvent.click(screen.getByRole('button', { name: /Delete Target/i }));
    expect(screen.queryByDisplayValue(/Staging Portal \(Copy\)/i)).not.toBeInTheDocument();
  });

  it('supports visual Diff slider, Fast Re-Verify Defect (<5s), and Selector Healed badge in CodeModal', async () => {
    const now = new Date().toISOString();
    const remoteProj: Project = {
      id: 'proj-remote-healed',
      name: 'Remote Checkout App',
      baseUrl: 'https://checkout.qaforge.dev',
      allowedDomains: ['checkout.qaforge.dev'],
      destructiveActionsBlocked: true,
      remoteWorkerUrl: 'https://worker.qaforge.dev',
      createdAt: now,
    };
    const passingBaseline: TestRun = {
      id: 'run-baseline-pass',
      projectId: remoteProj.id,
      projectName: remoteProj.name,
      targetUrl: remoteProj.baseUrl,
      triggerType: 'MANUAL',
      status: 'PASSED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 1,
      actionsExecutedCount: 1,
      defectsCount: 0,
      intermittentWarningsCount: 0,
      durationMs: 400,
      crawlNodes: [],
      steps: [
        {
          stepIndex: 1,
          actionType: 'goto',
          targetLocator: 'page.goto',
          targetLabel: 'Checkout',
          urlBefore: 'about:blank',
          urlAfter: remoteProj.baseUrl,
          domSummaryBefore: 'Blank',
          domSummaryAfter: 'Checkout healthy',
          snapshotAfter: {
            stepIndex: 1,
            title: 'Checkout Baseline',
            url: remoteProj.baseUrl,
            viewport: { width: 390, height: 844 },
            domSignature: 'baseline',
            domSummary: 'Checkout healthy',
            htmlPreview: '<button>Complete Checkout</button>',
            screenshotDataUrl: 'https://cdn.qaforge.dev/runs/baseline.png',
            consoleEvents: [],
            networkEvents: [],
            capturedAt: now,
          },
          durationMs: 50,
          timestamp: now,
        },
      ],
      defects: [],
      scripts: [],
      logs: [],
      startedAt: now,
      completedAt: now,
    };

    const failedWithHealing: TestRun = {
      id: 'run-healed-fail',
      projectId: remoteProj.id,
      projectName: remoteProj.name,
      targetUrl: remoteProj.baseUrl,
      triggerType: 'MANUAL',
      status: 'FAILED',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 1,
      actionsExecutedCount: 1,
      defectsCount: 1,
      intermittentWarningsCount: 0,
      durationMs: 900,
      crawlNodes: [],
      steps: [],
      traceUrl: 'https://cdn.qaforge.dev/runs/trace.zip',
      defects: [
        {
          id: 'def-healed-1',
          testRunId: 'run-healed-fail',
          type: 'Network500',
          prdType: 'NETWORK_FAILURE',
          severity: 'CRITICAL',
          verificationStatus: 'VERIFIED_DEFECT',
          reproductionCount: 2,
          reproducedSuccessfully: true,
          errorMessage: 'HTTP 500 on POST /api/pay',
          pageUrl: remoteProj.baseUrl,
          failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
          fallbackLocators: ["page.getByTestId('pay-btn')"],
          healedFromLocator: "page.getByRole('button', { name: 'Pay Now' })",
          healedToLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
          reproductionSteps: [
            {
              stepIndex: 1,
              actionType: 'click',
              targetLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
              targetLabel: 'Complete Checkout',
              urlBefore: remoteProj.baseUrl,
              urlAfter: remoteProj.baseUrl,
              domSummaryBefore: 'Ready',
              domSummaryAfter: 'Failed',
              snapshotAfter: {
                stepIndex: 1,
                title: 'Checkout After',
                url: remoteProj.baseUrl,
                viewport: { width: 390, height: 844 },
                domSignature: 'after',
                domSummary: 'Failed',
                htmlPreview: '<button>Complete Checkout</button>',
                screenshotDataUrl: 'https://cdn.qaforge.dev/runs/after.png',
                consoleEvents: [],
                networkEvents: [],
                capturedAt: now,
              },
              durationMs: 120,
              timestamp: now,
            },
          ],
          snapshots: [],
          createdAt: now,
          scriptId: 'script-healed-1',
        },
      ],
      scripts: [
        {
          id: 'script-healed-1',
          defectId: 'def-healed-1',
          scriptTitle: 'Regression: Checkout',
          fileName: 'regression-healed.spec.ts',
          codeContent: "import { test } from '@playwright/test';",
          healedFromLocator: "page.getByRole('button', { name: 'Pay Now' })",
          healedToLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
          createdAt: now,
        },
      ],
      logs: [],
      startedAt: now,
      completedAt: now,
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/replay-defect')) {
        return new Response(
          JSON.stringify({
            reproduced: true,
            durationMs: 142,
            healedToLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
            message: 'Defect reproduced via remote fast replay.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    try {
      saveProjects([remoteProj]);
      saveTestRuns([failedWithHealing, passingBaseline]);
      render(<App />);

      // Visual Diff slider & Pixel Heatmap mode + Playwright trace.zip link
      const diffBtn = screen.getByRole('button', { name: /^diff$/i });
      fireEvent.click(diffBtn);
      const slider = screen.getByLabelText('Visual comparison slider');
      fireEvent.change(slider, { target: { value: '75' } });
      expect(screen.getByText(/Split 75%/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^heatmap$/i }));
      expect(screen.getByText(/Pixelmatch Visual Regression Heatmap/i)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Trace \.zip/i })).toHaveAttribute(
        'href',
        'https://cdn.qaforge.dev/runs/trace.zip'
      );

      // Self-healed badge & backup locators shown in DefectEvidencePane
      expect(screen.getByText(/Selector Self-Healed:/i)).toBeInTheDocument();
      expect(screen.getByText(/Backup Locators:/i)).toBeInTheDocument();

      // Fast Re-Verify Defect (<5s) via remote worker /replay-defect
      fireEvent.click(screen.getByRole('button', { name: /Re-Verify Defect/i }));
      await waitFor(() => {
        expect(screen.getByText(/Still Reproducing/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/142ms/i)).toBeInTheDocument();

      // Selector Healed badge inside CodeModal
      fireEvent.click(screen.getByRole('button', { name: /Edit & Export \.spec\.ts/i }));
      expect(screen.getByText('Selector Healed')).toBeInTheDocument();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('renders live 4-phase execution stepper while an audit is RUNNING', () => {
    const now = new Date().toISOString();
    saveTestRuns([
      {
        id: 'run-live-stepper',
        projectId: 'proj-mock-network-500',
        projectName: 'Network 500 Failure',
        targetUrl: 'https://checkout-demo.qaforge.local',
        triggerType: 'MANUAL',
        status: 'RUNNING',
        executionMode: 'browser-sandbox',
        pagesCrawledCount: 1,
        actionsExecutedCount: 2,
        defectsCount: 0,
        intermittentWarningsCount: 0,
        durationMs: 420,
        crawlNodes: [],
        steps: [],
        defects: [],
        scripts: [],
        logs: ['Checking 390px/1366px responsive layout sweep...'],
        startedAt: now,
      },
    ]);

    render(<App />);
    const stepper = screen.getByLabelText('Live audit execution stages');
    expect(stepper).toBeInTheDocument();
    expect(within(stepper).getByText('1. Graph Crawl')).toBeInTheDocument();
    expect(within(stepper).getByText('2. 390px & Desktop Sweep')).toBeInTheDocument();
    expect(within(stepper).getByText('3. 2/2 Replay Proof')).toBeInTheDocument();
    expect(within(stepper).getByText('4. .spec.ts Synthesis')).toBeInTheDocument();
  });

  it('supports dynamic run deletion, JUnit XML/JSON exports, quick copy buttons, and CommandPalette keyboard navigation', () => {
    seedWorkspaceWithRuns();
    render(<App />);

    expect(screen.getByRole('button', { name: /JUnit XML/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run JSON/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy semantic locator/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy suggested fix/i })).toBeInTheDocument();

    const removeButtons = screen.getAllByRole('button', { name: /Remove run run-ui-healthy/i });
    fireEvent.click(removeButtons[0]);
    expect(
      screen.queryByRole('button', { name: /Remove run run-ui-healthy/i })
    ).not.toBeInTheDocument();

    // CommandPalette ArrowDown + Enter navigation to switch theme
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const palette = screen.getByRole('dialog', { name: /Command Palette/i });
    const search = within(palette).getByLabelText('Command search');
    fireEvent.change(search, { target: { value: 'Light' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.queryByRole('dialog', { name: /Command Palette/i })).not.toBeInTheDocument();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});

describe('QAForge Public Marketing & Routing (Phase A)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('renders Homepage (/), switches interactive defect previews, navigates to Pricing (/pricing), and enters Workbench (/dashboard)', () => {
    render(<App />);

    expect(screen.getByText(/Catch real staging bugs before merge/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Start Free/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: /Demo/i }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: /Unhandled Crash/i }));
    expect(screen.getByText(/Runtime Null \/ Undefined Dereference/i)).toBeInTheDocument();

    // Navigate to Pricing Page (/pricing)
    fireEvent.click(screen.getAllByRole('link', { name: /^Pricing$/i })[0]);
    expect(window.location.pathname).toBe('/pricing');
    expect(screen.getByText(/Simple pricing built for shipping teams/i)).toBeInTheDocument();
    expect(screen.getByText('$159')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Monthly$/i }));
    expect(screen.getByText('$199')).toBeInTheDocument();

    // Enterprise routes to /demo
    const demoLinks = screen.getAllByRole('link', { name: /Book a Demo|Demo/i });
    expect(demoLinks.some((a) => a.getAttribute('href') === '/demo')).toBe(true);

    // Click Start Free -> enters /dashboard workbench
    fireEvent.click(screen.getAllByRole('link', { name: /Start Free/i })[0]);
    expect(window.location.pathname).toBe('/dashboard');
    expect(screen.getByLabelText(/Target Staging URL/i)).toBeInTheDocument();
  });

  it('renders Platform (/platform), Book a Demo (/demo) lead capture, and Legal (/terms, /privacy) pages', () => {
    render(<App />);

    // Platform page
    fireEvent.click(screen.getAllByRole('link', { name: /^Platform$/i })[0]);
    expect(window.location.pathname).toBe('/platform');
    expect(screen.getByText(/Deterministic 2\/2 Replay Verification Gate/i)).toBeInTheDocument();
    expect(screen.getByText(/6 Runtime Defect Vectors/i)).toBeInTheDocument();
    expect(screen.getByText(/Self-Healing Playwright Specs/i)).toBeInTheDocument();

    // Demo page validation & submission
    fireEvent.click(screen.getAllByRole('link', { name: /^Demo$/i })[0]);
    expect(window.location.pathname).toBe('/demo');
    fireEvent.click(screen.getByRole('button', { name: /Book Pilot Demo/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Please enter your full name/i);

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Maya Lin' } });
    fireEvent.change(screen.getByLabelText(/Work Email/i), {
      target: { value: 'maya@acme.io' },
    });
    fireEvent.click(screen.getByLabelText(/I agree to ShipGage storing/i));
    fireEvent.click(screen.getByRole('button', { name: /Tomorrow · 3:00 PM UTC/i }));
    fireEvent.click(screen.getByRole('button', { name: /Book Pilot Demo/i }));
    expect(screen.getByText(/Demo Request Recorded for Maya Lin/i)).toBeInTheDocument();

    // Legal pages (/terms -> /privacy)
    fireEvent.click(screen.getAllByRole('link', { name: /Terms of Service/i })[0]);
    expect(window.location.pathname).toBe('/terms');
    expect(screen.getByText(/1\. Authorized Testing Scope/i)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('link', { name: /Privacy & Data Retention/i })[0]);
    expect(window.location.pathname).toBe('/privacy');
    expect(screen.getByText(/2\. Where Data Is Stored & Subprocessors/i)).toBeInTheDocument();
  });
});

describe('QAForge Authenticated App Pages & Shell (Phase C)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('supports Auth (/login, /signup), 3-step Onboarding (/onboarding), Sidebar Collapse, and Help & Feedback widget', () => {
    window.history.pushState({}, '', '/login');
    render(<App />);
    expect(screen.getByText(/Sign in to ShipGage/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Continue with GitHub/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: /Create account/i }));
    expect(window.location.pathname).toBe('/signup');
    expect(screen.getByText(/Create your ShipGage workspace/i)).toBeInTheDocument();

    // Jump into Onboarding 3-step wizard
    window.history.pushState({}, '', '/onboarding');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByText(/Configure Target Workspace/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Target Name/i), { target: { value: 'Pilot Store' } });
    fireEvent.click(screen.getByRole('button', { name: /^Continue$/i }));
    expect(screen.getByText(/Execution Worker & Safety/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Continue$/i }));
    expect(screen.getByText(/Run Your First 2\/2 Replay Audit/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save Target & Open Workbench/i }));
    expect(window.location.pathname).toBe('/dashboard');
    expect(screen.getByDisplayValue(/Pilot Store/i)).toBeInTheDocument();

    // Sidebar collapse & floating Help & Feedback widget
    fireEvent.click(screen.getByRole('button', { name: /Collapse sidebar/i }));
    expect(screen.getByRole('button', { name: /Expand sidebar/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Help and Feedback/i }));
    fireEvent.change(screen.getByLabelText(/Send Product Feedback/i), {
      target: { value: 'Love the 2/2 replay gate!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Submit Feedback/i }));
    expect(screen.getByText(/Feedback Saved/i)).toBeInTheDocument();
  });

  it('supports Settings & Team (/settings) and Plan Billing (/settings/billing)', () => {
    window.history.pushState({}, '', '/settings');
    render(<App />);

    expect(screen.getByText(/Settings & Team Management/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Team & CI API Keys/i }));
    fireEvent.change(screen.getByLabelText(/Teammate email or user ID/i), {
      target: { value: 'eng@acme.dev' },
    });
    fireEvent.change(screen.getByLabelText(/Member role/i), { target: { value: 'ADMIN' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Invite/i }));
    expect(screen.getByText(/Added eng@acme.dev \(ADMIN\)/i)).toBeInTheDocument();

    // Navigate to Billing page
    fireEvent.click(screen.getByRole('link', { name: /Manage Plan & Billing/i }));
    expect(window.location.pathname).toBe('/settings/billing');
    expect(screen.getByText(/Plan Usage & Billing/i)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Open Stripe Customer Portal/i })
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Early Access Invite Code'), {
      target: { value: 'pilot-2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Access Code/i }));
    expect(screen.getByText(/Early Access invite code saved/i)).toBeInTheDocument();
  });

  it('renders locked visual baseline diff comparison and Approve/Reject actions cleanly in DefectEvidencePane', async () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const now = new Date().toISOString();
    render(
      <DefectEvidencePane
        run={{
          id: 'run-vis-1',
          projectId: 'proj-vis-1',
          projectName: 'Visual Target',
          targetUrl: 'https://shop.test/orders/42',
          triggerType: 'MANUAL',
          status: 'FAILED',
          executionMode: 'playwright-chromium',
          pagesCrawledCount: 1,
          actionsExecutedCount: 1,
          defectsCount: 1,
          intermittentWarningsCount: 0,
          durationMs: 900,
          crawlNodes: [],
          steps: [],
          defects: [],
          scripts: [],
          logs: [],
          startedAt: now,
        }}
        activeDefect={{
          id: 'def-vis-1',
          testRunId: 'run-vis-1',
          type: 'VisualOverlap',
          prdType: 'VISUAL_REGRESSION',
          severity: 'MEDIUM',
          verificationStatus: 'VERIFIED_DEFECT',
          reproductionCount: 3,
          reproducedSuccessfully: true,
          errorMessage: '4px layout shift outside masked regions',
          pageUrl: 'https://shop.test/orders/42',
          routeKey: '/orders/:id',
          flakeScore: 0.21,
          flakeSampleSize: 20,
          visualBaselineStatus: 'approved_diff',
          baselineScreenshotUrl: 'data:image/png;base64,iVBORw0KGgo=',
          failingLocator: 'page.locator("body")',
          reproductionSteps: [],
          snapshots: [
            {
              stepIndex: 1,
              title: 'Orders',
              url: 'https://shop.test/orders/42',
              viewport: { width: 1366, height: 900 },
              domSignature: 'abc',
              domSummary: 'Orders',
              htmlPreview: '',
              heatmapDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
              consoleEvents: [],
              networkEvents: [],
              capturedAt: now,
            },
          ],
          createdAt: now,
        }}
        onOpenCodeModal={() => {}}
        onOpenGitHubModal={() => {}}
        onApproveBaseline={onApprove}
        onRejectBaseline={onReject}
      />
    );

    expect(screen.getByText(/Locked Visual Baseline \(approved_diff\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Wilson 21\.0% \(n = 20 runs\)/i)).toBeInTheDocument();
    expect(screen.getByAltText('Approved baseline screenshot')).toBeInTheDocument();
    expect(screen.getByAltText('Masked visual regression heatmap')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Approve baseline/i }));
    await waitFor(() => expect(onApprove).toHaveBeenCalledTimes(1));
    expect(screen.getByText(/Status updated:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Reject$/i }));
    await waitFor(() => expect(onReject).toHaveBeenCalledTimes(1));
  });
});
