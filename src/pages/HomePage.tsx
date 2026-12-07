import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCode2,
  GitBranch,
  Lightbulb,
  Play,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { navigate } from '../router';

interface HomePageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const PREVIEW_SCENARIOS = [
  {
    id: 'proj-mock-network-500',
    tab: 'Checkout HTTP 500',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    type: 'Network500 · CRITICAL',
    error: 'HTTP 500 on POST /api/pay triggered after clicking "Complete Checkout"',
    rootCause: 'Server Exception (95% Confidence)',
    fix: 'Inspect /api/pay error handler, validate billing payload before gateway call, and wrap transient gateway calls cleanly.',
    specLine:
      'await expect(response.status()).toBeLessThan(400); // Fails deterministically on /api/pay',
  },
  {
    id: 'proj-mock-console-crash',
    tab: 'Unhandled Crash',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    type: 'Console · HIGH',
    error: "Uncaught TypeError: Cannot read properties of undefined (reading 'serializeReport')",
    rootCause: 'Runtime Null / Undefined Dereference (94% Confidence)',
    fix: 'Add nullish/optional-chaining guard (`report?.serializeReport`) before rendering export action.',
    specLine: 'expect(consoleErrors).toEqual([]); // Caught TypeError across 2 isolated contexts',
  },
  {
    id: 'proj-mock-visual-overlap',
    tab: 'Mobile Overlap 390px',
    badge: 'VERIFIED_DEFECT · 2/2 Replays',
    type: 'VisualOverlap · HIGH',
    error: '"Start Pro Trial" collides with "Contact Enterprise Sales" at 390x844 viewport.',
    rootCause: 'Responsive Layout Box Collision (92% Confidence)',
    fix: 'Switch CTA container to `flex-col sm:flex-row gap-3` below 640px breakpoint.',
    specLine: 'expect(overlapAreaPx).toBe(0); // Verified at 390x844 mobile viewport',
  },
] as const;

const INTEGRATIONS = [
  'Playwright Chromium',
  'GitHub PR Check Runs',
  'Linear GraphQL Issues',
  'Slack Alerts',
  'Supabase RLS',
  'Cloudflare R2 Presigned Traces',
] as const;

