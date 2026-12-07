import { useState } from 'react';
import { ArrowRight, Check, ChevronDown, Minus, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface PricingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const FAQS = [
  {
    q: 'How does QAForge eliminate flaky test alerts?',
    a: 'Every candidate defect discovered during exploration is replayed across two fresh, isolated browser contexts. Only issues reproduced 2/2 times become blocking VERIFIED_DEFECT alerts and synthesized specs.',
  },
  {
    q: 'How are staging cookies and 2FA credentials protected?',
    a: 'Playwright storageState JSON and TOTP secrets are encrypted with AES-GCM-256 (client passphrase vault or envelope KMS key wrapping) and never stored in plaintext localStorage or Postgres columns.',
  },
  {
    q: 'Can we run QAForge against internal VPC staging URLs?',
    a: 'Yes. Growth and Enterprise teams can deploy the stateless worker via Docker, Fly.io, or Kubernetes, or run npx qaforge-agent directly inside private CI runners with JUnit XML output.',
  },
  {
    q: 'Do synthesized Playwright tests lock us into QAForge?',
    a: 'No. Every generated .spec.ts uses standard @playwright/test imports and semantic ARIA locators with zero proprietary runtime dependencies.',
  },
  {
    q: 'Why is Growth currently Invite Preview?',
    a: 'We are onboarding founding engineering teams with hands-on pilot support before opening self-serve Stripe billing. You can still test the full engine immediately on Starter ($0/mo).',
  },
] as const;

const COMPARISON_ROWS = [
  { label: 'Monthly Audit Runs', starter: '150', growth: '2,000', enterprise: '25,000+' },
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
    <Check className="mx-auto h-4 w-4 text-emerald-500" aria-label="Included" />
  ) : (
    <Minus className="mx-auto h-4 w-4 text-forge-muted/50" aria-label="Not included" />
  );
}

