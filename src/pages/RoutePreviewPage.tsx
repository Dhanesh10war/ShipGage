import { ArrowRight, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface RoutePreviewPageProps {
  pathname: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const ROUTE_COPY: Record<
  string,
  { title: string; subtitle: string; bullets: string[]; primaryTo: string; primaryLabel: string }
> = {
  '/features': {
    title: 'QAForge Technical Capabilities',
    subtitle:
      '5-vector bug discovery, 2/2 Replay Gate verification, root-cause diagnostics, and semantic .spec.ts synthesis.',
    bullets: [
      'Vector coverage: Console TypeErrors, HTTP 4xx/5xx requests, Dead-End CTAs & infinite spinners, 390px/Desktop overlaps, WCAG labels.',
      '2/2 Replay Gate runs every candidate defect across two fresh isolated browser contexts.',
      'Exports editable @playwright/test files with optional resolveResilient() fallback locators and test.step() blocks.',
    ],
    primaryTo: '/dashboard',
    primaryLabel: 'Try Live Workbench',
  },
  '/demo': {
    title: 'Request an Enterprise Pilot & VPC Demo',
    subtitle:
      'Private-VPC Chromium workers, Kubernetes autoscaling, AES-GCM-256 auth/TOTP vaults, and GitHub/Linear workflow automation.',
    bullets: [
      'Private VPC runner via `npx qaforge-agent --url ... --junit reports/qaforge.xml --fail-on-defect`.',
      'Kubernetes HPA + NGINX Gateway + Upstash Redis rate limiting ready out of the box.',
      'Reach out to founders@qaforge.dev or run the interactive browser workbench right now.',
    ],
    primaryTo: '/dashboard',
    primaryLabel: 'Open Interactive Sandbox',
  },
  '/terms': {
    title: 'Terms of Service',
    subtitle: 'Authorization boundaries and safe execution policies for QAForge.',
    bullets: [
      'Customers may only execute audits against staging, preview, or production targets they own or are explicitly authorized to test.',
      'Destructive UI mutation blocking (Delete, Cancel, Drop, Revoke) is enabled by default on all targets.',
    ],
    primaryTo: '/dashboard',
    primaryLabel: 'Return to Workbench',
  },
  '/privacy': {
    title: 'Privacy, Retention & Subprocessors',
    subtitle: 'Zero plaintext cookie storage and presigned artifact isolation.',
    bullets: [
      'Authentication cookies and TOTP seeds are AES-GCM-256 encrypted (or KMS envelope wrapped) at rest.',
      'Cloudflare R2 trace.zip and WebM artifacts use short-lived AWS SigV4 presigned URLs.',
      'Purge local IndexedDB and browser history in 1 click inside Sync & Data controls.',
    ],
    primaryTo: '/dashboard',
    primaryLabel: 'Manage Sync & Data',
  },
};

export function RoutePreviewPage({ pathname, theme, onToggleTheme }: RoutePreviewPageProps) {
  const info = ROUTE_COPY[pathname] ?? {
    title: 'QAForge Workspace Portal',
    subtitle:
      'During Early Access Preview, all core bug catching, replay verification, and Playwright exports are available directly inside the Workbench.',
    bullets: [
      'Workspace Auth, Team RBAC, CI API Keys, and Early Access Invite Codes live inside Sync & Data in the Workbench.',
      'Dedicated full-page Auth, Onboarding Wizard, Settings, and Billing routes arrive in the next release wave.',
    ],
    primaryTo: '/dashboard',
    primaryLabel: 'Open Workbench',
  };

  return (
    <MarketingLayout currentPath={pathname} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="panel-surface mx-auto max-w-3xl p-6 sm:p-8">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-forge-border bg-forge-bg px-2.5 py-1 text-[11px] font-medium text-forge-muted">
            {pathname === '/privacy' ? (
              <Lock className="h-3.5 w-3.5 text-forge-accent" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            )}
            <span className="font-mono">{pathname}</span>
          </div>

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-forge-ink">{info.title}</h1>
          <p className="mt-2 text-sm text-forge-muted">{info.subtitle}</p>

          <ul className="mt-6 space-y-2.5 text-xs text-forge-ink sm:text-sm">
            {info.bullets.map((bullet) => (
              <li key={bullet} className="panel-inset flex items-start gap-2.5 p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <AppLink
              to={info.primaryTo}
              className="btn-press inline-flex h-10 items-center gap-2 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>{info.primaryLabel}</span>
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
