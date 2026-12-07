import { ArrowRight, Lock, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface LegalPageProps {
  topic: 'terms' | 'privacy';
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function LegalPage({ topic, theme, onToggleTheme }: LegalPageProps) {
  const isPrivacy = topic === 'privacy';

  return (
    <MarketingLayout currentPath={`/${topic}`} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border pb-6">
            <div>
              <div className="inline-flex items-center gap-1.5 rounded-full border border-forge-border bg-forge-surface px-2.5 py-0.5 text-[11px] font-medium text-forge-muted">
                {isPrivacy ? (
                  <Lock className="h-3 w-3 text-forge-accent" />
                ) : (
                  <ShieldCheck className="h-3 w-3 text-emerald-500" />
                )}
                <span>Effective December 2026</span>
              </div>
              <h1 className="mt-3 text-3xl font-bold tracking-tight text-forge-ink">
                {isPrivacy ? 'Privacy & Data Retention Policy' : 'Terms of Service'}
              </h1>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <AppLink
                to="/terms"
                className={`rounded-md border px-3 py-1.5 font-medium ${
                  !isPrivacy
                    ? 'border-forge-accent bg-sky-500/10 text-forge-ink'
                    : 'border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                }`}
              >
                Terms
              </AppLink>
              <AppLink
                to="/privacy"
                className={`rounded-md border px-3 py-1.5 font-medium ${
                  isPrivacy
                    ? 'border-forge-accent bg-sky-500/10 text-forge-ink'
                    : 'border-forge-border bg-forge-surface text-forge-muted hover:text-forge-ink'
                }`}
              >
                Privacy
              </AppLink>
            </div>
          </div>

          <article className="mt-8 space-y-6 text-sm leading-relaxed text-forge-muted">
            {isPrivacy ? (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Scope of Telemetry &amp; Artifact Capture
                  </h2>
                  <p className="mt-2">
                    QAForge captures DOM summaries, console exceptions, HTTP failure metadata,
                    before/after PNG screenshots, Playwright{' '}
                    <code className="font-mono">trace.zip</code> bundles, and WebM recordings
                    strictly for authorized target URLs configured by your workspace.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Credential Vaulting &amp; Zero Plaintext Storage
                  </h2>
                  <p className="mt-2">
                    Authentication cookies, localStorage tokens, and TOTP 2FA secrets are encrypted
                    with AES-GCM-256 (client passphrase vault or KMS envelope key wrapping) before
                    writing to browser storage or Postgres. Plaintext cookie blobs are omitted from
                    persisted storage columns.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    3. Presigned Artifacts &amp; Subprocessors
                  </h2>
                  <p className="mt-2">
                    Cloudflare R2 media artifacts are served via short-lived AWS SigV4 presigned
                    URLs (<code className="font-mono">X-Amz-Expires</code>). Infrastructure
                    subprocessors: Supabase (Postgres/Auth RLS), Fly.io / Kubernetes compute,
                    Cloudflare R2 (media artifacts), and Stripe (billing once enabled). Local
                    browser runs and IndexedDB artifacts can be purged in 1 click inside the
                    Workbench.
                  </p>
                </section>
              </>
            ) : (
              <>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    1. Authorized Testing Scope
                  </h2>
                  <p className="mt-2">
                    Customers may only configure and trigger QAForge crawls against staging,
                    preview, or production web properties they own or have explicit written
                    authorization to test.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    2. Safe-Action Guardrails &amp; SSRF Protections
                  </h2>
                  <p className="mt-2">
                    Destructive action keywords (e.g., Delete, Remove, Drop, Revoke, Cancel) and
                    out-of-domain external navigation are blocked deterministically by default
                    unless explicitly overridden by workspace administrators. Worker contexts
                    enforce private-IP and DNS-rebinding SSRF blocking in production.
                  </p>
                </section>
                <section>
                  <h2 className="text-base font-semibold text-forge-ink">
                    3. Generated Test Ownership &amp; Service Availability
                  </h2>
                  <p className="mt-2">
                    All Playwright <code className="font-mono">.spec.ts</code> files and JUnit XML
                    outputs synthesized from your audits remain 100% customer-owned with zero
                    runtime lock-in. Early Access preview workspaces are governed by documented
                    monthly run quotas.
                  </p>
                </section>
              </>
            )}
          </article>

          <div className="mt-10 border-t border-forge-border pt-6">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>Open Verification Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
