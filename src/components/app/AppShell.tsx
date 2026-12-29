import { useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  Compass,
  CreditCard,
  Home,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from 'lucide-react';
import { loadTestRuns } from '../../storage/persistence';
import { AppLink } from '../AppLink';
import { HelpWidget } from './HelpWidget';

interface AppShellProps {
  currentPath: string;
  runsCount?: number;
  monthlyLimit?: number;
  children: ReactNode;
}

const APP_NAV_ITEMS = [
  { to: '/dashboard', label: 'Workbench', icon: LayoutDashboard },
  { to: '/onboarding', label: 'Setup Wizard', icon: Compass },
  { to: '/settings', label: 'Settings & Team', icon: Settings },
  { to: '/settings/billing', label: 'Billing & Quota', icon: CreditCard },
  { to: '/', label: 'Public Site', icon: Home },
] as const;

export function AppShell({ currentPath, runsCount, monthlyLimit = 150, children }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const usedRuns = runsCount ?? loadTestRuns().length;
  const pct = Math.min(100, Math.round((usedRuns / Math.max(1, monthlyLimit)) * 100));

  return (
    <div className="flex min-h-screen bg-forge-bg text-forge-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-none focus:bg-forge-accent focus:px-3 focus:py-2 focus:font-mono focus:text-[11px] focus:font-light focus:uppercase focus:tracking-[0.1em] focus:text-white"
      >
        Skip to main content
      </a>
      {/* Desktop Collapsible Sidebar */}
      <aside
        aria-label="Workspace navigation"
        className={`hidden shrink-0 flex-col justify-between border-r border-forge-border bg-forge-surface transition-[width] duration-150 lg:flex ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div>
          <div className="flex h-14 items-center justify-between border-b border-forge-border px-3.5">
            {!collapsed && (
              <AppLink to="/" className="text-xs font-bold tracking-tight text-forge-ink">
                Workspace <span className="font-mono font-normal text-forge-muted">Nav</span>
              </AppLink>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="btn-press inline-flex h-8 w-8 items-center justify-center rounded-none text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          </div>

          <nav className="space-y-1 p-2.5">
            {APP_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = currentPath === item.to;
              return (
                <AppLink
                  key={item.to}
                  to={item.to}
                  title={collapsed ? item.label : undefined}
                  className={`btn-press flex items-center gap-2.5 rounded-none px-2.5 py-2 text-xs font-medium ${
                    active
                      ? 'bg-forge-accent/10 text-forge-ink'
                      : 'text-forge-muted hover:bg-forge-elevated hover:text-forge-ink'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-forge-accent' : 'text-forge-muted'}`}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </AppLink>
              );
            })}
          </nav>
        </div>

        {/* Bottom Quota & Upgrade Prompt */}
        {!collapsed && (
          <div className="p-3">
            <div className="panel-inset space-y-2 p-3 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-forge-ink">Starter Plan</span>
                <span className="tabular-metrics font-mono text-forge-muted">
                  {usedRuns}/{monthlyLimit}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-none bg-forge-border">
                <div className="h-full bg-forge-accent" style={{ width: `${pct}%` }} />
              </div>
              <AppLink
                to="/settings/billing"
                className="inline-flex items-center gap-1 font-semibold text-forge-accent hover:underline"
              >
                <span>Upgrade / Book Demo</span>
                <ArrowUpRight className="h-3 w-3" />
              </AppLink>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area + Wrapped Mobile App Switcher */}
      <div className="flex min-w-0 flex-1 flex-col">
        <nav
          aria-label="Mobile workspace links"
          className="flex flex-wrap items-center gap-x-4 gap-y-0.5 border-b border-forge-border bg-forge-surface px-4 text-xs lg:hidden"
        >
          {APP_NAV_ITEMS.map((item) => {
            const active = currentPath === item.to;
            return (
              <AppLink
                key={item.to}
                to={item.to}
                className={`-mb-px shrink-0 whitespace-nowrap border-b-2 py-2.5 font-medium transition-colors ${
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

        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>

        <HelpWidget />
      </div>
    </div>
  );
}
