import { useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { BRAND } from '../config/brand';

interface PricingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const FAQS = [
  {
    q: `How does ${BRAND.name} eliminate flaky test alerts?`,
    a: 'Every candidate defect discovered during exploration is replayed across two fresh, isolated browser contexts. Only issues reproduced 2/2 times become blocking VERIFIED_DEFECT alerts and synthesized specs.',
  },
  {
    q: 'How are staging cookies and 2FA credentials protected?',
    a: 'Playwright storageState JSON and TOTP secrets are encrypted with AES-GCM-256 (client passphrase vault or envelope KMS key wrapping) and never stored in plaintext localStorage or Postgres columns.',
  },
  {
    q: `Can we run ${BRAND.name} against internal VPC staging URLs?`,
    a: `Yes. Growth and Enterprise teams can deploy the stateless worker via Docker, Fly.io, or Kubernetes, or run npx ${BRAND.cliBin} directly inside private CI runners with JUnit XML output.`,
  },
  {
    q: `Do synthesized Playwright tests lock us into ${BRAND.name}?`,
    a: 'No. Every generated .spec.ts uses standard @playwright/test imports and semantic ARIA locators with zero proprietary runtime dependencies.',
  },
  {
    q: 'How are Compute Units (CUs) metered on each plan?',
    a: 'A fast single-viewport check up to 5 pages without video uses 1 CU. Each additional block of 5 crawled pages, extra responsive viewport, or WebM session recording adds 1 CU. Idempotent retries and rejected requests never double-charge.',
  },
  {
    q: 'Why is Growth currently Early Access?',
    a: 'We are onboarding founding engineering teams with direct pilot support before opening self-serve billing. You can test the full engine immediately on Starter ($0/mo).',
  },
] as const;

const COMPARISON_ROWS = [
  { label: 'Monthly Compute Units (CUs)', starter: '150', growth: '2,000', enterprise: '25,000+' },
  { label: 'Concurrent Chromium Runners', starter: '1', growth: '4', enterprise: '16+' },
  {
    label: '2/2 Replay Gate & Root-Cause Forensics',
    starter: true,
    growth: true,
    enterprise: true,
  },
  { label: 'Editable Self-Healing .spec.ts Export', starter: true, growth: true, enterprise: true },
  {
    label: 'WebM Replay, trace.zip & Pixel Heatmaps',
    starter: false,
    growth: true,
    enterprise: true,
  },
  {
    label: 'GitHub PR Gates, Linear & Slack Alerts',
    starter: false,
    growth: true,
    enterprise: true,
  },
  { label: 'Private-VPC Agent & K8s Autoscaling', starter: false, growth: false, enterprise: true },
] as const;

function CellValue({ val }: { val: string | boolean }) {
  if (typeof val === 'string') {
    return <span className="tabular-metrics font-mono text-xs text-forge-ink">{val}</span>;
  }
  return val ? (
    <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
      Included
    </span>
  ) : (
    <span className="font-mono text-[11px] text-forge-muted" aria-label="Not included">
      --
    </span>
  );
}

export function PricingPage({ theme, onToggleTheme }: PricingPageProps) {
  const [annual, setAnnual] = useState(true);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [pagesPerRun, setPagesPerRun] = useState(10);
  const [weeklyRuns, setWeeklyRuns] = useState(50);
  const [recordVideo, setRecordVideo] = useState(true);
  const stripeEnabled = import.meta.env.VITE_ENABLE_STRIPE_BILLING === 'true';

  const growthMonthlyPrice = annual ? 159 : 199;
  const cuPerRun = 1 + Math.max(0, Math.ceil((pagesPerRun - 5) / 5)) + (recordVideo ? 1 : 0);
  const estimatedMonthlyCus = cuPerRun * weeklyRuns * 4;
  const recommendedPlan =
    estimatedMonthlyCus <= 150
      ? 'Starter Sandbox ($0/mo)'
      : estimatedMonthlyCus <= 2000
        ? `Growth CI Pool ($${growthMonthlyPrice}/mo)`
        : 'Enterprise Private-VPC (Custom)';

  return (
    <MarketingLayout currentPath="/pricing" theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6 lg:py-16">
        <div className="mx-auto max-w-6xl">
          <div className="flex flex-col justify-between gap-6 border-b border-forge-border pb-8 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <div className="ledger-kicker border-b border-forge-border pb-2.5">
                <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
                <span>Usage-Based Runners · Zero Per-Seat Pricing</span>
              </div>
              <h1 className="mt-5 font-display text-4xl font-semibold tracking-[-0.025em] text-forge-ink sm:text-5xl">
                Simple pricing built for shipping teams
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-forge-muted sm:text-base">
                Run browser audits in the free sandbox, then add concurrent Chromium capacity or a
                private VPC deployment as CI volume grows.
              </p>
            </div>

            {/* Clean Underlined Billing Interval Tabs (Zero Pill Toggle) */}
            <div className="flex w-fit items-center gap-6 border-b border-forge-border text-xs">
              <button
                type="button"
                onClick={() => setAnnual(false)}
                className={`-mb-px border-b-2 pb-2.5 font-medium transition-colors ${
                  !annual
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setAnnual(true)}
                className={`-mb-px inline-flex items-baseline gap-2 border-b-2 pb-2.5 font-medium transition-colors ${
                  annual
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                <span>Annual</span>
                <span className="font-mono text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                  -20%
                </span>
              </button>
            </div>
          </div>

          {/* Unified Architectural Rate Sheet (Aligned Left/Right Padding & Dividers) */}
          <div className="mt-10 grid grid-cols-1 divide-y divide-forge-border border-y border-forge-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Managed Cloud (Starter -> Growth metered capacity) */}
            <div className="flex flex-col lg:col-span-7">
              <div className="border-b border-forge-border px-4 py-5 lg:px-6">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                  Deployment Option A · Managed Cloud Workbench
                </p>
                <h2 className="mt-1 font-display text-2xl font-semibold text-forge-ink">
                  Hosted Verification Runners
                </h2>
              </div>

              <div className="flex flex-1 flex-col divide-y divide-forge-border">
                <div className="flex flex-col justify-between gap-4 px-4 py-6 sm:flex-row sm:items-center lg:px-6">
                  <div className="max-w-md">
                    <div className="flex items-baseline gap-2.5">
                      <h3 className="text-sm font-semibold text-forge-ink">Starter Sandbox</h3>
                      <span className="font-mono text-[11px] uppercase tracking-wider text-forge-muted">
                        Included
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                      150 CUs/mo · 1 concurrent runner · 2/2 Replay Gate &amp; .spec.ts export
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center justify-between gap-4 sm:min-w-[228px] sm:justify-end">
                    <div className="text-left sm:text-right">
                      <span className="tabular-metrics font-mono text-2xl font-bold text-forge-ink">
                        $0
                      </span>
                      <span className="block font-mono text-[10px] text-forge-muted">forever</span>
                    </div>
                    <AppLink
                      to="/dashboard"
                      className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-forge-border bg-transparent px-3.5 text-xs font-medium text-forge-ink hover:border-forge-accent hover:bg-forge-surface"
                    >
                      <span>Start Free</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </AppLink>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between gap-4 bg-forge-surface px-4 py-6 sm:flex-row sm:items-center lg:px-6">
                  <div className="max-w-md">
                    <div className="flex items-baseline gap-2.5">
                      <h3 className="text-base font-semibold text-forge-ink">Growth CI Pool</h3>
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-forge-accent">
                        PR Gates + Artifacts
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-forge-muted">
                      2,000 CUs/mo · 4 concurrent runners · WebM, trace.zip, Pixel Heatmaps,
                      GitHub/Linear/Slack, AES-GCM TOTP vault
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center justify-between gap-4 sm:min-w-[228px] sm:justify-end">
                    <div className="text-left sm:text-right">
                      <span className="tabular-metrics font-mono text-3xl font-bold tracking-tight text-forge-ink">
                        ${growthMonthlyPrice}
                      </span>
                      <span className="block font-mono text-[10px] text-forge-muted">
                        /mo {annual ? 'billed annually' : 'monthly'}
                      </span>
                    </div>
                    <AppLink
                      to={stripeEnabled ? '/settings/billing' : '/demo'}
                      className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[2px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
                    >
                      <span>{stripeEnabled ? 'Upgrade' : 'Request Access'}</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </AppLink>
                  </div>
                </div>
              </div>
            </div>

            {/* Dedicated VPC / Self-Hosted Option */}
            <div className="flex flex-col lg:col-span-5">
              <div className="border-b border-forge-border px-4 py-5 lg:px-6">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                  Deployment Option B · Dedicated VPC
                </p>
                <h2 className="mt-1 font-display text-2xl font-semibold text-forge-ink">
                  Enterprise &amp; Private-VPC Runner
                </h2>
              </div>

              <div className="flex-1 px-4 py-6 lg:px-6">
                <p className="text-xs leading-relaxed text-forge-muted">
                  Run stateless control and Playwright executor replicas behind your firewall with
                  Redis Streams, Kubernetes HPA, NGINX rate guards, and JUnit XML reporting.
                </p>

                <dl className="mt-5 divide-y divide-forge-border border-y border-forge-border text-xs">
                  <div className="flex justify-between py-2.5">
                    <dt className="text-forge-muted">Monthly Capacity</dt>
                    <dd className="tabular-metrics font-mono text-forge-ink">25,000+ CUs/mo</dd>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <dt className="text-forge-muted">Concurrency</dt>
                    <dd className="tabular-metrics font-mono text-forge-ink">16+ Chromium pods</dd>
                  </div>
                  <div className="flex justify-between py-2.5">
                    <dt className="text-forge-muted">CLI &amp; Deployment</dt>
                    <dd className="font-mono text-forge-ink">npx {BRAND.cliBin} · K8s</dd>
                  </div>
                </dl>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-forge-border px-4 py-5 lg:px-6">
                <div>
                  <span className="tabular-metrics font-mono text-2xl font-bold text-forge-ink">
                    Custom
                  </span>
                  <span className="block font-mono text-[10px] text-forge-muted">from $999/mo</span>
                </div>
                <AppLink
                  to="/demo"
                  className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[2px] border border-forge-border bg-transparent px-4 text-xs font-semibold text-forge-ink hover:border-forge-accent hover:bg-forge-surface"
                >
                  <span>Book a Demo</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </AppLink>
              </div>
            </div>
          </div>

          {/* Transparent Billing & Cancellation Disclosure */}
          <div className="border-b border-forge-border py-4 text-xs text-forge-muted">
            <strong className="text-forge-ink">Billing &amp; Cancellation Terms:</strong> Growth (
            {annual ? '$159/mo billed annually at $1,908/yr' : '$199/mo billed monthly'}) and
            Enterprise plans renew automatically until canceled. Applicable sales tax/VAT is
            calculated at Stripe Checkout before charge. Cancel anytime in Stripe Customer Portal
            (access continues through the end of the billing cycle). See{' '}
            <AppLink to="/refunds" className="text-forge-accent underline">
              Refund &amp; Cancellation Policy
            </AppLink>{' '}
            and{' '}
            <AppLink to="/terms" className="text-forge-accent underline">
              Terms of Service
            </AppLink>
            .
          </div>

          {/* Transparent Unit-Economics Estimator */}
          <div className="mt-12 grid grid-cols-1 divide-y divide-forge-border border border-forge-border bg-forge-surface lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className="space-y-4 p-5 lg:col-span-7">
              <div>
                <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                  Unit Economics Estimator
                </p>
                <h2 className="mt-1 font-display text-xl font-semibold text-forge-ink">
                  Calculate Monthly Compute Units (CUs)
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="flex justify-between font-mono text-[11px] text-forge-muted">
                    <span>Pages per audit</span>
                    <span className="tabular-metrics text-forge-ink">{pagesPerRun} pages</span>
                  </span>
                  <input
                    type="range"
                    min={5}
                    max={30}
                    step={5}
                    value={pagesPerRun}
                    onChange={(e) => setPagesPerRun(Number(e.target.value))}
                    className="mt-2 w-full accent-forge-accent"
                  />
                </label>

                <label className="block text-xs">
                  <span className="flex justify-between font-mono text-[11px] text-forge-muted">
                    <span>PR audits / week</span>
                    <span className="tabular-metrics text-forge-ink">{weeklyRuns} runs</span>
                  </span>
                  <input
                    type="range"
                    min={10}
                    max={300}
                    step={10}
                    value={weeklyRuns}
                    onChange={(e) => setWeeklyRuns(Number(e.target.value))}
                    className="mt-2 w-full accent-forge-accent"
                  />
                </label>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs text-forge-ink">
                <input
                  type="checkbox"
                  checked={recordVideo}
                  onChange={(e) => setRecordVideo(e.target.checked)}
                  className="h-3.5 w-3.5 accent-forge-accent"
                />
                <span>Include WebM replay video &amp; trace.zip artifact (+1 CU/run)</span>
              </label>
            </div>

            <div className="flex flex-col justify-between p-5 lg:col-span-5" aria-live="polite">
              <dl className="divide-y divide-forge-border font-mono text-xs">
                <div className="flex justify-between py-2">
                  <dt className="text-forge-muted">CUs per audit</dt>
                  <dd className="tabular-metrics font-semibold text-forge-ink">{cuPerRun} CU</dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-forge-muted">Estimated monthly demand</dt>
                  <dd className="tabular-metrics font-semibold text-forge-ink">
                    {estimatedMonthlyCus.toLocaleString()} CUs/mo
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-forge-muted">Recommended tier</dt>
                  <dd className="font-semibold text-forge-accent">{recommendedPlan}</dd>
                </div>
              </dl>
              <p className="mt-3 font-mono text-[11px] text-forge-muted">
                Formula: 1 base CU (up to 5 pages) + 1 CU per extra 5 pages + 1 CU for video/trace.
              </p>
            </div>
          </div>

          {/* Open Architectural Capability Matrix */}
          <div className="mt-14">
            <h2 className="font-display text-2xl font-semibold tracking-tight text-forge-ink">
              Technical Capability Matrix
            </h2>
            <div className="mt-4 overflow-x-auto border-y border-forge-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-forge-border font-mono text-[11px] uppercase tracking-[0.12em] text-forge-muted">
                  <tr>
                    <th className="py-3 pr-4">Capability</th>
                    <th className="px-4 py-3 text-center">Starter</th>
                    <th className="px-4 py-3 text-center">Growth</th>
                    <th className="py-3 pl-4 text-center">Enterprise</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-forge-border">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.label}>
                      <td className="py-3.5 pr-4 font-medium text-forge-ink">{row.label}</td>
                      <td className="px-4 py-3.5 text-center">
                        <CellValue val={row.starter} />
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <CellValue val={row.growth} />
                      </td>
                      <td className="py-3.5 pl-4 text-center">
                        <CellValue val={row.enterprise} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Asymmetric 4/8 Editorial FAQ Split (Zero Enclosed Accordion Box) */}
          <div className="mt-16 grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
                Billing &amp; Isolation FAQ
              </p>
              <h2 className="mt-2 font-display text-2xl font-semibold tracking-tight text-forge-ink">
                Frequently Asked Questions
              </h2>
            </div>
            <div className="divide-y divide-forge-border border-y border-forge-border lg:col-span-8">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-3 py-4 text-left text-xs font-semibold text-forge-ink sm:text-sm"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-forge-muted transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="pb-4 text-xs leading-relaxed text-forge-muted">{item.a}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
