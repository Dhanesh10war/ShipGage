import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Lock,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface DemoPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const DEMO_STORAGE_KEY = 'qaforge.demo_requests.v1';

const PILOT_SLOTS = [
  'Tomorrow · 10:00 AM UTC',
  'Tomorrow · 3:00 PM UTC',
  'This Week · Flexible Technical Walkthrough',
] as const;

export function DemoPage({ theme, onToggleTheme }: DemoPageProps) {
  const [name, setName] = useState('');
  const [workEmail, setWorkEmail] = useState('');
  const [companySize, setCompanySize] = useState('11-50 engineers');
  const [primaryUseCase, setPrimaryUseCase] = useState('PR Merge Gate & Playwright Export');
  const [stagingUrl, setStagingUrl] = useState('');
  const [preferredSlot, setPreferredSlot] = useState<string>(PILOT_SLOTS[0]);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    name: string;
    workEmail: string;
    companySize: string;
    primaryUseCase: string;
    preferredSlot: string;
  } | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(workEmail.trim())) {
      setError('Please enter a valid work email address.');
      return;
    }

    const record = {
      name: name.trim(),
      workEmail: workEmail.trim(),
      companySize,
      primaryUseCase,
      stagingUrl: stagingUrl.trim(),
      preferredSlot,
      requestedAt: new Date().toISOString(),
    };

    try {
      const existing = JSON.parse(window.localStorage.getItem(DEMO_STORAGE_KEY) || '[]');
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify([record, ...existing]));
    } catch {
      // Ignore storage quota errors
    }

    setSubmitted(record);
  };

  return (
    <MarketingLayout currentPath="/demo" theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Left Column: Enterprise Value Props & Trust Signals */}
          <div className="lg:col-span-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-forge-border bg-forge-surface px-3 py-1 text-[11px] font-medium text-forge-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Founding Partner Pilot · Limited Early Access</span>
            </div>

            <h1 className="mt-4 text-3xl font-bold tracking-tight text-forge-ink">
              Book a technical walkthrough with QAForge engineering
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-forge-muted">
              Configure your first staging URL live, walk through AES-GCM-256 authenticated flows,
              and benchmark QAForge against your existing E2E suite.
            </p>

            <div className="mt-8 space-y-3.5">
              <div className="panel-inset flex items-start gap-3 p-4">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <div>
                  <h2 className="text-xs font-semibold text-forge-ink">
                    Zero Plaintext Auth &amp; SSRF-Guarded Workers
                  </h2>
                  <p className="mt-1 text-xs text-forge-muted">
                    Cookies and RFC 6238 TOTP seeds stay AES-GCM encrypted; outbound requests block
                    private-IP metadata endpoints automatically.
                  </p>
                </div>
              </div>

              <div className="panel-inset flex items-start gap-3 p-4">
                <Server className="mt-0.5 h-4 w-4 shrink-0 text-sky-500" />
                <div>
                  <h2 className="text-xs font-semibold text-forge-ink">
                    Cloud Hosted or Private-VPC Kubernetes
                  </h2>
                  <p className="mt-1 text-xs text-forge-muted">
                    Run on Fly.io managed Chromium workers, or deploy Docker + NGINX Gateway + K8s
                    HPA inside your own VPC.
                  </p>
                </div>
              </div>

              <div className="panel-inset flex items-start gap-3 p-4">
                <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <div>
                  <h2 className="text-xs font-semibold text-forge-ink">
                    Direct CI/CD Integration in 5 Minutes
                  </h2>
                  <p className="mt-1 text-xs text-forge-muted">
                    Trigger PR audits via GitHub webhooks, export JUnit XML, or run{' '}
                    <code className="font-mono">npx qaforge-agent</code>.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Lead Capture & Slot Selector */}
          <div className="lg:col-span-7">
            <div className="panel-surface p-6 sm:p-8">
              {submitted ? (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-5 w-5" />
                    <h2 className="text-base font-bold text-forge-ink">
                      Demo Request Recorded for {submitted.name}
                    </h2>
                  </div>
                  <p className="text-xs leading-relaxed text-forge-muted">
                    We logged your pilot configuration for{' '}
                    <strong className="text-forge-ink">{submitted.workEmail}</strong> (
                    {submitted.companySize} · {submitted.primaryUseCase}) targeting slot{' '}
                    <strong className="text-forge-ink">{submitted.preferredSlot}</strong>.
                  </p>
                  <div className="panel-inset p-4 text-xs text-forge-muted">
                    Want to test QAForge immediately while waiting for your invite code? Launch any
                    interactive regression target directly in the browser sandbox.
                  </div>
                  <div className="flex flex-wrap gap-3 pt-2">
                    <AppLink
                      to="/dashboard"
                      className="btn-press inline-flex h-10 items-center gap-2 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
                    >
                      <span>Launch Live Workbench</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </AppLink>
                    <button
                      type="button"
                      onClick={() => setSubmitted(null)}
                      className="btn-press h-10 rounded-lg border border-forge-border px-4 text-xs font-medium text-forge-ink hover:border-forge-accent"
                    >
                      Submit Another Request
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                  <div>
                    <h2 className="text-base font-semibold text-forge-ink">
                      Request Pilot &amp; Live Demo
                    </h2>
                    <p className="mt-1 text-forge-muted">
                      Share your stack details below so we can provision an Early Access invite
                      code.
                    </p>
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-200"
                    >
                      {error}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="demo-name"
                        className="mb-1.5 block font-medium text-forge-ink"
                      >
                        Full Name
                      </label>
                      <input
                        id="demo-name"
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Alex Rivera"
                        className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="demo-email"
                        className="mb-1.5 block font-medium text-forge-ink"
                      >
                        Work Email
                      </label>
                      <input
                        id="demo-email"
                        type="email"
                        value={workEmail}
                        onChange={(e) => setWorkEmail(e.target.value)}
                        placeholder="alex@company.com"
                        className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="demo-company-size"
                        className="mb-1.5 block font-medium text-forge-ink"
                      >
                        Company Size
                      </label>
                      <select
                        id="demo-company-size"
                        value={companySize}
                        onChange={(e) => setCompanySize(e.target.value)}
                        className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                      >
                        <option value="1-10 engineers">1-10 engineers</option>
                        <option value="11-50 engineers">11-50 engineers</option>
                        <option value="51-250 engineers">51-250 engineers</option>
                        <option value="250+ engineers">250+ engineers</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="demo-use-case"
                        className="mb-1.5 block font-medium text-forge-ink"
                      >
                        Primary Use Case
                      </label>
                      <select
                        id="demo-use-case"
                        value={primaryUseCase}
                        onChange={(e) => setPrimaryUseCase(e.target.value)}
                        className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 text-forge-ink outline-none focus:border-forge-accent"
                      >
                        <option value="PR Merge Gate & Playwright Export">
                          PR Merge Gate &amp; Playwright Export
                        </option>
                        <option value="Checkout & Auth Flow Monitoring">
                          Checkout &amp; Auth Flow Monitoring
                        </option>
                        <option value="Mobile 390px Visual Regression">
                          Mobile 390px Visual Regression
                        </option>
                        <option value="Self-Hosted VPC / Kubernetes Runner">
                          Self-Hosted VPC / Kubernetes Runner
                        </option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="demo-staging-url"
                      className="mb-1.5 block font-medium text-forge-ink"
                    >
                      Target Staging URL (optional)
                    </label>
                    <input
                      id="demo-staging-url"
                      type="text"
                      value={stagingUrl}
                      onChange={(e) => setStagingUrl(e.target.value)}
                      placeholder="https://staging.yourapp.com"
                      className="h-9 w-full rounded-lg border border-forge-border bg-forge-bg px-3 font-mono text-forge-ink outline-none focus:border-forge-accent"
                    />
                  </div>

                  {/* Lightweight Scheduling Window Selector */}
                  <div className="panel-inset p-3.5">
                    <div className="mb-2 flex items-center gap-1.5 font-semibold text-forge-ink">
                      <Calendar className="h-3.5 w-3.5 text-forge-accent" />
                      <span>Preferred Scheduling Window</span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {PILOT_SLOTS.map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setPreferredSlot(slot)}
                          className={`btn-press rounded-md border px-2.5 py-2 text-left text-[11px] font-medium ${
                            preferredSlot === slot
                              ? 'border-forge-accent bg-sky-500/10 text-forge-ink'
                              : 'border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                          }`}
                        >
                          {slot}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="btn-press inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-forge-accent px-5 text-xs font-semibold text-white shadow-sm hover:brightness-110"
                  >
                    <span>Book Pilot Demo</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
