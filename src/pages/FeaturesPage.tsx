import { ArrowRight, Code2, Lock, Terminal } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { BRAND } from '../config/brand';

interface FeaturesPageProps {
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

const VECTOR_SPEC = [
  {
    vector: 'ConsoleCrash',
    signal: 'Uncaught pageerror / unhandled rejection',
    output: 'Resolved TypeScript frame via source maps',
  },
  {
    vector: 'Network500',
    signal: 'HTTP 4xx/5xx fetch & XHR payloads',
    output: 'Scrubbed request method, URL template, status',
  },
  {
    vector: 'ProtocolError',
    signal: 'GraphQL / tRPC non-empty errors inside HTTP 200',
    output: 'Operation name, path, code, partial-data flag',
  },
  {
    vector: 'VisualOverlap',
    signal: 'Interactive bounding-box intersection & SSIM diff',
    output: 'RGBA pixel heatmap across 1366px & 390px',
  },
  {
    vector: 'DeadEnd',
    signal: 'Interactive CTA producing zero DOM mutation/navigation',
    output: 'Step checkpoint & DOM stall capture',
  },
  {
    vector: 'A11yViolation',
    signal: 'CDP Accessibility.getFullAXTree + pierced shadow DOM',
    output: 'Missing accessible name & iframe frameLocator path',
  },
] as const;

export function FeaturesPage({ theme, onToggleTheme }: FeaturesPageProps) {
  return (
    <MarketingLayout currentPath="/features" theme={theme} onToggleTheme={onToggleTheme}>
      {/* Page Monograph Intro */}
      <section className="border-b border-forge-border px-4 py-10 sm:px-6 lg:py-12">
        <div className="mx-auto max-w-6xl">
          <div className="ledger-kicker border-b border-forge-border pb-2.5">
            <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
            <span>Engine Architecture · Verified Browser Telemetry</span>
          </div>
          <h1 className="mt-6 max-w-4xl font-display text-4xl font-semibold tracking-[-0.025em] text-forge-ink sm:text-5xl lg:leading-[1.06]">
            Every defect reproduced twice before alerting your engineering team
          </h1>
          <p className="mt-4 max-w-[58ch] text-base leading-relaxed text-forge-muted">
            Designed to keep CI noise near zero. Explore how {BRAND.name} combines graph
            exploration, isolated 2/2 replay proof, root-cause diagnostics, and semantic Playwright
            code export.
          </p>
        </div>
      </section>

      {/* Section 01: Horizontal Trace Tape & Open Contract */}
      <section className="border-b border-forge-border px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-6xl space-y-10">
          <div className="grid grid-cols-1 items-end gap-6 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                01 · Signal Discipline
              </p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-forge-ink">
                Deterministic 2/2 Replay Verification Gate
              </h2>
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

      {/* Section 02: Editorial 4/8 Manifesto + 6-Vector Matrix */}
      <section className="border-b border-forge-border bg-forge-surface px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              02 · 6-Vector Forensics
            </p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-forge-ink">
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
            <div className="overflow-x-auto border-y border-forge-border bg-forge-bg">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-forge-border px-4 py-2.5 font-mono text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-forge-ink">
                  Root-Cause Forensics Record
                </span>
                <span className="text-forge-muted">6 Runtime Vectors · Replay-Verified</span>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-forge-border font-mono text-[10px] uppercase tracking-wider text-forge-muted">
                  <tr>
                    <th className="px-4 py-3">Vector</th>
                    <th className="px-4 py-3">Captured Signal</th>
                    <th className="px-4 py-3">Diagnostic Output</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-forge-border">
                  {VECTOR_SPEC.map((item) => (
                    <tr key={item.vector}>
                      <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-forge-accent">
                        {item.vector}
                      </td>
                      <td className="px-4 py-3 text-forge-ink">{item.signal}</td>
                      <td className="px-4 py-3 text-forge-muted">{item.output}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Section 03: Self-Healing .spec.ts & Edge Security Spec */}
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-10 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              03 · Developer Workflow &amp; Security
            </p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-forge-ink">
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
                <Lock className="h-4 w-4 shrink-0 text-forge-accent" />
                <span>AES-GCM-256 Cookie &amp; TOTP 2FA Vault</span>
              </div>
              <div className="flex items-center gap-3 py-3.5 text-forge-ink">
                <Terminal className="h-4 w-4 shrink-0 text-forge-accent" />
                <span>SSRF &amp; Private-IP DNS Rebinding Guard</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="border border-forge-border">
              <div className="flex items-center justify-between border-b border-forge-border bg-forge-surface px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono text-forge-ink">
                  <Code2 className="h-3.5 w-3.5 text-forge-accent" />
                  regression-checkout.spec.ts
                </span>
                <span className="font-mono text-[10px] text-forge-muted">
                  JUnit XML · GitHub PR Checks
                </span>
              </div>
              <pre className="code-surface overflow-x-auto p-5 font-mono text-[11px] leading-relaxed text-slate-200">
                {`import { test, expect } from '@playwright/test';

// Root Cause (95%): Unhandled server exception on POST /api/pay
test('reproduces verified checkout regression', async ({ page }) => {
  await page.goto('https://staging.example.dev/checkout');
  await page.getByLabel('Billing Email').fill('qaforge@example.com');
  await resolveResilient(page, [
    () => page.getByRole('button', { name: 'Complete Checkout' }),
    () => page.getByTestId('checkout-submit'),
  ]).click();
});`}
              </pre>
            </div>
          </div>
        </div>
      </section>

      {/* Open Editorial Bottom CTA */}
      <section className="px-4 py-16 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 border-t-2 border-forge-ink pt-10 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Browser Sandbox Ready
            </p>
            <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-forge-ink">
              Inspect a live regression trace in your browser
            </h2>
            <p className="mt-1.5 text-sm text-forge-muted">
              No setup required for interactive sandbox scenarios, or connect your staging URL in
              seconds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-11 items-center gap-2 rounded-[2px] bg-forge-accent px-6 text-sm font-semibold text-white hover:brightness-110"
            >
              <span>Open Sandbox Workbench</span>
              <ArrowRight className="h-4 w-4" />
            </AppLink>
            <AppLink
              to="/demo"
              className="btn-press inline-flex h-11 items-center rounded-[2px] border border-forge-border bg-transparent px-5 text-sm font-medium text-forge-ink hover:border-forge-accent hover:bg-forge-surface"
            >
              Book a Demo
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
