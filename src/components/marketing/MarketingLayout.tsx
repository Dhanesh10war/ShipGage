import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowRight, Command, Menu, Moon, Sun, X } from 'lucide-react';
import { BRAND } from '../../config/brand';
import { navigate } from '../../router';
import { AppLink } from '../AppLink';
import { BrandMark } from '../BrandMark';
import { CommandPalette, type CommandPaletteAction } from '../CommandPalette';

interface MarketingLayoutProps {
  currentPath: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  children: ReactNode;
}

const NAV_LINKS = [
  { to: '/platform', label: 'Platform' },
  { to: '/docs', label: 'Docs' },
  { to: '/pricing', label: 'Pricing' },
  { to: '/security', label: 'Security' },
  { to: '/demo', label: 'Demo' },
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
        label: 'Home & Live Console',
        hint: '/',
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
        id: 'nav-platform',
        label: 'Platform & Scoring Engine',
        hint: '/platform',
        section: 'Navigation',
        keywords: 'features architecture replay gate vectors',
        onSelect: () => navigate('/platform'),
      },
      {
        id: 'nav-docs',
        label: 'Documentation & Quickstart',
        hint: '/docs',
        section: 'Resources',
        keywords: 'cli mcp github action flags configuration',
        onSelect: () => navigate('/docs'),
      },
      {
        id: 'nav-pricing',
        label: 'Pricing & Compute Units',
        hint: '/pricing',
        section: 'Navigation',
        keywords: 'billing estimator cu quota plans',
        onSelect: () => navigate('/pricing'),
      },
      {
        id: 'nav-security',
        label: 'Trust & Security Architecture',
        hint: '/security',
        section: 'Resources',
        keywords: 'vault ssrf kms rls privacy isolation',
        onSelect: () => navigate('/security'),
      },
      {
        id: 'nav-demo',
        label: 'Book Technical Walkthrough',
        hint: '/demo',
        section: 'Navigation',
        onSelect: () => navigate('/demo'),
      },
      {
        id: 'nav-settings',
        label: 'Workspace Privacy & Data Deletion',
        hint: '/settings',
        section: 'Compliance',
        onSelect: () => navigate('/settings'),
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
        id: 'nav-cookies',
        label: 'Cookie & Browser Storage Policy',
        hint: '/cookies',
        section: 'Compliance',
        onSelect: () => navigate('/cookies'),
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

  const normalizedActive = currentPath === '/features' ? '/platform' : currentPath;

  return (
    <div className="min-h-screen bg-forge-bg text-forge-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-none focus:bg-forge-accent focus:px-3 focus:py-2 focus:font-mono focus:text-[11px] focus:font-light focus:uppercase focus:tracking-[0.1em] focus:text-white"
      >
        Skip to main content
      </a>

      <header className="sticky top-0 z-30 h-14 border-b border-forge-border bg-forge-bg/[0.97]">
        <div className="mx-auto flex h-full max-w-[1152px] items-center justify-between gap-2 px-[clamp(20px,5vw,64px)]">
          <div className="flex min-w-0 items-center gap-4 lg:gap-6">
            <AppLink to="/" className="flex shrink-0 items-center gap-2 sm:gap-2.5">
              <BrandMark size={20} className="h-5 w-5 shrink-0" />
              <span className="font-display text-base font-light tracking-[-0.03em] text-forge-ink sm:text-lg">
                {BRAND.name === 'ShipGage' ? (
                  <>
                    Ship<span className="text-[#6366F1]">Gage</span>
                  </>
                ) : (
                  BRAND.name
                )}
              </span>
              <span className="hidden font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted xl:inline-block">
                / v2 Gate
              </span>
            </AppLink>

            <nav
              aria-label="Primary marketing navigation"
              className="hidden items-center gap-3.5 md:flex lg:gap-5"
            >
              {NAV_LINKS.map((item) => {
                const active = normalizedActive === item.to;
                return (
                  <AppLink
                    key={item.to}
                    to={item.to}
                    className={`border-b-2 py-4 font-mono text-[11px] font-light uppercase tracking-[0.1em] transition-colors ${
                      active
                        ? 'border-[#6366F1] text-forge-ink'
                        : 'border-transparent text-forge-muted hover:text-forge-ink'
                    }`}
                  >
                    {item.label}
                  </AppLink>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick navigation palette (Ctrl+K)"
              className="btn-press hidden h-8 items-center gap-1.5 rounded-none border border-forge-border bg-forge-surface px-2.5 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink lg:inline-flex"
            >
              <Command className="h-3 w-3" aria-hidden="true" />
              <span>Cmd+K</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-none border border-forge-border bg-forge-surface text-forge-muted hover:border-forge-accent/60 hover:text-forge-ink"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <AppLink
              to="/login"
              className="hidden h-8 shrink-0 items-center whitespace-nowrap rounded-none border border-forge-border bg-forge-surface px-3 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink hover:border-forge-accent/60 sm:inline-flex"
            >
              Sign In
            </AppLink>

            <AppLink
              to="/dashboard"
              className="btn-press inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-none bg-forge-accent px-2.5 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-white hover:brightness-110 active:bg-[#4338CA] sm:gap-1.5 sm:px-3.5"
            >
              <span>Open Workbench</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </AppLink>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-marketing-nav"
              aria-label="Toggle navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-none border border-forge-border bg-forge-surface text-forge-muted md:hidden"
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
            <nav aria-label="Mobile marketing navigation" className="flex flex-col gap-1">
              {NAV_LINKS.map((item) => (
                <AppLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`rounded-none px-3 py-2 font-mono text-[11px] font-light uppercase tracking-[0.1em] ${
                    normalizedActive === item.to
                      ? 'bg-forge-elevated text-forge-ink'
                      : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-ink'
                  }`}
                >
                  {item.label}
                </AppLink>
              ))}
              <AppLink
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-none px-3 py-2 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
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

      <footer className="border-t border-forge-border bg-forge-surface px-[clamp(20px,5vw,64px)] py-12 text-forge-muted">
        <div className="mx-auto max-w-[1152px]">
          <div className="grid grid-cols-1 gap-8 border-b border-forge-border pb-10 sm:grid-cols-2 lg:grid-cols-12">
            {/* Brand & Identity */}
            <div className="space-y-2.5 lg:col-span-4">
              <div className="flex items-center gap-2">
                <BrandMark size={18} className="h-4 w-4 shrink-0" />
                <span className="font-display text-base font-light tracking-[-0.03em] text-forge-ink">
                  {BRAND.name === 'ShipGage' ? (
                    <>
                      Ship<span className="text-[#6366F1]">Gage</span>
                    </>
                  ) : (
                    BRAND.name
                  )}
                </span>
              </div>
              <p className="max-w-xs text-[13px] font-light leading-[1.6] text-forge-muted">
                Autonomous browser verification via accessibility trees, 2/2 isolated replay gates,
                and standalone Playwright synthesis.
              </p>
              <p className="pt-1 font-mono text-[11px] font-light uppercase tracking-[0.08em] text-forge-muted">
                Operator: {BRAND.legalEntity} · {BRAND.legalAddress}
              </p>
              <p className="font-mono text-[11px] font-light tracking-[0.04em] text-forge-muted">
                Support: {BRAND.supportEmail}
              </p>
            </div>

            {/* Col 1: Product */}
            <div className="space-y-3 lg:col-span-2">
              <p className="font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink">
                Product
              </p>
              <nav
                aria-label="Footer product navigation"
                className="flex flex-col gap-2 text-[13px] font-light"
              >
                <AppLink to="/" className="transition-colors hover:text-forge-ink">
                  Overview
                </AppLink>
                <AppLink to="/platform" className="transition-colors hover:text-forge-ink">
                  Platform Engine
                </AppLink>
                <AppLink to="/features" className="transition-colors hover:text-forge-ink">
                  Capabilities Spec
                </AppLink>
                <AppLink to="/pricing" className="transition-colors hover:text-forge-ink">
                  Pricing &amp; CUs
                </AppLink>
                <AppLink to="/dashboard" className="transition-colors hover:text-forge-ink">
                  Open Workbench
                </AppLink>
              </nav>
            </div>

            {/* Col 2: Resources */}
            <div className="space-y-3 lg:col-span-3">
              <p className="font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink">
                Resources
              </p>
              <nav
                aria-label="Footer resources navigation"
                className="flex flex-col gap-2 text-[13px] font-light"
              >
                <AppLink to="/docs" className="transition-colors hover:text-forge-ink">
                  Documentation &amp; CLI
                </AppLink>
                <AppLink to="/docs#ci-gate" className="transition-colors hover:text-forge-ink">
                  GitHub Action Setup
                </AppLink>
                <AppLink to="/docs#mcp-server" className="transition-colors hover:text-forge-ink">
                  MCP Stdio Tools
                </AppLink>
                <AppLink to="/demo" className="transition-colors hover:text-forge-ink">
                  Book Technical Walkthrough
                </AppLink>
                <AppLink to="/onboarding" className="transition-colors hover:text-forge-ink">
                  CI Onboarding Generator
                </AppLink>
              </nav>
            </div>

            {/* Col 3: Security & Legal */}
            <div className="space-y-3 lg:col-span-3">
              <p className="font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-ink">
                Trust, Legal &amp; Data
              </p>
              <nav
                aria-label="Footer legal navigation"
                className="flex flex-col gap-2 text-[13px] font-light"
              >
                <AppLink to="/security" className="transition-colors hover:text-forge-ink">
                  Security Architecture
                </AppLink>
                <AppLink to="/terms" className="transition-colors hover:text-forge-ink">
                  Terms of Service
                </AppLink>
                <AppLink to="/privacy" className="transition-colors hover:text-forge-ink">
                  Privacy &amp; Data Retention
                </AppLink>
                <AppLink to="/cookies" className="transition-colors hover:text-forge-ink">
                  Cookies &amp; Storage
                </AppLink>
                <AppLink to="/refunds" className="transition-colors hover:text-forge-ink">
                  Refund &amp; Billing Policy
                </AppLink>
                <AppLink to="/settings" className="transition-colors hover:text-forge-ink">
                  Account &amp; Data Deletion
                </AppLink>
              </nav>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-6 font-mono text-[11px] font-light uppercase tracking-[0.1em] text-forge-muted">
            <span>
              {BRAND.name} · MIT Open CLI / Commercial Cloud Runner · Zero Advertising Trackers
            </span>
            <span>PLAYWRIGHT + CHROMIUM · NODE 20+</span>
          </div>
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
