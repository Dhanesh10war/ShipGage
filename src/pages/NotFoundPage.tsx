import { ArrowLeft, Compass, LayoutDashboard } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface NotFoundPageProps {
  pathname: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function NotFoundPage({ pathname, theme, onToggleTheme }: NotFoundPageProps) {
  return (
    <MarketingLayout currentPath={pathname} theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-20 sm:px-6">
        <div className="panel-surface mx-auto max-w-xl p-8 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-[3px] border border-forge-border bg-forge-elevated px-2.5 py-1 font-mono text-xs font-semibold text-forge-accent">
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>HTTP 404</span>
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-forge-ink sm:text-3xl">
            Route Not Found
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-forge-muted">
            No workspace screen matches{' '}
            <code className="rounded bg-forge-elevated px-1.5 py-0.5 font-mono text-xs text-forge-ink">
              {pathname}
            </code>
            . Verify the URL or jump back to an active ShipGage view.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <AppLink to="/" className="btn-secondary gap-1.5 px-4 py-2 text-xs font-semibold">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Return Home
            </AppLink>
            <AppLink
              to="/dashboard"
              className="btn-primary gap-1.5 px-4 py-2 text-xs font-semibold"
            >
              <LayoutDashboard className="h-3.5 w-3.5" aria-hidden="true" />
              Open Workbench
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
