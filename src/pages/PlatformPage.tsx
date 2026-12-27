import { useState } from 'react';
import { ArrowRight, Lock, Terminal } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import {
  CodeBlock,
  DataTable,
  ReadinessGauge,
  StatusBadge,
  type DataTableColumn,
} from '../components/ui';
import { BRAND } from '../config/brand';

interface PlatformPageProps {
  currentPath?: '/platform' | '/features';
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const TRACE_STAGES = [
  {
    code: '00 · DISCOVER',
    title: 'Discovery Context',
    readout: 'HTTP 500 POST /api/pay',
    tone: 'text-rose-700 dark:text-rose-300',
  },
  {
    code: '01 · REPLAY #1',
    title: 'Isolated Context A',
    readout: 'Reproduced (118ms)',
    tone: 'text-emerald-800 dark:text-emerald-300',
  },
  {
    code: '02 · REPLAY #2',
    title: 'Isolated Context B',
    readout: 'Reproduced (124ms)',
    tone: 'text-emerald-800 dark:text-emerald-300',
  },
  {
    code: '03 · VERDICT',
    title: 'Gate Promotion',
    readout: 'VERIFIED_DEFECT -> .spec.ts',
    tone: 'text-forge-accent',
  },
] as const;

interface VectorSpecRow {
  vector: string;
  severityWeight: number;
  signal: string;
  output: string;
}

const VECTOR_SPEC: readonly VectorSpecRow[] = [
  {
    vector: 'ConsoleCrash',
    severityWeight: 20,
    signal: 'Uncaught pageerror / unhandled rejection',
    output: 'Resolved TypeScript frame via source maps',
  },
  {
    vector: 'Network500',
    severityWeight: 35,
    signal: 'HTTP 4xx/5xx fetch & XHR payloads',
    output: 'Scrubbed request method, URL template, status',
  },
  {
    vector: 'ProtocolError',
    severityWeight: 25,
    signal: 'GraphQL / tRPC non-empty errors inside HTTP 200',
    output: 'Operation name, path, code, partial-data flag',
  },
  {
    vector: 'VisualOverlap',
    severityWeight: 20,
    signal: 'Interactive bounding-box intersection & SSIM diff',
    output: 'RGBA pixel heatmap across 1366px & 390px',
  },
  {
    vector: 'DeadEnd',
    severityWeight: 10,
    signal: 'Interactive CTA producing zero DOM mutation or navigation',
    output: 'Step checkpoint & DOM stall capture',
  },
  {
    vector: 'A11yViolation',
    severityWeight: 10,
    signal: 'CDP Accessibility.getFullAXTree + pierced shadow DOM',
    output: 'Missing accessible name & iframe frameLocator path',
  },
];

const VECTOR_COLUMNS: ReadonlyArray<DataTableColumn<VectorSpecRow>> = [
  {
    key: 'vector',
    label: 'Vector',
    sortable: true,
    render: (row) => (
      <span className="font-mono font-semibold text-forge-accent">{row.vector}</span>
    ),
  },
  {
    key: 'severityWeight',
    label: 'Score Weight',
    align: 'right',
    sortable: true,
    sortValue: (row) => row.severityWeight,
    render: (row) => <span className="font-mono text-forge-ink">-{row.severityWeight} pts</span>,
  },
  {
    key: 'signal',
    label: 'Captured Signal',
    sortable: true,
    render: (row) => <span className="text-forge-ink">{row.signal}</span>,
  },
  {
    key: 'output',
    label: 'Diagnostic Output',
    render: (row) => <span className="text-forge-muted">{row.output}</span>,
  },
];

const PLAYWRIGHT_EXAMPLE = `import { test, expect } from '@playwright/test';

// Root Cause (95%): Unhandled server exception on POST /api/pay
test('reproduces verified checkout regression', async ({ page }) => {
  await page.goto('https://staging.example.dev/checkout');
  await page.getByLabel('Billing Email').fill('qaforge@example.com');
  await resolveResilient(page, [
    () => page.getByRole('button', { name: 'Complete Checkout' }),
    () => page.getByTestId('checkout-submit'),
  ]).click();
});`;

const SCORING_PROFILES = [
  {
    id: 'clean',
    label: '0 Verified Defects',
    score: 100,
    tone: 'ready' as const,
    statusLabel: 'READY TO SHIP',
    summary: 'All routes crawled with zero 2/2 defects across 1366x900 and 390x844.',
  },
  {
    id: 'degraded',
    label: '1x A11y + 1x DeadEnd',
    score: 80,
    tone: 'degraded' as const,
    statusLabel: 'DEGRADED · BELOW GATE',
    summary: 'Two medium-weight UI vectors confirmed (-20 pts). Below 90-point merge threshold.',
  },
  {
    id: 'blocked',
    label: '1x Network500 + 1x Crash',
    score: 45,
    tone: 'blocked' as const,
    statusLabel: 'BLOCKED · CRITICAL',
    summary: 'Checkout HTTP 500 (-35) plus unhandled TypeError (-20). CI Check Run blocks merge.',
  },
] as const;

export function PlatformPage({
  currentPath = '/platform',
  theme,
  onToggleTheme,
}: PlatformPageProps) {
  const [profileId, setProfileId] = useState<'clean' | 'degraded' | 'blocked'>('clean');
  const activeProfile = SCORING_PROFILES.find((p) => p.id === profileId) ?? SCORING_PROFILES[0];

  return (
    <MarketingLayout currentPath={currentPath} theme={theme} onToggleTheme={onToggleTheme}>
      {/* Page Intro */}
      <section className="instrument-grid border-b border-forge-border px-4 py-12 sm:px-6 lg:py-16">
        <div className="mx-auto max-w-7xl">
          <div className="ledger-kicker border-b border-forge-border pb-2.5">
            <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
            <span>Engine Architecture · Verified Browser Telemetry</span>
          </div>
          <h1 className="type-hero mt-6 max-w-4xl">
            Every defect reproduced twice before alerting your engineering team
          </h1>
          <p className="type-lead mt-4">
            Designed to keep CI noise near zero. Explore how {BRAND.name} combines graph
            exploration, isolated 2/2 replay proof, readiness scoring, root-cause forensics, and
            semantic Playwright export.
          </p>
        </div>
      </section>

      {/* Section 01: Replay Gate & Scoring Simulator */}
      <section className="border-b border-forge-border px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-7xl space-y-10">
          <div className="grid grid-cols-1 items-end gap-6 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                01 · Signal Discipline
              </p>
              <h2 className="type-h2 mt-2">Deterministic 2/2 Replay Verification Gate</h2>
            </div>
            <p className="text-sm leading-relaxed text-forge-muted lg:col-span-6">
              Standard test crawlers page engineers for transient network hiccups or race
              conditions. When {BRAND.name} detects a candidate defect during exploration, it
              replays the exact minimal reproduction sequence across two fresh, isolated Chromium
              contexts.
            </p>
          </div>

          <div className="grid grid-cols-1 divide-y divide-forge-border border-y border-forge-border bg-forge-surface sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
            {TRACE_STAGES.map((stage) => (
              <div key={stage.code} className="p-5">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-forge-muted">
                  {stage.code}
                </p>
                <p className="mt-1.5 text-sm font-semibold text-forge-ink">{stage.title}</p>
                <p className={`tabular-metrics mt-3 font-mono text-xs font-medium ${stage.tone}`}>
                  {stage.readout}
                </p>
              </div>
            ))}
          </div>

          {/* Interactive Gate Threshold Calibration Panel */}
          <div className="panel-surface grid grid-cols-1 divide-y divide-forge-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className="p-5 lg:col-span-5">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
                Release Gate Scoring Model
              </p>
              <p className="mt-2 text-xs leading-relaxed text-forge-muted">
                Every audit starts at <code className="font-mono text-forge-ink">100</code> points
                and deducts only for 2/2 confirmed defects weighted by runtime severity. Single
                unconfirmed glitches stay in <code className="font-mono">INTERMITTENT_WARNING</code>
                .
              </p>
              <div
                role="tablist"
                aria-label="Readiness gate sample profiles"
                className="mt-4 flex flex-wrap gap-2"
              >
                {SCORING_PROFILES.map((prof) => {
                  const active = prof.id === activeProfile.id;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setProfileId(prof.id)}
                      className={`rounded-[3px] border px-3 py-1.5 font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-forge-accent bg-forge-elevated text-forge-ink'
                          : 'border-forge-border bg-forge-bg text-forge-muted hover:text-forge-ink'
                      }`}
                    >
                      {prof.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7" aria-live="polite">
              <ReadinessGauge
                score={activeProfile.score}
                tone={activeProfile.tone}
                statusLabel={activeProfile.statusLabel}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                <span className="text-forge-secondary">{activeProfile.summary}</span>
                <StatusBadge
                  tone={activeProfile.tone}
                  label={activeProfile.score >= 90 ? 'ALLOW MERGE' : 'HOLD RELEASE'}
                />
              </div>
            </div>
          </div>

          <dl className="grid grid-cols-1 divide-y divide-forge-border border-b border-forge-border text-xs md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="py-4 md:pr-6">
              <dt className="font-mono font-semibold text-forge-accent">01 · DETERMINISM</dt>
              <dd className="mt-1.5 text-forge-ink">
                Promotes to VERIFIED_DEFECT only on 2/2 isolated reproduction
              </dd>
            </div>
            <div className="py-4 md:px-6">
              <dt className="font-mono font-semibold text-forge-accent">02 · QUARANTINE</dt>
              <dd className="mt-1.5 text-forge-ink">
                Isolates non-deterministic noise as INTERMITTENT_WARNING
              </dd>
            </div>
            <div className="py-4 md:pl-6">
              <dt className="font-mono font-semibold text-forge-accent">03 · GUARDRAILS</dt>
              <dd className="mt-1.5 text-forge-ink">
                Blocks destructive actions (Delete, Drop, Billing) by default
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Section 02: 6-Vector Matrix with Sortable/Filterable Table */}
      <section className="border-b border-forge-border bg-forge-surface px-4 py-16 sm:px-6">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              02 · 6-Vector Forensics
            </p>
            <h2 className="type-h2 mt-2">
              Root-Cause Diagnostics, Mobile Overlaps &amp; Trace Artifacts
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Every audit checks 6 distinct runtime defect vectors across desktop (1366px) and
              mobile (390px) viewports, exporting WebM video, RGBA heatmaps, and Playwright{' '}
              <code className="font-mono">trace.zip</code> bundles.
            </p>
            <dl className="mt-6 divide-y divide-forge-border border-y border-forge-border font-mono text-[11px]">
              <div className="flex justify-between py-2.5">
                <dt className="text-forge-muted">Viewports</dt>
                <dd className="tabular-metrics text-forge-ink">390x844 + 1366x900</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-forge-muted">Visual Diff</dt>
                <dd className="text-forge-ink">RGBA Heatmap + SSIM</dd>
              </div>
              <div className="flex justify-between py-2.5">
                <dt className="text-forge-muted">Artifact Bundle</dt>
                <dd className="text-forge-ink">WebM + trace.zip</dd>
              </div>
            </dl>
          </div>

          <div className="lg:col-span-8">
            <DataTable
              rows={VECTOR_SPEC}
              columns={VECTOR_COLUMNS}
              getRowKey={(r) => r.vector}
              caption="6 Runtime Defect Vectors"
              filterPlaceholder="Filter vectors..."
            />
          </div>
        </div>
      </section>

      {/* Section 03: Self-Healing .spec.ts & Edge Security Spec */}
      <section className="px-4 py-16 sm:px-6">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-start gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              03 · Developer Workflow &amp; Security
            </p>
            <h2 className="type-h2 mt-2">
              Self-Healing Playwright Specs &amp; Private-VPC Execution
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Verified findings compile into standard{' '}
              <code className="font-mono">@playwright/test</code> specs targeting semantic ARIA
              roles, with optional <code className="font-mono">resolveResilient()</code> fallback
              locators and <code className="font-mono">test.step()</code> structure.
            </p>
            <div className="mt-6 divide-y divide-forge-border border-y border-forge-border text-xs">
              <div className="flex items-center gap-3 py-3.5 text-forge-ink">
                <Lock className="h-4 w-4 shrink-0 text-forge-accent" aria-hidden="true" />
                <span>AES-GCM-256 Cookie &amp; TOTP 2FA Vault</span>
              </div>
              <div className="flex items-center gap-3 py-3.5 text-forge-ink">
                <Terminal className="h-4 w-4 shrink-0 text-forge-accent" aria-hidden="true" />
                <span>SSRF &amp; Private-IP DNS Rebinding Guard</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <CodeBlock
              code={PLAYWRIGHT_EXAMPLE}
              language="typescript"
              title="regression-checkout.spec.ts"
            />
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="px-4 py-16 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 border-t-2 border-forge-ink pt-10 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Browser Sandbox Ready
            </p>
            <h2 className="type-h2 mt-2">Inspect a live regression trace in your browser</h2>
            <p className="mt-1.5 text-sm text-forge-muted">
              No setup required for interactive sandbox scenarios, or read the CLI quickstart guide.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-11 items-center gap-2 rounded-[3px] bg-forge-accent px-6 text-sm font-semibold text-white hover:brightness-110"
            >
              <span>Open Sandbox Workbench</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </AppLink>
            <AppLink
              to="/docs"
              className="btn-press inline-flex h-11 items-center rounded-[3px] border border-forge-border bg-forge-surface px-5 text-sm font-medium text-forge-ink hover:border-forge-accent"
            >
              Read Quickstart
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
