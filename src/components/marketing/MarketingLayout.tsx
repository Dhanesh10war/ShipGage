import { useState, type ReactNode } from 'react';
import { ArrowRight, Menu, Moon, Sun, X } from 'lucide-react';
import { AppLink } from '../AppLink';

interface MarketingLayoutProps {
  currentPath: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  children: ReactNode;
}

const NAV_LINKS = [
  { to: '/features', label: 'Features' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/demo', label: 'Book a Demo' },
] as const;

export function MarketingLayout({
  currentPath,
  theme,
  onToggleTheme,
  children,
}: MarketingLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="min-h-screen bg-forge-bg text-forge-ink">
      <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <AppLink to="/" className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated text-forge-accent shadow-sm">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.75" />
                  <path
                    d="M12 2v4M12 18v4M2 12h4M18 12h4"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                  />
                  <path
                    d="M9.5 12.2l1.8 1.8 3.6-3.8"
                    stroke="#10b981"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
              <span className="text-[15px] font-bold tracking-tight text-forge-ink">QAForge</span>
              <span className="hidden rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-700 sm:inline-block dark:text-amber-300">
                Invite Preview
              </span>
            </AppLink>

            <nav
              aria-label="Primary marketing navigation"
              className="hidden items-center gap-1 md:flex"
            >
              {NAV_LINKS.map((item) => {
                const active = currentPath === item.to;
                return (
                  <AppLink
                    key={item.to}
                    to={item.to}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-forge-elevated text-forge-ink'
                        : 'text-forge-muted hover:text-forge-ink'
                    }`}
                  >
                    {item.label}
                  </AppLink>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="btn-press inline-flex h-9 w-9 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>

            <AppLink
              to="/login"
              className="hidden h-9 items-center rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent/60 sm:inline-flex"
            >
              Sign In
            </AppLink>

            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg bg-forge-accent px-3.5 text-xs font-semibold text-white shadow-sm hover:brightness-110"
            >
              <span>Start Free</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </AppLink>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-forge-border bg-forge-elevated text-forge-muted md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="border-t border-forge-border bg-forge-surface px-4 py-3 md:hidden">
            <nav className="flex flex-col gap-1.5">
              {NAV_LINKS.map((item) => (
                <AppLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-3 py-2 text-xs font-medium text-forge-ink hover:bg-forge-elevated"
                >
                  {item.label}
                </AppLink>
              ))}
              <AppLink
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-md px-3 py-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
              >
                Sign In
              </AppLink>
            </nav>
          </div>
        )}
      </header>

      <main>{children}</main>

      <footer className="border-t border-forge-border bg-forge-surface/60 px-4 py-8 text-xs text-forge-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-6 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold text-forge-ink">QAForge</p>
            <p className="mt-1">
              2x Replay-Verified Bug Catcher &amp; Semantic Playwright Exporter.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <AppLink to="/features" className="hover:text-forge-ink">
              Features
            </AppLink>
            <AppLink to="/pricing" className="hover:text-forge-ink">
              Pricing
            </AppLink>
            <AppLink to="/demo" className="hover:text-forge-ink">
              Book a Demo
            </AppLink>
            <AppLink to="/dashboard" className="hover:text-forge-ink">
              Workbench
            </AppLink>
            <AppLink to="/terms" className="hover:text-forge-ink">
              Terms
            </AppLink>
            <AppLink to="/privacy" className="hover:text-forge-ink">
              Privacy
            </AppLink>
          </div>
        </div>
      </footer>
    </div>
  );
}
