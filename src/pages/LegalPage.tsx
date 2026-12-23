import { ArrowRight, Cookie, CreditCard, Lock, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { BRAND } from '../config/brand';

export type LegalPageTopic = 'terms' | 'privacy' | 'cookies' | 'refunds';

interface LegalPageProps {
  topic: LegalPageTopic;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const TOPICS: ReadonlyArray<{ id: LegalPageTopic; to: string; label: string }> = [
  { id: 'terms', to: '/terms', label: 'Terms' },
  { id: 'privacy', to: '/privacy', label: 'Privacy' },
  { id: 'cookies', to: '/cookies', label: 'Cookies & Storage' },
  { id: 'refunds', to: '/refunds', label: 'Refunds & Billing' },
];

export function LegalPage({ topic, theme, onToggleTheme }: LegalPageProps) {
  const hasConfiguredEmail = !BRAND.supportEmail.startsWith('[TO FILL');
  const hasConfiguredAddress = !BRAND.legalAddress.startsWith('[TO FILL');
  const contactEmail = hasConfiguredEmail
    ? BRAND.supportEmail
    : '[TO FILL: privacy@yourdomain.com]';
  const billingEmail = hasConfiguredEmail
    ? BRAND.supportEmail
    : '[TO FILL: billing@yourdomain.com]';

  const titleMap: Record<LegalPageTopic, string> = {
    terms: 'Terms of Service',
    privacy: 'Privacy & Data Retention Policy',
    cookies: 'Cookie & Browser Storage Policy',
    refunds: 'Refund & Subscription Cancellation Policy',
  };

  return (
    <MarketingLayout currentPath={`/${topic}`} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-forge-border pb-6">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-[3px] border border-forge-border bg-forge-surface px-2.5 py-0.5 font-mono text-[11px] font-medium text-forge-muted">
                {topic === 'privacy' ? (
                  <Lock className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                ) : topic === 'cookies' ? (
                  <Cookie className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                ) : topic === 'refunds' ? (
                  <CreditCard className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="h-3 w-3 text-forge-accent" aria-hidden="true" />
                )}
                <span>Last Updated: December 23, 2026</span>
              </div>
              <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-forge-ink">
                {titleMap[topic]}
              </h1>
            </div>

            <nav
              aria-label="Legal policy sections"
              className="flex flex-wrap items-center gap-2 text-xs"
            >
              {TOPICS.map((item) => (
                <AppLink
                  key={item.id}
                  to={item.to}
                  aria-current={topic === item.id ? 'page' : undefined}
                  className={`rounded-[3px] border px-3 py-1.5 font-medium ${
                    topic === item.id
                      ? 'border-forge-accent bg-forge-accent/10 text-forge-ink'
                      : 'border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                  }`}
                >
                  {item.label}
                </AppLink>
              ))}
            </nav>
          </div>

          <div className="mt-6 rounded-[4px] border border-forge-border bg-forge-surface p-4 text-xs text-forge-muted">
            <p className="font-semibold text-forge-ink">
              Service Operator &amp; Legal Contact ({BRAND.name})
            </p>
            <p className="mt-1">
              Operator: <span className="font-mono text-forge-ink">{BRAND.legalEntity}</span> ·
              Registered Address:{' '}
              <span className="font-mono text-forge-ink">{BRAND.legalAddress}</span> · Support &amp;
              Privacy Requests:{' '}
              <span className="font-mono text-forge-ink">{BRAND.supportEmail}</span>
            </p>
          </div>

          <article className="mt-8 space-y-6 text-sm leading-relaxed text-forge-muted">
            {topic === 'privacy' && (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Data We Collect &amp; Why
                  </h2>
                  <p className="mt-2">
                    When you use {BRAND.name}, we process only the information required to run
                    audits, authenticate your workspace, and prevent abuse:
                  </p>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5">
                    <li>
                      <strong className="text-forge-ink">Account &amp; Workspace Data:</strong> Work
                      email, Supabase user ID, workspace/organization name, member roles, and hashed
                      CI API key prefixes (<code className="font-mono">SHA-256</code>).
                    </li>
                    <li>
                      <strong className="text-forge-ink">Staging Target &amp; Auth Vaults:</strong>{' '}
                      Target URLs, domain allowlists, and optional staging cookies or RFC 6238 TOTP
                      seeds, encrypted via AES-GCM-256 before persistence and decrypted only in
                      worker memory during a run.
                    </li>
                    <li>
                      <strong className="text-forge-ink">Audit Artifacts:</strong> DOM summaries,
                      console/network failures, screenshots, Playwright{' '}
                      <code className="font-mono">trace.zip</code> bundles, WebM replays, and
                      optional pilot inquiry submissions. Secrets and query tokens matching
                      sensitive patterns are scrubbed prior to share-snapshot or database
                      persistence.
                    </li>
                  </ul>
                </section>

                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Where Data Is Stored &amp; Subprocessors
                  </h2>
                  <p className="mt-2">
                    In Sandbox mode, configurations and runs remain strictly in your local browser (
                    <code className="font-mono">localStorage</code>,{' '}
                    <code className="font-mono">sessionStorage</code>, and{' '}
                    <code className="font-mono">IndexedDB</code>). When cloud sync or remote workers
                    are connected, active infrastructure subprocessors include: Supabase (Postgres
                    database and authentication with Row-Level Security), Cloudflare R2 (presigned
                    private artifact storage via <code className="font-mono">X-Amz-Expires</code>),
                    Fly.io / Kubernetes worker compute, Stripe (billing when enabled), and optional
                    integrations explicitly triggered by you (GitHub API, Linear GraphQL, Slack
                    webhooks, or Google Gemini Vision for screenshot triage).
                  </p>
                </section>

                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    3. Retention, Deletion &amp; Your Rights
                  </h2>
                  <p className="mt-2">
                    You can purge cached runs, clear all local browser workspace data, opt out of
                    local telemetry events, or delete cloud workspace projects/revoke CI keys at any
                    time in{' '}
                    <AppLink to="/settings" className="text-forge-accent underline">
                      Settings &amp; Privacy Controls
                    </AppLink>
                    . To request complete account erasure under GDPR/CCPA/applicable law (or access,
                    correction, or export of server-side auth records), contact{' '}
                    {hasConfiguredEmail ? (
                      <a
                        href={`mailto:${contactEmail}`}
                        className="font-mono text-forge-accent underline"
                      >
                        {contactEmail}
                      </a>
                    ) : (
                      <span className="font-mono text-forge-ink">{contactEmail}</span>
                    )}
                    . Share links can be revoked immediately from the Workbench; presigned media
                    URLs expire automatically within 10 minutes.
                  </p>
                </section>

                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    4. Minimum Age Eligibility
                  </h2>
                  <p className="mt-2">
                    {BRAND.name} is built for commercial engineering and QA workflows and is not
                    intended for or directed to individuals under 18 (or the age of digital consent
                    in your jurisdiction). We do not knowingly collect personal data from children.
                  </p>
                </section>
              </>
            )}

            {topic === 'terms' && (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Authorized Testing Scope &amp; Eligibility
                  </h2>
                  <p className="mt-2">
                    You must be at least 18 years old and authorized to act on behalf of your
                    organization to create an account. Customers may configure and trigger{' '}
                    {BRAND.name} crawls only against staging, preview, or production applications
                    they own or hold explicit permission to test.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Safe-Action Guardrails &amp; SSRF Protections
                  </h2>
                  <p className="mt-2">
                    Destructive action labels (such as Delete, Remove, Drop, Revoke, and Cancel) and
                    out-of-domain navigation are blocked by default unless explicitly permitted by
                    workspace administrators. Worker nodes enforce private-IP and DNS-rebinding SSRF
                    blocks in production.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    3. Generated Code Ownership, Quotas &amp; Liability
                  </h2>
                  <p className="mt-2">
                    All Playwright <code className="font-mono">.spec.ts</code> files and JUnit XML
                    outputs exported from your audits remain customer-owned with no proprietary
                    runtime lock-in. Monthly run quotas apply per plan tier. The service is provided
                    &ldquo;as is&rdquo; during Early Access; operator liability and governing law
                    are governed by{' '}
                    {hasConfiguredAddress ? (
                      <span className="text-forge-ink">
                        applicable law in {BRAND.legalAddress}, with aggregate liability capped at
                        fees paid in the preceding 12 months
                      </span>
                    ) : (
                      <span className="font-mono text-forge-ink">
                        [TO FILL: Governing Law, Venue &amp; Liability Cap]
                      </span>
                    )}
                    .
                  </p>
                </section>
              </>
            )}

            {topic === 'cookies' && (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Zero Third-Party Tracking Cookies or Ad SDKs
                  </h2>
                  <p className="mt-2">
                    {BRAND.name} does not set third-party advertising cookies and loads no external
                    analytics trackers (no Google Analytics, Meta Pixel, PostHog, or session ad-tech
                    SDKs). Because non-essential third-party tracking cookies are absent, a
                    cross-site tracking consent banner is not required.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Strictly Necessary First-Party Storage
                  </h2>
                  <ul className="mt-2 list-disc space-y-1.5 pl-5">
                    <li>
                      <code className="font-mono text-forge-ink">qaforge_supabase_session_v1</code>{' '}
                      &amp;{' '}
                      <code className="font-mono text-forge-ink">qaforge_supabase_config_v1</code>:
                      Keeps you signed in to your connected Supabase workspace.
                    </li>
                    <li>
                      <code className="font-mono text-forge-ink">qaforge_early_access_pass_v1</code>{' '}
                      (<code className="font-mono">sessionStorage</code>): Holds your session pass
                      code for remote worker requests.
                    </li>
                    <li>
                      <code className="font-mono text-forge-ink">qaforge_projects_v1</code>,{' '}
                      <code className="font-mono text-forge-ink">qaforge_runs_v1</code>, &amp;{' '}
                      <code className="font-mono text-forge-ink">qaforge_db</code> (IndexedDB):
                      Stores encrypted project auth payloads and local sandbox audit runs.
                    </li>
                    <li>
                      <code className="font-mono text-forge-ink">qaforge.theme</code>: Preserves
                      your selected light or dark interface preference.
                    </li>
                  </ul>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    3. Optional First-Party Telemetry &amp; Form Storage
                  </h2>
                  <p className="mt-2">
                    <code className="font-mono text-forge-ink">qaforge_analytics_v1</code> stores
                    local UI action counts (no PII or external beacons) solely inside your browser.
                    You can opt out and clear stored events at any time in{' '}
                    <AppLink to="/settings" className="text-forge-accent underline">
                      Settings &amp; Privacy Controls
                    </AppLink>
                    . Optional sandbox demo inquiries (
                    <code className="font-mono text-forge-ink">qaforge.demo_requests.v1</code>) and
                    offline team invite lists (
                    <code className="font-mono text-forge-ink">qaforge.local_team_invites.v1</code>)
                    stay local until cleared.
                  </p>
                </section>
              </>
            )}

            {topic === 'refunds' && (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Plan Billing &amp; Cancellation
                  </h2>
                  <p className="mt-2">
                    Starter Sandbox ($0/month) requires no payment card. When paid Stripe billing is
                    enabled (`Growth` monthly or annual, or custom `Enterprise`), subscriptions
                    renew automatically each billing cycle at the rate shown prior to checkout, plus
                    applicable taxes calculated by Stripe. You can cancel anytime via the Stripe
                    Customer Portal in{' '}
                    <AppLink to="/settings/billing" className="text-forge-accent underline">
                      Billing &amp; Quota
                    </AppLink>
                    ; cancellation stops future renewals and preserves access through the end of the
                    paid period.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Refund Eligibility &amp; Requests
                  </h2>
                  <p className="mt-2">
                    Policy terms for initial subscription purchases, annual prorations, and billing
                    disputes:{' '}
                    {hasConfiguredEmail ? (
                      <span className="text-forge-ink">
                        refunds for initial subscription purchases and duplicate charges are
                        reviewed upon request to{' '}
                        <a
                          href={`mailto:${billingEmail}`}
                          className="font-mono text-forge-accent underline"
                        >
                          {billingEmail}
                        </a>{' '}
                        with your organization ID
                      </span>
                    ) : (
                      <span className="font-mono text-forge-ink">
                        [TO FILL: e.g., Full refund within 14 days of initial Growth purchase; email
                        billing@yourdomain.com with your organization ID]
                      </span>
                    )}
                    . For duplicate charges or unauthorized billing errors, contact{' '}
                    {hasConfiguredEmail ? (
                      <a
                        href={`mailto:${billingEmail}`}
                        className="font-mono text-forge-accent underline"
                      >
                        {billingEmail}
                      </a>
                    ) : (
                      <span className="font-mono text-forge-ink">{billingEmail}</span>
                    )}
                    .
                  </p>
                </section>
              </>
            )}
          </article>

          <div className="mt-10 border-t border-forge-border pt-6">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>Open Verification Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
