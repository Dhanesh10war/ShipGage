import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DefectEvidencePane } from '../../src/components/DefectEvidencePane';
import { MetricsBar } from '../../src/components/MetricsBar';
import { TestRunsQueue } from '../../src/components/TestRunsQueue';
import { BillingPage } from '../../src/pages/BillingPage';
import { saveSupabaseSession } from '../../src/storage/supabaseClient';
import type { TestRun } from '../../src/types';

describe('Track 1 Workbench: Triage Dispositions, COVERAGE_INCOMPLETE & Compute-Unit Billing', () => {
  it('renders COVERAGE_INCOMPLETE empty evidence cleanly and handles disposition triage actions', async () => {
    const incompleteRun: TestRun = {
      id: 'run-incomplete-1',
      projectId: 'proj-1',
      projectName: 'Checkout App',
      targetUrl: 'https://checkout.example',
      triggerType: 'MANUAL',
      status: 'COVERAGE_INCOMPLETE',
      executionMode: 'playwright-chromium',
      pagesCrawledCount: 1,
      actionsExecutedCount: 0,
      defectsCount: 0,
      intermittentWarningsCount: 0,
      durationMs: 420,
      crawlNodes: [],
      steps: [],
      defects: [],
      scripts: [],
      coverageGaps: [
        {
          type: 'closed_shadow_root',
          reason: 'Closed Shadow DOM encountered on <payment-widget>.',
          ts: new Date().toISOString(),
        },
      ],
      logs: [],
      startedAt: new Date().toISOString(),
    };

    const { rerender } = render(
      <DefectEvidencePane
        run={incompleteRun}
        activeDefect={null}
        onOpenCodeModal={() => {}}
        onOpenGitHubModal={() => {}}
      />
    );
    expect(screen.getByText(/Blind Spots Prevented Full Verification/i)).toBeInTheDocument();
    expect(screen.getByText(/closed_shadow_root/i)).toBeInTheDocument();

    const onDisposition = vi.fn(async () => {});
    const failedRun: TestRun = {
      ...incompleteRun,
      status: 'FAILED',
      defectsCount: 1,
      defects: [
        {
          id: 'def-1',
          testRunId: 'run-incomplete-1',
          type: 'Console',
          prdType: 'CONSOLE_ERROR',
          severity: 'MEDIUM',
          verificationStatus: 'VERIFIED_DEFECT',
          reproductionCount: 2,
          reproducedSuccessfully: true,
          errorMessage: 'Uncaught Error in analytics widget',
          pageUrl: 'https://checkout.example/',
          failingLocator: 'page.goto',
          reproductionSteps: [],
          snapshots: [],
          createdAt: new Date().toISOString(),
        },
      ],
    };

    rerender(
      <DefectEvidencePane
        run={failedRun}
        activeDefect={failedRun.defects[0]}
        onOpenCodeModal={() => {}}
        onOpenGitHubModal={() => {}}
        onDispositionDefect={onDisposition}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'False Positive' }));
    await waitFor(() => {
      expect(onDisposition).toHaveBeenCalledWith(failedRun.defects[0], 'false_positive');
    });

    // Reopen appears cleanly when defect is muted
    rerender(
      <DefectEvidencePane
        run={failedRun}
        activeDefect={{
          ...failedRun.defects[0],
          disposition: 'false_positive',
          suppressedByPolicy: true,
        }}
        onOpenCodeModal={() => {}}
        onOpenGitHubModal={() => {}}
        onDispositionDefect={onDisposition}
      />
    );
    expect(screen.getByText(/MUTED \(false_positive\)/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reopen Blocker' }));
    await waitFor(() => {
      expect(onDisposition).toHaveBeenCalledWith(expect.objectContaining({ id: 'def-1' }), 'open');
    });
  });

  it('displays Incomplete status badge/filter in TestRunsQueue and counts incomplete runs in MetricsBar', () => {
    const runs: TestRun[] = [
      {
        id: 'run-inc-ui',
        projectId: 'p1',
        projectName: 'Billing App',
        targetUrl: 'https://billing.example',
        triggerType: 'MANUAL',
        status: 'COVERAGE_INCOMPLETE',
        executionMode: 'playwright-chromium',
        pagesCrawledCount: 1,
        actionsExecutedCount: 0,
        defectsCount: 0,
        intermittentWarningsCount: 0,
        durationMs: 300,
        crawlNodes: [],
        steps: [],
        defects: [],
        scripts: [],
        logs: [],
        startedAt: new Date().toISOString(),
      },
    ];

    render(<MetricsBar runs={runs} />);
    expect(screen.getByText(/0 healthy · 0 failed · 1 incomplete/i)).toBeInTheDocument();

    render(<TestRunsQueue runs={runs} selectedRunId="run-inc-ui" onSelectRun={() => {}} />);
    expect(screen.getAllByText('Incomplete').length).toBeGreaterThanOrEqual(2);
  });

  it('hydrates Compute-Unit usage and reserved units cleanly on BillingPage', async () => {
    saveSupabaseSession({
      accessToken: 'tok-cu-1',
      userId: 'user-cu-1',
      email: 'eng@qaforge.dev',
      orgId: '00000000-0000-4000-8000-000000000999',
      orgName: 'CU Org',
    });

    vi.stubEnv('VITE_QAFORGE_WORKER_URL', 'https://worker.qaforge.test');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          planTier: 'growth',
          status: 'active',
          runsUsedCurrentMonth: 45,
          reservedUnitsCurrentMonth: 4,
          monthlyRunLimit: 2000,
          meteringUnit: 'compute_units',
        }),
        { status: 200 }
      )
    );

    try {
      render(<BillingPage workerUrlOverride="https://worker.qaforge.test" />);
      await waitFor(() => {
        expect(
          screen.getByText(/45 used \+ 4 in-flight \/ 2000 monthly Compute Units/i)
        ).toBeInTheDocument();
      });
    } finally {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
