import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Command, Menu, Moon, Sun, X } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { navigate } from '../../router';
import { AppLink } from '../AppLink';
import { CommandPalette, type CommandPaletteAction } from '../CommandPalette';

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
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const commandActions: CommandPaletteAction[] = useMemo(
    () => [
      {
        id: 'nav-home',
        label: 'Home & Mission Control',
        section: 'Navigation',
        onSelect: () => navigate('/'),
      },
      {
        id: 'nav-workbench',
        label: 'Open Browser Workbench',
        hint: '/dashboard',
        section: 'Navigation',
        onSelect: () => navigate('/dashboard'),
      },
      {
        id: 'nav-features',
        label: 'Architecture & Features',
        hint: '/features',
        section: 'Navigation',
        onSelect: () => navigate('/features'),
      },
      {
        id: 'nav-pricing',
        label: 'Pricing & Runner Capacity',
        hint: '/pricing',
        section: 'Navigation',
        onSelect: () => navigate('/pricing'),
      },
      {
        id: 'nav-demo',
        label: 'Book Technical Walkthrough',
        hint: '/demo',
        section: 'Navigation',
        onSelect: () => navigate('/demo'),
      },
      {
        id: 'nav-privacy',
        label: 'Privacy & Data Retention Policy',
        hint: '/privacy',
        section: 'Compliance',
        onSelect: () => navigate('/privacy'),
      },
      {
        id: 'nav-terms',
        label: 'Terms of Service',
        hint: '/terms',
        section: 'Compliance',
        onSelect: () => navigate('/terms'),
      },
      {
        id: 'theme-toggle',
        label: `Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Theme`,
        section: 'Preferences',
        onSelect: onToggleTheme,
      },
    ],
    [onToggleTheme, theme]
  );

  return (
    <div className="min-h-screen bg-forge-bg text-forge-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-[4px] focus:bg-forge-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      <header className="sticky top-0 z-30 border-b border-forge-border bg-forge-surface">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <AppLink to="/" className="flex items-center gap-2.5">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="shrink-0 text-forge-accent"
              >
                <rect
                  x="3"
                  y="3"
                  width="18"
                  height="18"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path d="M12 1v5M12 18v5M1 12h5M18 12h5" stroke="currentColor" strokeWidth="1.5" />
                <rect
                  x="9.5"
                  y="9.5"
                  width="5"
                  height="5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="font-display text-lg font-semibold tracking-tight text-forge-ink">
                {BRAND.name}
              </span>
              <span className="hidden font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-forge-muted sm:inline-block">
                / Early Access
              </span>
            </AppLink>

            <nav
              aria-label="Primary marketing navigation"
              className="hidden items-center gap-5 md:flex"
            >
              {NAV_LINKS.map((item) => {
                const active = currentPath === item.to;
                return (
                  <AppLink
                    key={item.to}
                    to={item.to}
                    className={`border-b-2 py-2 text-xs font-medium transition-colors ${
                      active
                        ? 'border-forge-accent text-forge-ink'
                        : 'border-transparent text-forge-muted hover:text-forge-ink'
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
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick navigation palette (Ctrl+K)"
              className="btn-press hidden h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-bg px-2.5 font-mono text-[11px] text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink sm:inline-flex"
            >
              <Command className="h-3 w-3" aria-hidden="true" />
              <span>Cmd+K</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-forge-border bg-forge-elevated text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>

            <AppLink
              to="/login"
              className="hidden h-8 items-center rounded-[4px] border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-forge-ink hover:border-forge-accent/60 sm:inline-flex"
            >
              Sign In
            </AppLink>

            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <span>Open Workbench</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </AppLink>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-marketing-nav"
              aria-label="Toggle navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-forge-border bg-forge-elevated text-forge-muted md:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Menu className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div
            id="mobile-marketing-nav"
            className="border-t border-forge-border bg-forge-surface px-4 py-3 md:hidden"
          >
            <nav aria-label="Mobile marketing navigation" className="flex flex-col gap-1.5">
              {NAV_LINKS.map((item) => (
                <AppLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-[3px] px-3 py-2 text-xs font-medium text-forge-ink hover:bg-forge-elevated"
                >
                  {item.label}
                </AppLink>
              ))}
              <AppLink
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-[3px] px-3 py-2 text-xs font-medium text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
              >
                Sign In
              </AppLink>
            </nav>
          </div>
        )}
      </header>

      <main id="main-content" tabIndex={-1} className="outline-none">
        {children}
      </main>

      <footer className="border-t border-forge-border bg-forge-surface px-4 py-8 text-xs text-forge-muted sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-6 sm:flex-row sm:items-start">
          <div className="space-y-1">
            <p className="font-semibold text-forge-ink">{BRAND.name}</p>
            <p>2x Replay-Verified Web QA &amp; Semantic Playwright Exporter.</p>
            <p className="text-[11px]">
              Operator: {BRAND.legalEntity} · {BRAND.legalAddress} · Support: {BRAND.supportEmail}
            </p>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-5">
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
            <AppLink to="/cookies" className="hover:text-forge-ink">
              Cookies
            </AppLink>
            <AppLink to="/refunds" className="hover:text-forge-ink">
              Refunds
            </AppLink>
          </nav>
        </div>
      </footer>

      <CommandPalette
        isOpen={paletteOpen}
        theme={theme}
        actions={commandActions}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