export function PricingPage({ theme, onToggleTheme }: PricingPageProps) {
  const [annual, setAnnual] = useState(true);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const stripeEnabled = import.meta.env.VITE_ENABLE_STRIPE_BILLING === 'true';

  const growthMonthlyPrice = annual ? 159 : 199;

  return (
    <MarketingLayout currentPath="/pricing" theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="mx-auto max-w-2xl text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-forge-border bg-forge-surface px-3 py-1 text-[11px] font-medium text-forge-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Predictable Monthly Runs · Zero Per-Seat Traps</span>
            </div>
            <h1 className="mt-4 text-3xl font-bold tracking-tight text-forge-ink sm:text-4xl">
              Simple pricing built for shipping teams
            </h1>
            <p className="mt-2 text-sm text-forge-muted">
              Start free in the interactive workbench, or scale autonomous Chromium PR gates across
              your CI pipelines.
            </p>

            {/* Billing Interval Toggle */}
            <div className="mt-6 inline-flex items-center rounded-lg border border-forge-border bg-forge-surface p-1 text-xs">
              <button
                type="button"
                onClick={() => setAnnual(false)}
                className={`btn-press rounded-md px-3.5 py-1.5 font-medium ${
                  !annual
                    ? 'bg-forge-accent text-white shadow-sm'
                    : 'text-forge-muted hover:text-forge-ink'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setAnnual(true)}
                className={`btn-press inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 font-medium ${
                  annual
                    ? 'bg-forge-accent text-white shadow-sm'
                    : 'text-forge-muted hover:text-forge-ink'
                }`}
              >
                <span>Annual</span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                  -20%
                </span>
              </button>
            </div>
          </div>

          {/* 3 Pricing Cards */}
          <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Starter */}
            <div className="panel-surface flex flex-col justify-between p-6">
              <div>
                <h2 className="text-base font-semibold text-forge-ink">Starter</h2>
                <p className="mt-1 text-xs text-forge-muted">
                  Verify staging builds manually and export clean Playwright specs.
                </p>
                <div className="mt-5 flex items-baseline gap-1">
                  <span className="tabular-metrics text-3xl font-bold text-forge-ink">$0</span>
                  <span className="text-xs text-forge-muted">/ month</span>
                </div>
                <ul className="mt-6 space-y-2.5 text-xs text-forge-ink">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>150 audits/month · 1 concurrent runner</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>5-vector bug detection &amp; 2/2 Replay Gate</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Root-Cause Forensics &amp; editable .spec.ts</span>
                  </li>
                </ul>
              </div>
              <AppLink
                to="/dashboard"
                className="btn-press mt-7 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated text-xs font-semibold text-forge-ink hover:border-forge-accent"
              >
                <span>Start Free</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </AppLink>
            </div>

            {/* Growth */}
            <div className="panel-surface relative flex flex-col justify-between border-forge-accent/60 p-6">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-forge-ink">Growth</h2>
                  <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                    Most Popular
                  </span>
                </div>
                <p className="mt-1 text-xs text-forge-muted">
                  Automated PR check runs, visual heatmaps, and CI/CD telemetry for product teams.
                </p>
                <div className="mt-5 flex items-baseline gap-1">
                  <span className="tabular-metrics text-3xl font-bold text-forge-ink">
                    ${growthMonthlyPrice}
                  </span>
                  <span className="text-xs text-forge-muted">
                    / month {annual ? '(billed annually)' : ''}
                  </span>
                </div>
                <ul className="mt-6 space-y-2.5 text-xs text-forge-ink">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>2,000 audits/month · 4 concurrent runners</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>WebM replay, trace.zip &amp; Pixelmatch heatmaps</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>GitHub PR Gates, Linear GraphQL &amp; Slack webhooks</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Encrypted TOTP 2FA &amp; storageState injection</span>
                  </li>
                </ul>
              </div>
              <AppLink
                to={stripeEnabled ? '/settings/billing' : '/demo'}
                className="btn-press mt-7 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-forge-accent text-xs font-semibold text-white shadow-sm hover:brightness-110"
              >
                <span>{stripeEnabled ? 'Upgrade to Growth' : 'Request Early Access'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </AppLink>
            </div>

            {/* Enterprise */}
            <div className="panel-surface flex flex-col justify-between p-6">
              <div>
                <h2 className="text-base font-semibold text-forge-ink">Enterprise</h2>
                <p className="mt-1 text-xs text-forge-muted">
                  Dedicated Kubernetes runners, private-VPC CLI execution, and SLA guarantees.
                </p>
                <div className="mt-5 flex items-baseline gap-1">
                  <span className="tabular-metrics text-3xl font-bold text-forge-ink">Custom</span>
                  <span className="text-xs text-forge-muted">/ from $999/mo</span>
                </div>
                <ul className="mt-6 space-y-2.5 text-xs text-forge-ink">
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>25,000+ audits/month · 16+ concurrent runners</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Private-VPC npx qaforge-agent &amp; JUnit XML</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                    <span>K8s Helm/HPA, NGINX gateway &amp; Redis quotas</span>
                  </li>
                </ul>
              </div>
              <AppLink
                to="/demo"
                className="btn-press mt-7 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated text-xs font-semibold text-forge-ink hover:border-forge-accent"
              >
                <span>Book a Demo</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </AppLink>
            </div>
          </div>

          {/* Feature Comparison Table */}
          <div className="panel-surface mt-14 overflow-hidden">
            <div className="border-b border-forge-border px-5 py-4">
              <h2 className="text-sm font-semibold text-forge-ink">Plan Comparison</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-forge-border bg-forge-bg/70 text-[11px] uppercase tracking-wider text-forge-muted">
                  <tr>
                    <th className="px-5 py-3">Capability</th>
                    <th className="px-4 py-3 text-center">Starter</th>
                    <th className="px-4 py-3 text-center">Growth</th>
                    <th className="px-5 py-3 text-center">Enterprise</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-forge-border/60">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.label}>
                      <td className="px-5 py-3 font-medium text-forge-ink">{row.label}</td>
                      <td className="px-4 py-3 text-center">
                        <CellValue val={row.starter} />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <CellValue val={row.growth} />
                      </td>
                      <td className="px-5 py-3 text-center">
                        <CellValue val={row.enterprise} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* FAQ Accordion */}
          <div className="mx-auto mt-14 max-w-3xl">
            <h2 className="text-center text-xl font-bold tracking-tight text-forge-ink">
              Frequently Asked Questions
            </h2>
            <div className="mt-6 space-y-2.5">
              {FAQS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q} className="panel-surface overflow-hidden">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                      className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-xs font-semibold text-forge-ink sm:text-sm"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-forge-muted transition-transform ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-forge-border/70 px-5 py-3 text-xs leading-relaxed text-forge-muted">
                        {item.a}
                      </div>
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
