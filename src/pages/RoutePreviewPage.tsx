import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface RoutePreviewPageProps {
  pathname: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function RoutePreviewPage({ pathname, theme, onToggleTheme }: RoutePreviewPageProps) {
  return (
    <MarketingLayout currentPath={pathname} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-14 sm:px-6">
        <div className="panel-surface mx-auto max-w-3xl p-6 sm:p-8">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-forge-border bg-forge-bg px-2.5 py-1 text-[11px] font-medium text-forge-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span className="font-mono">{pathname}</span>
          </div>

          <h1 className="mt-4 text-2xl font-bold tracking-tight text-forge-ink">
            QAForge Workspace Controls
          </h1>
          <p className="mt-2 text-sm text-forge-muted">
            During Early Access Preview, OAuth sign-in, team CI API keys, Early Access invite codes,
            and sandbox verification live directly inside the Workbench.
          </p>

          <ul className="mt-6 space-y-2.5 text-xs text-forge-ink sm:text-sm">
            <li className="panel-inset flex items-start gap-2.5 p-3">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>
                Use Sync &amp; Data inside the Workbench for GitHub/Google OAuth, CI API keys, and
                quota telemetry.
              </span>
            </li>
            <li className="panel-inset flex items-start gap-2.5 p-3">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              <span>
                Dedicated full-page Auth, Onboarding, Settings, and Billing views are scheduled in
                Phase C.
              </span>
            </li>
          </ul>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-10 items-center gap-2 rounded-lg bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>Open Workbench</span>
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
