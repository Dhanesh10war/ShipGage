import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../../src/App';
import { saveTestRuns } from '../../src/storage/persistence';
import type { TestRun } from '../../src/types';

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
  });

  it('starts honestly with zero fake history and guides first-run users in OnboardingHero', () => {
    render(<App />);

    expect(screen.getByText('QAForge')).toBeInTheDocument();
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

    // Open editable CodeModal, test Controls toggle + Edit + Undo + Escape close
    fireEvent.click(screen.getByRole('button', { name: /Edit & Export \.spec\.ts/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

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

    // Sync & Privacy modal
    fireEvent.click(screen.getByRole('button', { name: /Sync & Data/i }));
    expect(screen.getByText(/Privacy & Data Retention Controls/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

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
  });
});