export function HomePage({ theme, onToggleTheme }: HomePageProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const preview = PREVIEW_SCENARIOS[selectedIdx];

  return (
    <MarketingLayout currentPath="/" theme={theme} onToggleTheme={onToggleTheme}>
      {/* Hero Section */}
      <section className="border-b border-forge-border bg-gradient-to-b from-sky-500/[0.05] via-transparent to-transparent px-4 py-14 sm:px-6 lg:py-20">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-forge-border bg-forge-surface px-3 py-1 text-[11px] font-medium text-forge-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Zero-Flake 2x Replay Gate · Semantic Playwright Export</span>
            </div>

            <h1 className="mt-5 text-3xl font-bold tracking-tight text-forge-ink sm:text-5xl sm:leading-[1.1]">
              Catch real staging bugs before merge. Export verified{' '}
              <code className="font-mono text-forge-accent">.spec.ts</code> tests.
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-forge-muted sm:text-base">
              Point QAForge at any staging URL. It crawls multi-page workflows across desktop and
              390px mobile, verifies failures twice across isolated Chromium contexts, diagnoses
              root cause, and outputs merge-ready Playwright tests.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <AppLink
                to="/dashboard"
                className="btn-press inline-flex h-11 items-center gap-2 rounded-lg bg-forge-accent px-5 text-sm font-semibold text-white shadow-sm hover:brightness-110"
              >
                <span>Start Free</span>
                <ArrowRight className="h-4 w-4" />
              </AppLink>
              <AppLink
                to="/demo"
                className="btn-press inline-flex h-11 items-center gap-2 rounded-lg border border-forge-border bg-forge-surface px-5 text-sm font-semibold text-forge-ink hover:border-forge-accent"
              >
                <span>Book a Demo</span>
              </AppLink>
            </div>

            <p className="mt-3 text-xs text-forge-muted">
              Instant browser sandbox on Starter ($0/mo). No credit card required during Early
              Access.
            </p>
          </div>

          {/* Interactive Product Preview */}
          <div className="lg:col-span-6">
            <div className="panel-surface overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-forge-border bg-forge-bg/70 px-4 py-2.5">
                <div
                  className="flex items-center gap-1.5"
                  role="tablist"
                  aria-label="Sample defects"
                >
                  {PREVIEW_SCENARIOS.map((item, idx) => (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={idx === selectedIdx}
                      onClick={() => setSelectedIdx(idx)}
                      className={`btn-press rounded-md px-2.5 py-1 text-[11px] font-medium ${
                        idx === selectedIdx
                          ? 'bg-forge-accent text-white'
                          : 'text-forge-muted hover:text-forge-ink'
                      }`}
                    >
                      {item.tab}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[10px] text-forge-muted">
                  Live Workbench Preview
                </span>
              </div>

              <div className="space-y-3.5 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="badge-failed">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {preview.badge}
                  </span>
                  <span className="rounded border border-forge-border bg-forge-bg px-2 py-0.5 font-mono text-[11px] text-forge-muted">
                    {preview.type}
                  </span>
                </div>

                <div className="rounded-lg border border-rose-500/30 bg-rose-500/[0.08] p-3 text-xs font-medium text-rose-700 dark:text-rose-200">
                  {preview.error}
                </div>

                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/[0.06] p-3 text-xs">
                  <p className="inline-flex items-center gap-1.5 font-semibold text-forge-ink">
                    <Lightbulb className="h-3.5 w-3.5 text-emerald-500" />
                    <span>{preview.rootCause}</span>
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-forge-muted">{preview.fix}</p>
                </div>

                <pre className="code-surface overflow-x-auto rounded-lg border border-forge-border p-3 font-mono text-[11px] text-emerald-300">
                  {preview.specLine}
                </pre>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-forge-border pt-3">
                  <span className="text-[11px] text-forge-muted">
                    Reproduce this defect yourself inside the live workbench:
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate(`/dashboard?scenario=${preview.id}`)}
                    className="btn-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-semibold text-forge-ink hover:border-forge-accent"
                  >
                    <Play className="h-3 w-3 text-forge-accent" />
                    <span>Run in Workbench</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Trust & Ecosystem Bar */}
      <section
        aria-label="Supported integrations"
        className="border-b border-forge-border bg-forge-surface/40 px-4 py-6 sm:px-6"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
            Built for Production CI Pipelines
          </span>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            {INTEGRATIONS.map((name) => (
              <span key={name} className="font-mono text-xs text-forge-ink/80">
                {name}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 3-Column Core Benefits */}
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-forge-ink">
              Engineered for signal discipline — zero noisy false positives
            </h2>
            <p className="mt-2 text-sm text-forge-muted">
              Teams ignore flaky QA alerts. QAForge refuses to file a bug unless two separate clean
              contexts reproduce the exact same failure.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="panel-surface p-5">
              <ShieldCheck className="h-5 w-5 text-emerald-500" />
              <h3 className="mt-3 text-sm font-semibold text-forge-ink">
                Isolated 2/2 Replay Gate
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-forge-muted">
                Transient timeouts and one-off glitches are quarantined automatically. Only bugs
                confirmed in two isolated replays become blocking findings.
              </p>
            </div>

            <div className="panel-surface p-5">
              <Lightbulb className="h-5 w-5 text-sky-500" />
              <h3 className="mt-3 text-sm font-semibold text-forge-ink">
                Root-Cause Forensics &amp; Heatmaps
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-forge-muted">
                Every verified defect includes suspected root cause, confidence %, suggested fix,
                before/after screenshots, pixel regression diffing, and Playwright{' '}
                <code className="font-mono">trace.zip</code>.
              </p>
            </div>

            <div className="panel-surface p-5">
              <FileCode2 className="h-5 w-5 text-amber-500" />
              <h3 className="mt-3 text-sm font-semibold text-forge-ink">
                Self-Healing <code className="font-mono">.spec.ts</code> Output
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-forge-muted">
                Generates editable ARIA-first Playwright tests with optional resilient fallback
                locators and <code className="font-mono">test.step()</code> structure ready for your
                repo.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Step Workflow Showcase */}
      <section className="border-y border-forge-border bg-forge-surface/40 px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <h2 className="text-xl font-bold tracking-tight text-forge-ink">
            From preview deployment URL to PR regression test in 3 steps
          </h2>
          <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="panel-inset p-5">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold text-forge-accent">
                <Terminal className="h-4 w-4" />
                <span>STEP 01 · CRAWL</span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-forge-ink">
                Configure Staging URL &amp; Guardrails
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                Whitelist staging domains, optionally attach AES-GCM encrypted auth cookies or TOTP
                2FA seeds, and prioritize checkout/conversion flows.
              </p>
            </div>

            <div className="panel-inset p-5">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold text-forge-accent">
                <CheckCircle2 className="h-4 w-4" />
                <span>STEP 02 · VERIFY 2/2</span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-forge-ink">
                Inspect Timeline, Video &amp; Root Cause
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                Scrub every step before/after screenshot, compare mobile 390px overlaps, inspect
                HTTP 500 payloads, and review the suggested fix.
              </p>
            </div>

            <div className="panel-inset p-5">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold text-forge-accent">
                <GitBranch className="h-4 w-4" />
                <span>STEP 03 · SHIP</span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-forge-ink">
                Export .spec.ts, JUnit XML or Issues
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                Verify the synthesized script live against staging, open a GitHub or Linear issue in
                1 click, or gate CI via <code className="font-mono">npx qaforge-agent</code>.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Conversion Banner */}
      <section className="px-4 py-14 sm:px-6">
        <div className="panel-surface mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-forge-ink">
              Launch your first replay-verified audit now
            </h2>
            <p className="mt-1 text-sm text-forge-muted">
              Try all interactive bug scenarios in the browser sandbox or inspect Growth &amp;
              Enterprise deployment options.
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
              to="/pricing"
              className="btn-press inline-flex h-10 items-center rounded-lg border border-forge-border bg-forge-elevated px-4 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              View Pricing
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
