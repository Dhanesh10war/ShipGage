import {
  ArrowRight,
  CheckCircle2,
  Code2,
  Eye,
  Lightbulb,
  Lock,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface FeaturesPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function FeaturesPage({ theme, onToggleTheme }: FeaturesPageProps) {
  return (
    <MarketingLayout currentPath="/features" theme={theme} onToggleTheme={onToggleTheme}>
      {/* Page Intro */}
      <section className="border-b border-forge-border bg-gradient-to-b from-sky-500/[0.05] via-transparent to-transparent px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-forge-border bg-forge-surface px-3 py-1 text-[11px] font-medium text-forge-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span>Engine Architecture · Verified Browser Telemetry</span>
          </div>
          <h1 className="mt-4 max-w-3xl text-3xl font-bold tracking-tight text-forge-ink sm:text-4xl">
            Every bug verified twice before alerting your engineering team
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-forge-muted sm:text-base">
            Built to eliminate flaky QA noise. Explore how QAForge combines graph exploration,
            isolated 2/2 replay proof, root-cause diagnostics, and semantic Playwright code export.
          </p>
        </div>
      </section>

      {/* Feature 1: Zero-Flake 2/2 Replay Gate */}
      <section className="border-b border-forge-border px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-forge-accent">
              01 · Signal Discipline
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-forge-ink">
              Zero-Flake 2/2 Replay Verification Gate
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Most test crawlers page engineers for transient network hiccups or race conditions.
              When QAForge detects a candidate defect during crawl, it automatically replays the
              exact minimal reproduction sequence across two fresh, isolated Chromium contexts.
            </p>
            <ul className="mt-5 space-y-2 text-xs text-forge-ink">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>Promotes to VERIFIED_DEFECT only on 2/2 deterministic reproduction</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>Quarantines intermittent noise as INTERMITTENT_WARNING</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>Enforces Safe-Action Boundaries (blocks Delete / Drop / Billing clicks)</span>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-6">
            <div className="panel-surface p-5">
              <div className="flex items-center justify-between border-b border-forge-border pb-3 text-xs">
                <span className="font-semibold text-forge-ink">Replay Verification Gate Trace</span>
                <span className="font-mono text-forge-muted">src/engine/replayGate.ts</span>
              </div>
              <div className="mt-4 space-y-2.5 font-mono text-xs">
                <div className="panel-inset flex items-center justify-between px-3 py-2">
                  <span className="text-forge-muted">Discovery Context</span>
                  <span className="text-rose-500">HTTP 500 POST /api/pay</span>
                </div>
                <div className="panel-inset flex items-center justify-between px-3 py-2">
                  <span className="text-forge-muted">Isolated Replay #1</span>
                  <span className="text-emerald-500">Reproduced (118ms)</span>
                </div>
                <div className="panel-inset flex items-center justify-between px-3 py-2">
                  <span className="text-forge-muted">Isolated Replay #2</span>
                  <span className="text-emerald-500">Reproduced (124ms)</span>
                </div>
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 font-semibold text-rose-700 dark:text-rose-200">
                  Verdict: VERIFIED_DEFECT (2/2 Replays) · Synthesized .spec.ts
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feature 2: Root-Cause Forensics & Pixel Heatmaps (Alternating) */}
      <section className="border-b border-forge-border bg-forge-surface/40 px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="order-2 lg:order-1 lg:col-span-6">
            <div className="panel-surface space-y-3 p-5">
              <div className="flex items-center justify-between border-b border-forge-border pb-3 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                  <Lightbulb className="h-4 w-4 text-emerald-500" />
                  Root-Cause Forensics Card
                </span>
                <span className="tabular-metrics rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  94% Confidence
                </span>
              </div>
              <div className="text-xs text-forge-muted">
                <strong className="text-forge-ink">Category:</strong> Runtime Null / Undefined
                Dereference
              </div>
              <div className="panel-inset p-3 font-mono text-[11px] text-forge-ink">
                Suggested Fix: Guard property access with optional chaining (`report?.serialize`) or
                initialize default state before triggering export.
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono text-[11px]">
                <div className="panel-inset p-2">
                  <Eye className="mx-auto h-3.5 w-3.5 text-sky-500" />
                  <p className="mt-1 text-forge-ink">390px + 1366px</p>
                </div>
                <div className="panel-inset p-2">
                  <span className="font-semibold text-rose-500">RGBA</span>
                  <p className="mt-1 text-forge-ink">Pixel Heatmap</p>
                </div>
                <div className="panel-inset p-2">
                  <span className="font-semibold text-emerald-500">.zip</span>
                  <p className="mt-1 text-forge-ink">Trace &amp; WebM</p>
                </div>
              </div>
            </div>
          </div>

          <div className="order-1 lg:order-2 lg:col-span-6">
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-forge-accent">
              02 · 5-Vector Forensics
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-forge-ink">
              Root-Cause Diagnostics, Mobile Overlaps &amp; Trace Artifacts
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Stop guessing from blurry bug reports. Every audit maps console crashes, HTTP 4xx/5xx
              payloads, dead-end CTAs, infinite spinners, WCAG label gaps, and 390px mobile layout
              collisions with step-by-step screenshots, RGBA pixel heatmaps, and downloadable{' '}
              <code className="font-mono">trace.zip</code> bundles.
            </p>
          </div>
        </div>
      </section>

      {/* Feature 3: Self-Healing .spec.ts & Private-VPC CI */}
      <section className="border-b border-forge-border px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <p className="font-mono text-xs font-semibold uppercase tracking-wider text-forge-accent">
              03 · Developer Workflow &amp; Security
            </p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-forge-ink">
              Self-Healing Playwright Specs &amp; Private-VPC Execution
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Every verified finding compiles into clean{' '}
              <code className="font-mono">@playwright/test</code> code targeting semantic ARIA
              roles—with optional <code className="font-mono">resolveResilient()</code> fallback
              locators and <code className="font-mono">test.step()</code> structure. Deploy
              self-hosted via Docker, NGINX API Gateway, Kubernetes HPA, or run directly inside CI.
            </p>
            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="panel-inset flex items-center gap-2 p-3 text-xs text-forge-ink">
                <Lock className="h-4 w-4 shrink-0 text-emerald-500" />
                <span>AES-GCM-256 Cookie &amp; TOTP 2FA Vault</span>
              </div>
              <div className="panel-inset flex items-center gap-2 p-3 text-xs text-forge-ink">
                <Terminal className="h-4 w-4 shrink-0 text-sky-500" />
                <span>SSRF &amp; Private-IP DNS Rebinding Guard</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="panel-surface overflow-hidden">
              <div className="flex items-center justify-between border-b border-forge-border bg-forge-bg/70 px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono text-forge-ink">
                  <Code2 className="h-3.5 w-3.5 text-forge-accent" />
                  regression-checkout.spec.ts
                </span>
                <span className="font-mono text-[10px] text-forge-muted">
                  JUnit XML · GitHub PR Checks
                </span>
              </div>
              <pre className="code-surface overflow-x-auto p-4 font-mono text-[11px] leading-relaxed text-slate-200">
                {`import { test, expect } from '@playwright/test';

// Root Cause (95%): Unhandled server exception on POST /api/pay
test('reproduces verified checkout regression', async ({ page }) => {
  await page.goto('https://staging.acme.dev/checkout');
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

      {/* Bottom CTA */}
      <section className="px-4 py-14 sm:px-6">
        <div className="panel-surface mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-forge-ink">
              See QAForge catch a live regression in your browser
            </h2>
            <p className="mt-1 text-sm text-forge-muted">
              No setup required for interactive sandbox scenarios, or connect your staging URL in
              seconds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-10 items-center gap-2 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>Start Free</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </AppLink>
            <AppLink
              to="/demo"
              className="btn-press inline-flex h-10 items-center rounded-lg border border-forge-border bg-forge-elevated px-4 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              Book a Demo
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
