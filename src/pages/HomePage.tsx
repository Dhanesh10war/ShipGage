import { useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { HeroQuickstartBar } from '../components/marketing/HeroQuickstartBar';
import { HeroVectorField, type ProbeMode } from '../components/marketing/HeroVectorField';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { MissionControlPreview } from '../components/marketing/MissionControlPreview';
import { TrustBoundaryDiagram } from '../components/marketing/TrustBoundaryDiagram';
import { WorkflowComparisonTimeline } from '../components/marketing/WorkflowComparisonTimeline';
import { BRAND } from '../config/brand';

interface HomePageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const INTEGRATIONS = [
  'Playwright Chromium',
  'GitHub PR Check Runs',
  'Linear GraphQL Issues',
  'Slack Alerts',
  'Supabase RLS',
  'Cloudflare R2 Traces',
] as const;

const PROBE_PILLS: ReadonlyArray<{ id: ProbeMode; label: string; hint: string }> = [
  { id: 'parallel', label: 'Parallel Suites', hint: 'Synchronized lanes' },
  { id: 'gauge', label: 'Readiness Gauge', hint: 'Arc calibration' },
  { id: 'sandbox', label: 'Sandboxed Runners', hint: 'Containment perimeter' },
];

export function HomePage({ theme, onToggleTheme }: HomePageProps) {
  const [probeMode, setProbeMode] = useState<ProbeMode>('drift');
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const handleHeroPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    pointerRef.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      active: true,
    };
  };

  const handleHeroPointerLeave = () => {
    pointerRef.current.active = false;
  };

  return (
    <MarketingLayout currentPath="/" theme={theme} onToggleTheme={onToggleTheme}>
      {/* Hero Section with Calibrated Telemetry Grid, Vector Field & Quickstart */}
      <section
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        className="instrument-grid relative overflow-hidden border-b border-forge-border px-4 pb-14 pt-12 sm:px-6 lg:pb-16 lg:pt-14"
      >
        <HeroVectorField probeMode={probeMode} pointerRef={pointerRef} />

        <div className="relative z-10 mx-auto max-w-7xl space-y-12">
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="min-w-0 lg:col-span-7">
              <div className="ledger-kicker border-b border-forge-border pb-2.5">
                <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
                <span>Release Readiness &amp; Browser Gate · Engineering Teams</span>
              </div>

              <h1 className="type-hero mt-5">
                Catch real staging bugs before merge. Export verified{' '}
                <code className="border-b border-forge-accent/50 pb-0.5 font-mono text-[0.76em] tracking-[-0.03em] text-forge-accent">
                  .spec.ts
                </code>{' '}
                tests.
              </h1>

              <p className="type-lead mt-4">
                {BRAND.name} crawls staging deployments via ARIA accessibility trees, confirms every
                failure across two isolated Chromium contexts, and compiles deterministic
                regressions before production ships.
              </p>

              <dl className="mt-6 grid grid-cols-1 divide-y divide-forge-border border-y border-forge-border text-xs sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <div className="py-3.5 sm:pr-5">
                  <dt className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-forge-accent">
                    Why It Matters
                  </dt>
                  <dd className="mt-1 leading-relaxed text-forge-ink">
                    Cuts CI noise by replaying candidate failures 2/2 with source-mapped diffs
                    before failing a pull request check.
                  </dd>
                </div>
                <div className="py-3.5 sm:pl-5">
                  <dt className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-forge-accent">
                    What To Do Next
                  </dt>
                  <dd className="mt-1 leading-relaxed text-forge-ink">
                    Inspect a failing staging fixture in the interactive console below or run{' '}
                    <code className="font-mono">npx {BRAND.cliBin}</code> locally.
                  </dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <AppLink
                  to="/dashboard"
                  className="btn-press inline-flex h-11 items-center gap-2 rounded-[3px] bg-forge-accent px-6 text-sm font-semibold text-white hover:brightness-110"
                >
                  <span>Start Free Sandbox</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </AppLink>
                <AppLink
                  to="/docs"
                  className="btn-press inline-flex h-11 items-center gap-2 rounded-[3px] border border-forge-border bg-forge-surface px-5 text-sm font-medium text-forge-ink hover:border-forge-accent"
                >
                  <span>Read Docs</span>
                </AppLink>
              </div>

              <p className="mt-3.5 font-mono text-[11px] text-forge-muted">
                Starter Sandbox: $0/mo, 150 runs across 1366x900 desktop &amp; 390x844 mobile. No
                card required.
              </p>
            </div>

            <div className="min-w-0 space-y-4 lg:col-span-5">
              <div className="flex items-center justify-between gap-2 border-b border-forge-border pb-2.5">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-forge-muted">
                  Next Step in CI or Terminal
                </span>
                <span className="font-mono text-[11px] text-forge-muted">Zero-config CLI</span>
              </div>
              <HeroQuickstartBar />

              <div className="pt-1">
                <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.12em] text-forge-muted">
                  Inspect canvas telemetry formations
                </p>
                <div
                  className="grid grid-cols-1 divide-y divide-forge-border rounded-[3px] border border-forge-border bg-forge-surface sm:grid-cols-3 sm:divide-x sm:divide-y-0"
                  role="group"
                  aria-label="Inspect autonomous probe modes"
                >
                  {PROBE_PILLS.map((pill) => {
                    const active = probeMode === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={active}
                        onMouseEnter={() => setProbeMode(pill.id)}
                        onMouseLeave={() => setProbeMode('drift')}
                        onFocus={() => setProbeMode(pill.id)}
                        onBlur={() => setProbeMode('drift')}
                        onClick={() =>
                          setProbeMode((prev) => (prev === pill.id ? 'drift' : pill.id))
                        }
                        className={`px-3 py-2.5 text-left transition-colors ${
                          active
                            ? 'bg-forge-elevated text-forge-ink'
                            : 'bg-transparent text-forge-muted hover:bg-forge-bg hover:text-forge-ink'
                        }`}
                      >
                        <span className="block text-xs font-medium text-forge-ink">
                          {pill.label}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-forge-muted">
                          {pill.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive 3-Pane Live ShipGage Console */}
          <div className="scroll-stage space-y-3 pt-2">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-forge-accent">
                  Interactive Product Proof
                </p>
                <h2 className="mt-1 font-display text-lg font-semibold tracking-tight text-forge-ink sm:text-xl">
                  Inspect deterministic readiness gauges, replay traces, and suggested diffs
                </h2>
              </div>
              <p className="font-mono text-[11px] text-forge-muted">
                Switch scenarios (Blocked, Degraded, Ready) or inspector tabs below
              </p>
            </div>
            <MissionControlPreview />
          </div>
        </div>
      </section>

      {/* Supported Ecosystem Ledger Band */}
      <section
        aria-label="Supported integrations"
        className="border-b border-forge-border bg-forge-surface"
      >
        <div className="mx-auto grid max-w-7xl grid-cols-1 divide-y divide-forge-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <div className="flex items-center px-4 py-4 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-muted sm:px-6 lg:col-span-3">
            Production CI &amp; Stack
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-forge-border sm:grid-cols-3 md:grid-cols-6 md:divide-y-0 lg:col-span-9">
            {INTEGRATIONS.map((name) => (
              <span
                key={name}
                className="flex items-center justify-center px-3 py-4 text-center font-mono text-xs text-forge-ink/90"
              >
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Asymmetric Workflow Comparison + Capability Architecture */}
      <section className="scroll-stage px-4 py-20 sm:px-6 lg:py-24">
        <div className="mx-auto max-w-7xl space-y-20">
          <WorkflowComparisonTimeline />

          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                Verification Discipline
              </p>
              <h2 className="type-h2 mt-2">Engineered to filter out one-off test flakiness</h2>
              <p className="mt-3 text-sm leading-relaxed text-forge-muted">
                Engineering teams mute flaky QA alerts within a week. {BRAND.name} refuses to raise
                a blocking issue unless two fresh, isolated browser contexts reproduce the identical
                failure signature.
              </p>
              <div className="mt-5">
                <AppLink
                  to="/platform"
                  className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-forge-accent hover:underline"
                >
                  <span>Explore Platform Scoring Engine</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </AppLink>
              </div>
            </div>

            <div className="lg:col-span-7">
              <div className="divide-y divide-forge-border border-y border-forge-border">
                <div className="grid grid-cols-1 gap-2 py-5 sm:grid-cols-12 sm:gap-4">
                  <div className="tabular-metrics font-mono text-xl font-semibold text-forge-accent sm:col-span-2">
                    01
                  </div>
                  <div className="sm:col-span-10">
                    <h3 className="text-sm font-semibold text-forge-ink">
                      Isolated 2/2 Replay Gate
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                      Transient timeouts and one-off glitches are quarantined automatically. Only
                      defects confirmed in two isolated replays become blocking findings.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 py-5 sm:grid-cols-12 sm:gap-4">
                  <div className="tabular-metrics font-mono text-xl font-semibold text-forge-accent sm:col-span-2">
                    02
                  </div>
                  <div className="sm:col-span-10">
                    <h3 className="text-sm font-semibold text-forge-ink">
                      Root-Cause Forensics &amp; Pixel Heatmaps
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                      Every verified defect includes suspected root cause, confidence score,
                      suggested patch diff, before/after screenshots, pixel regression diffing, and
                      Playwright <code className="font-mono">trace.zip</code>.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 py-5 sm:grid-cols-12 sm:gap-4">
                  <div className="tabular-metrics font-mono text-xl font-semibold text-forge-accent sm:col-span-2">
                    03
                  </div>
                  <div className="sm:col-span-10">
                    <h3 className="text-sm font-semibold text-forge-ink">
                      Self-Healing <code className="font-mono">.spec.ts</code> Output
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                      Generates editable ARIA-first Playwright tests with optional resilient
                      fallback locators and <code className="font-mono">test.step()</code> blocks
                      ready for version control.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Trust & Security Boundary Explorer */}
      <section className="border-y border-forge-border bg-forge-surface px-4 py-20 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
                Architecture &amp; Trust Boundaries
              </p>
              <h2 className="type-h2 mt-2">
                Inspect what runs locally, what runs isolated, and what requires approval
              </h2>
            </div>
            <AppLink
              to="/security"
              className="font-mono text-xs font-medium text-forge-accent hover:underline"
            >
              Read Full Security Architecture -&gt;
            </AppLink>
          </div>

          <TrustBoundaryDiagram />
        </div>
      </section>

      {/* Pipeline Specification Table */}
      <section className="border-b border-forge-border px-4 py-20 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
              Execution Sequence
            </p>
            <h2 className="type-h2 mt-2">
              From preview deployment URL to PR regression test in three stages
            </h2>
          </div>

          <div className="mt-8 overflow-x-auto border-y border-forge-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-forge-border font-mono text-[11px] uppercase tracking-[0.12em] text-forge-muted">
                <tr>
                  <th className="py-3 pr-4">Stage</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="py-3 pl-4">Safety &amp; Verification Contract</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-forge-border">
                <tr>
                  <td className="whitespace-nowrap py-4 pr-4 font-mono font-semibold text-forge-accent">
                    01 · CRAWL
                  </td>
                  <td className="px-4 py-4 font-semibold text-forge-ink">
                    Configure Staging URL &amp; Auth Vault
                  </td>
                  <td className="py-4 pl-4 text-forge-muted">
                    Allowlist staging domains, optionally attach AES-GCM-256 encrypted cookies or
                    TOTP 2FA seeds, and block destructive clicks.
                  </td>
                </tr>
                <tr>
                  <td className="whitespace-nowrap py-4 pr-4 font-mono font-semibold text-forge-accent">
                    02 · VERIFY 2/2
                  </td>
                  <td className="px-4 py-4 font-semibold text-forge-ink">
                    Inspect Timeline, Video &amp; Root Cause
                  </td>
                  <td className="py-4 pl-4 text-forge-muted">
                    Scrub every step before/after screenshot, flag 390px mobile overlaps, inspect
                    HTTP 500 or GraphQL 200 error payloads, and verify 2/2 determinism.
                  </td>
                </tr>
                <tr>
                  <td className="whitespace-nowrap py-4 pr-4 font-mono font-semibold text-forge-accent">
                    03 · SHIP
                  </td>
                  <td className="px-4 py-4 font-semibold text-forge-ink">
                    Export .spec.ts, JUnit XML or Fix PRs
                  </td>
                  <td className="py-4 pl-4 text-forge-muted">
                    Re-run the synthesized test live against staging, open a GitHub or Linear issue,
                    or gate CI via <code className="font-mono">npx {BRAND.cliBin}</code>.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Conversion Band */}
      <section className="px-4 py-20 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 border-t-2 border-forge-ink pt-10 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Ready When You Push
            </p>
            <h2 className="type-h2 mt-2">Launch your first replay-verified audit</h2>
            <p className="mt-1.5 max-w-xl text-sm text-forge-muted">
              Run interactive bug scenarios in the browser sandbox or inspect deployment and VPC
              runner pricing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-11 items-center gap-2 rounded-[3px] bg-forge-accent px-6 text-sm font-semibold text-white hover:brightness-110"
            >
              <span>Start Free Sandbox</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </AppLink>
            <AppLink
              to="/pricing"
              className="btn-press inline-flex h-11 items-center rounded-[3px] border border-forge-border bg-forge-surface px-5 text-sm font-medium text-forge-ink hover:border-forge-accent"
            >
              View Pricing
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
