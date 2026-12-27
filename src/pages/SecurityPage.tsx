import { ArrowRight } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { TrustBoundaryDiagram } from '../components/marketing/TrustBoundaryDiagram';
import { BRAND } from '../config/brand';

interface SecurityPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const SECURITY_CONTROLS = [
  {
    code: 'CTRL-01',
    area: 'Network & SSRF Isolation',
    rule: 'DNS-pinned IP check on outbound targets and every redirect hop',
    detail:
      'Blocks RFC1918 private subnets, 127.0.0.1 loopback, 169.254.169.254 cloud metadata, CGNAT ranges, and non-HTTP/HTTPS schemes unless explicit private VPC flags are enabled.',
    source: 'src/engine/urlSecurity.ts · worker/networkGuard.mjs',
  },
  {
    code: 'CTRL-02',
    area: 'Credential & Session Encryption',
    rule: 'AES-GCM-256 vault with per-record key wrapping',
    detail:
      'Uploaded Playwright storageState JSON and TOTP 2FA secrets never touch disk or database columns in plaintext and are stripped from persisted events.',
    source: 'src/engine/authInjector.ts · worker/kmsVault.mjs',
  },
  {
    code: 'CTRL-03',
    area: 'Automatic Secret Redaction',
    rule: 'Zero raw Authorization, Cookie, Set-Cookie, or token query parameters in logs',
    detail:
      'Both client error boundaries and worker structured loggers scrub Bearer tokens, API keys, passwords, and sensitive URL query params before serialization.',
    source: 'src/engine/urlSecurity.ts · worker/telemetry/observability.mjs',
  },
  {
    code: 'CTRL-04',
    area: 'Destructive Action & Patch Guardrails',
    rule: 'Read-only defaults + <= 40-line git apply --check gate',
    detail:
      'Interactive exploration skips buttons matching delete, destroy, remove, drop, or revoke by default, and synthesized fix patches never touch .github/**, lockfiles, or env configs.',
    source: 'src/engine/crawlPolicy.ts · src/engine/patchSynthesizer.ts',
  },
] as const;

export function SecurityPage({ theme, onToggleTheme }: SecurityPageProps) {
  return (
    <MarketingLayout currentPath="/security" theme={theme} onToggleTheme={onToggleTheme}>
      <section className="instrument-grid border-b border-forge-border px-4 py-12 sm:px-6 lg:py-16">
        <div className="mx-auto max-w-7xl">
          <div className="ledger-kicker border-b border-forge-border pb-2.5">
            <span className="h-2 w-2 bg-forge-passed" aria-hidden="true" />
            <span>Trust &amp; Isolation Architecture · Verifiable Controls</span>
          </div>
          <h1 className="type-hero mt-6 max-w-4xl">
            Isolation by construction, audited in source code
          </h1>
          <p className="type-lead mt-4">
            {BRAND.name} operates ephemeral Chromium contexts with SSRF IP-pinning, AES-GCM-256
            session encryption, automatic secret scrubbing, and explicit human approval for code
            changes.
          </p>
        </div>
      </section>

      <section className="border-b border-forge-border bg-forge-surface px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="mb-8 max-w-2xl">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Interactive Boundary Map
            </p>
            <h2 className="type-h2 mt-2">
              Explore sandbox containment across execution, vaulting, and PR mutations
            </h2>
          </div>
          <TrustBoundaryDiagram />
        </div>
      </section>

      <section className="border-b border-forge-border px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <div className="max-w-2xl">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Verifiable Safeguards
            </p>
            <h2 className="type-h2 mt-2">Enforced Security Invariants</h2>
          </div>

          <div className="mt-8 divide-y divide-forge-border border-y border-forge-border">
            {SECURITY_CONTROLS.map((ctrl) => (
              <div key={ctrl.code} className="grid grid-cols-1 gap-4 py-6 lg:grid-cols-12 lg:gap-8">
                <div className="lg:col-span-4">
                  <span className="font-mono text-[11px] font-semibold text-forge-accent">
                    {ctrl.code}
                  </span>
                  <h3 className="mt-1 text-base font-semibold text-forge-ink">{ctrl.area}</h3>
                  <p className="mt-1 font-mono text-[11px] text-forge-muted">{ctrl.source}</p>
                </div>
                <div className="space-y-1.5 lg:col-span-8">
                  <p className="text-sm font-medium text-forge-ink">{ctrl.rule}</p>
                  <p className="text-xs leading-relaxed text-forge-muted sm:text-sm">
                    {ctrl.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-4 py-16 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              Private VPC &amp; Data Control
            </p>
            <h2 className="type-h2 mt-2">Need self-hosted Kubernetes workers or a walkthrough?</h2>
            <p className="mt-1.5 text-sm text-forge-muted">
              Security questions and deletion requests are handled directly by {BRAND.legalEntity} (
              {BRAND.supportEmail}).
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <AppLink
              to="/settings"
              className="btn-press inline-flex h-10 items-center rounded-[3px] border border-forge-border bg-forge-surface px-4 text-xs font-medium text-forge-ink hover:border-forge-accent sm:text-sm"
            >
              Self-Serve Data Deletion
            </AppLink>
            <AppLink
              to="/demo"
              className="btn-press inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-forge-accent px-5 text-xs font-semibold text-white hover:brightness-110 sm:text-sm"
            >
              <span>Schedule Security Review</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
