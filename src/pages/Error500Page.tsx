import { ArrowLeft, AlertOctagon, RotateCcw } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';

interface Error500PageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function Error500Page({ theme, onToggleTheme }: Error500PageProps) {
  return (
    <MarketingLayout currentPath="/500" theme={theme} onToggleTheme={onToggleTheme}>
      <section className="px-4 py-20 sm:px-6">
        <div className="panel-surface mx-auto max-w-xl p-8 text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-[3px] border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-rose-700 dark:text-rose-300">
            <AlertOctagon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>HTTP 500</span>
          </div>
          <h1 className="type-h2 mt-4">Unexpected Runtime Fault</h1>
          <p className="mt-3 text-sm leading-relaxed text-forge-muted">
            A temporary runtime fault interrupted this view. Saved staging configs and run artifacts
            remain intact; reload the page or return to the active workspace.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-press inline-flex h-10 items-center gap-1.5 rounded-[3px] border border-forge-border bg-forge-elevated px-4 text-xs font-semibold text-forge-ink hover:border-forge-accent"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reload Page</span>
            </button>
            <AppLink
              to="/"
              className="btn-press inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-forge-accent px-4 text-xs font-semibold text-white hover:brightness-110"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Return Home</span>
            </AppLink>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
