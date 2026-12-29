import { useState } from 'react';
import { Play, Terminal } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { navigate } from '../../router';
import { CodeBlock, ReadinessGauge, StatusBadge, type GateTone } from '../ui';

interface PreviewScenario {
  id: string;
  tab: string;
  suiteSubtitle: string;
  route: string;
  viewport: string;
  score: number;
  tone: GateTone;
  statusLabel: string;
  type: string;
  badge: string;
  error: string;
  httpLog: string;
  selectorDetail: string;
  rootCause: string;
  fix: string;
  diffSnippet: string;
  snapshotSummary: {
    domBox: string;
    expected: string;
    observed: string;
    replayRatio: string;
  };
  events: ReadonlyArray<{
    seq: string;
    phase: string;
    detail: string;
    timing: string;
    tone?: 'error' | 'pass' | 'neutral';
  }>;
}

const PREVIEW_SCENARIOS: readonly PreviewScenario[] = [
  {
    id: 'proj-mock-network-500',
    tab: 'Checkout Payment Edge Cases',
    suiteSubtitle: 'Blocked Gate',
    route: 'POST /api/pay',
    viewport: '1366x900',
    score: 34,
    tone: 'blocked',
    statusLabel: 'BLOCKED · 2/2 VERIFIED',
    type: 'Network500 · CRITICAL',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    error: 'HTTP 500 on POST /api/pay triggered after clicking "Complete Checkout"',
    httpLog: 'POST /api/pay -> 500 Internal Server Error (118ms, Content-Type: application/json)',
    selectorDetail: 'getByRole("button", { name: "Complete Checkout" })',
    rootCause: 'Server Exception (95% Confidence)',
    fix: 'Validate billing currency and amountCents before calling payment gateway handler.',
    diffSnippet: `--- a/src/server/payHandler.ts
+++ b/src/server/payHandler.ts
@@ -41,6 +41,9 @@
+  if (!payload?.currency || !Number.isFinite(payload.amountCents)) {
+    return json(400, { error: 'INVALID_BILLING_PAYLOAD' });
+  }`,
    snapshotSummary: {
      domBox: 'button[type="button"] @ (x: 612, y: 428, 184x40px)',
      expected: 'HTTP 200/201 checkout confirmation receipt',
      observed: 'HTTP 500 { error: "GATEWAY_NULL_CURRENCY" }',
      replayRatio: '2 / 2 Isolated Contexts',
    },
    events: [
      {
        seq: '01',
        phase: 'goto',
        detail: 'Navigated to /checkout (DOMContentLoaded)',
        timing: '84ms',
      },
      {
        seq: '02',
        phase: 'fill',
        detail: 'Filled input[aria-label="Billing Email"]',
        timing: '19ms',
      },
      { seq: '03', phase: 'click', detail: 'Clicked button "Complete Checkout"', timing: '12ms' },
      {
        seq: '04',
        phase: 'network',
        detail: 'POST /api/pay returned HTTP 500 Internal Server Error',
        timing: '118ms',
        tone: 'error',
      },
      {
        seq: '05',
        phase: 'replay#1',
        detail: 'Isolated Chromium context #1 reproduced HTTP 500',
        timing: '124ms',
        tone: 'pass',
      },
      {
        seq: '06',
        phase: 'replay#2',
        detail: 'Isolated Chromium context #2 reproduced HTTP 500',
        timing: '119ms',
        tone: 'pass',
      },
    ],
  },
  {
    id: 'proj-mock-console-crash',
    tab: 'Auth & Unhandled Crash Audit',
    suiteSubtitle: 'Blocked Gate',
    route: '/reports/export',
    viewport: '1366x900',
    score: 46,
    tone: 'blocked',
    statusLabel: 'BLOCKED · 2/2 VERIFIED',
    type: 'Console · HIGH',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    error: "Uncaught TypeError: Cannot read properties of undefined (reading 'serializeReport')",
    httpLog: 'GET /api/session -> 401 SessionExpired (empty report fallback dereference)',
    selectorDetail: 'getByRole("button", { name: "Download CSV" })',
    rootCause: 'Runtime Null / Undefined Dereference (94% Confidence)',
    fix: 'Add nullish optional-chaining guard (`report?.serializeReport`) before rendering export action.',
    diffSnippet: `--- a/src/components/ReportExportButton.tsx
+++ b/src/components/ReportExportButton.tsx
@@ -18,3 +18,3 @@
-  const csv = activeReport.serializeReport();
+  const csv = activeReport?.serializeReport?.() ?? '';`,
    snapshotSummary: {
      domBox: 'button#export-csv @ (x: 910, y: 184, 148x36px)',
      expected: 'Graceful redirect to /login on expired session',
      observed: 'Unhandled pageerror TypeError + frozen spinner',
      replayRatio: '2 / 2 Isolated Contexts',
    },
    events: [
      {
        seq: '01',
        phase: 'goto',
        detail: 'Navigated to /reports/export with expired cookie',
        timing: '71ms',
      },
      { seq: '02', phase: 'click', detail: 'Clicked button "Download CSV"', timing: '14ms' },
      {
        seq: '03',
        phase: 'pageerror',
        detail: "TypeError: Cannot read properties of undefined ('serializeReport')",
        timing: '4ms',
        tone: 'error',
      },
      {
        seq: '04',
        phase: 'sourcemap',
        detail: 'Resolved frame -> ReportExportButton.tsx:18:19',
        timing: '9ms',
      },
      {
        seq: '05',
        phase: 'replay#1',
        detail: 'Isolated Chromium context #1 reproduced crash',
        timing: '98ms',
        tone: 'pass',
      },
      {
        seq: '06',
        phase: 'replay#2',
        detail: 'Isolated Chromium context #2 reproduced crash',
        timing: '94ms',
        tone: 'pass',
      },
    ],
  },
  {
    id: 'proj-mock-visual-overlap',
    tab: 'Responsive Layout Shift Audit',
    suiteSubtitle: 'Degraded Layout',
    route: '/pricing',
    viewport: '390x844',
    score: 72,
    tone: 'degraded',
    statusLabel: 'DEGRADED · 390PX OVERLAP',
    type: 'VisualOverlap · HIGH',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    error: '"Start Pro Trial" collides with "Contact Enterprise Sales" at 390x844 viewport.',
    httpLog: 'GET /pricing -> 200 OK (document.fonts.ready settled in 42ms)',
    selectorDetail: 'getByRole("button", { name: "Start Pro Trial" })',
    rootCause: 'Responsive Layout Box Collision (92% Confidence)',
    fix: 'Switch CTA container to `flex-col sm:flex-row gap-3` below 640px breakpoint.',
    diffSnippet: `--- a/src/components/PricingHeroCtas.tsx
+++ b/src/components/PricingHeroCtas.tsx
@@ -12,1 +12,1 @@
-<div className="flex flex-row gap-2">
+<div className="flex flex-col gap-3 sm:flex-row">`,
    snapshotSummary: {
      domBox: 'CTA#1 (x: 16, y: 402, 198x40) overlaps CTA#2 (x: 180, y: 402)',
      expected: '0px bounding-box overlap at 390x844',
      observed: '34px horizontal intersection area detected',
      replayRatio: '2 / 2 Isolated Contexts',
    },
    events: [
      {
        seq: '01',
        phase: 'viewport',
        detail: 'Configured mobile viewport 390x844 (DPR 2)',
        timing: '6ms',
      },
      {
        seq: '02',
        phase: 'fonts',
        detail: 'Awaited document.fonts.ready + animations disabled',
        timing: '42ms',
      },
      {
        seq: '03',
        phase: 'geometry',
        detail: 'Detected 34px bounding-box collision on primary CTAs',
        timing: '11ms',
        tone: 'error',
      },
      {
        seq: '04',
        phase: 'replay#1',
        detail: 'Mobile context #1 confirmed 34px collision',
        timing: '112ms',
        tone: 'pass',
      },
      {
        seq: '05',
        phase: 'replay#2',
        detail: 'Mobile context #2 confirmed 34px collision',
        timing: '109ms',
        tone: 'pass',
      },
    ],
  },
  {
    id: 'proj-mock-healthy-app',
    tab: 'Release Candidate Staging Gate',
    suiteSubtitle: 'Ready to Ship',
    route: '/checkout',
    viewport: '1366x900 + 390x844',
    score: 98,
    tone: 'ready',
    statusLabel: 'READY TO SHIP · 0 DEFECTS',
    type: 'GatePassed · CLEAN',
    badge: 'READY · All Vectors Passed',
    error: 'Zero verified defects across 10 routes, 6 vectors, and desktop/mobile sweeps.',
    httpLog: 'All sampled fetch/XHR & GraphQL payloads returned 2xx with zero ProtocolErrors',
    selectorDetail:
      'Verified 28 interactive ARIA locators across / , /features , /pricing , /checkout',
    rootCause: 'Release Gate Satisfied (98/100 Readiness Score)',
    fix: 'No blocking patch required. Eligible for automatic PR Check Run pass and baseline promotion.',
    diffSnippet: `# No defect patch generated on clean staging run.
# Readiness score 98/100 >= threshold 90.
npx shipgage --url https://staging.app --junit ./shipgage-junit.xml --fail-on-defect`,
    snapshotSummary: {
      domBox: '0 horizontal overflows across 1366x900 & 390x844',
      expected: 'Zero uncaught errors, 5xx failures, or layout collisions',
      observed: '10 routes crawled cleanly; 0 verified defects',
      replayRatio: '2 / 2 Isolated Contexts',
    },
    events: [
      {
        seq: '01',
        phase: 'crawl',
        detail: 'Mapped 28 ARIA nodes at / and discovered 9 internal routes',
        timing: '92ms',
      },
      {
        seq: '02',
        phase: 'protocol',
        detail: 'Inspected fetch/XHR & GraphQL responses (all 2xx clean)',
        timing: '114ms',
      },
      {
        seq: '03',
        phase: 'mobile',
        detail: 'Verified 390x844 responsive geometry across 6 sampled routes',
        timing: '88ms',
        tone: 'pass',
      },
      {
        seq: '04',
        phase: 'verdict',
        detail: 'Readiness Score 98/100 >= 90 threshold (PASSED)',
        timing: '4ms',
        tone: 'pass',
      },
    ],
  },
];

type InspectionTab = 'trace' | 'diff' | 'snapshot';
type EnvironmentSurface = 'local-cli' | 'ci-pr-gate' | 'cloud-runner';

const ENVIRONMENT_SURFACES: ReadonlyArray<{
  id: EnvironmentSurface;
  label: string;
  telemetryNote: string;
}> = [
  {
    id: 'local-cli',
    label: 'Local CLI',
    telemetryNote: `Runs headless Chromium locally via npx ${BRAND.cliBin}; zero inbound firewall exposure.`,
  },
  {
    id: 'ci-pr-gate',
    label: 'CI Pull Request Gate',
    telemetryNote:
      'Posts 2/2 Check Run verdicts and inline diff suggestion blocks directly on PR branches.',
  },
  {
    id: 'cloud-runner',
    label: 'Cloud Runner Dashboard',
    telemetryNote:
      'Executes across stateless Postgres SKIP LOCKED executor pods with R2 presigned replays.',
  },
];

/**
 * Three-pane Live ShipGage Console with Readiness Gauge, scenario selector, and inspector.
 */
export function MissionControlPreview() {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [inspectTab, setInspectTab] = useState<InspectionTab>('trace');
  const [environment, setEnvironment] = useState<EnvironmentSurface>('ci-pr-gate');

  const scenario = PREVIEW_SCENARIOS[selectedIdx];
  const envInfo =
    ENVIRONMENT_SURFACES.find((item) => item.id === environment) ?? ENVIRONMENT_SURFACES[0];

  const INSPECTION_TABS = [
    { id: 'trace', label: 'Failure Trace & Network Log' },
    { id: 'diff', label: 'Suggested Fix Diff' },
    { id: 'snapshot', label: 'Browser Snapshot / Assertion View' },
  ] as const;

  return (
    <div className="rounded-none border border-forge-border bg-forge-surface">
      {/* Top Console Status Bar & Lifecycle Surface Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-4 text-xs">
        <div className="flex items-center gap-2 py-2.5">
          <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-forge-ink">
            Live {BRAND.name} Console · Readiness Gate
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Lifecycle environment surface"
          className="flex flex-wrap items-center gap-5"
        >
          {ENVIRONMENT_SURFACES.map((surface, idx) => {
            const active = surface.id === environment;
            return (
              <button
                key={surface.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setEnvironment(surface.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setEnvironment(
                      ENVIRONMENT_SURFACES[(idx + 1) % ENVIRONMENT_SURFACES.length].id
                    );
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setEnvironment(
                      ENVIRONMENT_SURFACES[
                        (idx - 1 + ENVIRONMENT_SURFACES.length) % ENVIRONMENT_SURFACES.length
                      ].id
                    );
                  }
                }}
                className={`-mb-px border-b-2 py-2.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                {surface.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Three-Pane Simulation Grid */}
      <div className="grid grid-cols-1 divide-y divide-forge-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left Rail: Scenario Readiness Selector */}
        <div className="sticky top-14 z-10 min-w-0 bg-forge-surface lg:static lg:col-span-3 lg:bg-forge-bg">
          <p className="border-b border-forge-border px-3.5 py-2.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
            Readiness Scenarios
          </p>
          <div
            role="tablist"
            aria-label="Sample readiness scenarios"
            className="flex flex-row divide-x divide-forge-border overflow-x-auto lg:flex-col lg:divide-x-0 lg:divide-y"
          >
            {PREVIEW_SCENARIOS.map((item, idx) => {
              const active = idx === selectedIdx;
              const pillText =
                item.tone === 'ready'
                  ? '100'
                  : item.tone === 'degraded'
                    ? '72'
                    : String(item.score);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedIdx(idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      setSelectedIdx((idx + 1) % PREVIEW_SCENARIOS.length);
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setSelectedIdx(
                        (idx - 1 + PREVIEW_SCENARIOS.length) % PREVIEW_SCENARIOS.length
                      );
                    }
                  }}
                  className={`shrink-0 px-3.5 py-3 text-left text-xs transition-colors lg:w-full ${
                    active
                      ? 'bg-forge-elevated font-semibold text-forge-ink'
                      : 'bg-transparent text-forge-muted hover:bg-forge-surface hover:text-forge-ink'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">{item.tab}</span>
                    <span className="tabular-metrics font-mono text-[10px] text-forge-accent">
                      {item.tone === 'ready' ? 'PASS' : `${pillText}/100`}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-forge-muted">
                    {item.suiteSubtitle} · {item.route}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Center Pane: Readiness Gauge & Chronological Execution Stream */}
        <div className="min-w-0 lg:col-span-4" aria-live="polite">
          <ReadinessGauge
            score={scenario.score}
            tone={scenario.tone}
            statusLabel={scenario.statusLabel}
          />

          <div className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-forge-border pb-2.5">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                <Terminal className="h-3.5 w-3.5 text-forge-accent" aria-hidden="true" />
                <span>Execution Signal Stream</span>
              </div>
              <StatusBadge tone={scenario.tone} label={scenario.badge} />
            </div>

            <ol className="divide-y divide-forge-border border-y border-forge-border font-mono text-[11px]">
              {scenario.events.map((evt) => (
                <li
                  key={evt.seq}
                  className={`flex items-start justify-between gap-2 py-2 ${
                    evt.tone === 'error'
                      ? 'text-rose-800 dark:text-rose-200'
                      : evt.tone === 'pass'
                        ? 'text-emerald-800 dark:text-emerald-200'
                        : 'text-forge-ink'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="tabular-metrics shrink-0 text-forge-muted">{evt.seq}</span>
                    <span className="shrink-0 uppercase text-forge-accent">{evt.phase}</span>
                    <span className="break-words">{evt.detail}</span>
                  </div>
                  <span className="tabular-metrics shrink-0 text-forge-muted">{evt.timing}</span>
                </li>
              ))}
            </ol>

            <p className="mt-3 pt-1 font-mono text-[11px] text-forge-muted">
              <strong className="text-forge-ink">{envInfo.label}:</strong> {envInfo.telemetryNote}
            </p>
          </div>
        </div>

        {/* Right Pane: Artifact Inspector */}
        <div className="flex min-w-0 flex-col justify-between p-4 lg:col-span-5">
          <div>
            <div className="mb-3 border-b border-forge-border">
              <div
                role="tablist"
                aria-label="Artifact inspection tabs"
                className="flex flex-nowrap items-center gap-3.5 overflow-x-auto"
              >
                {INSPECTION_TABS.map((t, idx) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={inspectTab === t.id}
                    onClick={() => setInspectTab(t.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        setInspectTab(INSPECTION_TABS[(idx + 1) % INSPECTION_TABS.length].id);
                      } else if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        setInspectTab(
                          INSPECTION_TABS[
                            (idx - 1 + INSPECTION_TABS.length) % INSPECTION_TABS.length
                          ].id
                        );
                      }
                    }}
                    className={`-mb-px inline-flex h-8 shrink-0 items-center whitespace-nowrap border-b-2 text-[11px] font-medium transition-colors ${
                      inspectTab === t.id
                        ? 'border-forge-accent text-forge-ink'
                        : 'border-transparent text-forge-muted hover:text-forge-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {inspectTab === 'trace' && (
              <div className="space-y-3 text-xs">
                <div
                  className={`border-b pb-2.5 font-medium ${
                    scenario.tone === 'ready'
                      ? 'border-emerald-700/35 text-emerald-800 dark:text-emerald-200'
                      : 'border-rose-700/35 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  <p>{scenario.error}</p>
                  <p className="mt-1 font-mono text-[11px] text-forge-ink">{scenario.rootCause}</p>
                </div>
                <dl className="divide-y divide-forge-border border-b border-forge-border font-mono text-[11px]">
                  <div className="py-2">
                    <dt className="text-forge-muted">Network / Runtime Log</dt>
                    <dd className="mt-0.5 break-all text-forge-ink">{scenario.httpLog}</dd>
                  </div>
                  <div className="py-2">
                    <dt className="text-forge-muted">Target Locator</dt>
                    <dd className="mt-0.5 break-all text-forge-accent">
                      {scenario.selectorDetail}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {inspectTab === 'diff' && (
              <div className="space-y-2.5 text-xs">
                <div className="border-b border-forge-border pb-2.5">
                  <p className="font-semibold text-forge-ink">{scenario.rootCause}</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-forge-muted">
                    {scenario.fix}
                  </p>
                </div>
                <CodeBlock
                  code={scenario.diffSnippet}
                  language={scenario.tone === 'ready' ? 'bash' : 'diff'}
                  title={scenario.tone === 'ready' ? 'ci-gate.sh' : 'proposed.patch'}
                  showLineNumbers={false}
                />
              </div>
            )}

            {inspectTab === 'snapshot' && (
              <div className="space-y-2.5 text-xs">
                <dl className="divide-y divide-forge-border border-y border-forge-border font-mono text-[11px]">
                  <div className="py-2">
                    <dt className="text-forge-muted">
                      Verified Viewport Box ({scenario.viewport})
                    </dt>
                    <dd className="mt-0.5 text-forge-ink">{scenario.snapshotSummary.domBox}</dd>
                  </div>
                  <div className="py-2">
                    <dt className="text-forge-muted">Expected Assertion</dt>
                    <dd className="mt-0.5 text-emerald-700 dark:text-emerald-300">
                      {scenario.snapshotSummary.expected}
                    </dd>
                  </div>
                  <div className="py-2">
                    <dt className="text-forge-muted">Observed Gate State</dt>
                    <dd
                      className={`mt-0.5 ${
                        scenario.tone === 'ready'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {scenario.snapshotSummary.observed}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-forge-muted">Replay Isolation</dt>
                    <dd className="tabular-metrics text-forge-ink">
                      {scenario.snapshotSummary.replayRatio}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-forge-border pt-3.5">
            <span className="text-[11px] text-forge-muted">
              Open live DOM boxes &amp; trace scrubber
            </span>
            <button
              type="button"
              onClick={() => navigate(`/dashboard?scenario=${scenario.id}`)}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-none bg-forge-accent px-3.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>Run in Workbench</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
