import { useState } from 'react';
import { Check, Command, Copy, Terminal } from 'lucide-react';
import { BRAND } from '../../config/brand';

export type QuickstartStack = 'cli' | 'mcp' | 'github-action' | 'playwright' | 'webhook';

const STACK_MODES: ReadonlyArray<{
  id: QuickstartStack;
  label: string;
  tag: string;
  command: string;
  note: string;
}> = [
  {
    id: 'cli',
    label: 'CLI',
    tag: `npx ${BRAND.cliBin}`,
    command: `npx ${BRAND.cliBin} --url https://staging.app --fail-on-defect`,
    note: 'Runs 2/2 Playwright verification inside local terminals or CI and writes JUnit XML.',
  },
  {
    id: 'github-action',
    label: 'GitHub Action',
    tag: 'deployment_status',
    command: 'uses: qaforge/action@v1 # on: [pull_request, deployment_status]',
    note: 'Generates a validated .github/workflows/qaforge.yml in /onboarding with Check Run gates.',
  },
  {
    id: 'playwright',
    label: 'Playwright',
    tag: '@playwright/test',
    command: 'npx playwright test ./regression-checkout.spec.ts',
    note: 'Every verified finding compiles to standard ARIA-first Playwright tests you own outright.',
  },
  {
    id: 'webhook',
    label: 'API / Webhook',
    tag: 'POST /jobs',
    command:
      'curl -X POST https://worker.example.com/jobs -H "Authorization: Bearer $QAFORGE_API_KEY"',
    note: 'Enqueue durable PostgreSQL SKIP LOCKED jobs and stream NDJSON/SSE telemetry in real time.',
  },
  {
    id: 'mcp',
    label: 'MCP Server',
    tag: 'stdio JSON-RPC',
    command: `npx ${BRAND.cliBin} mcp --allow-private`,
    note: `Exposes ${BRAND.name} audit, replay, patch diff, and share lookup tools over stdio MCP.`,
  },
];

/**
 * Stack-aware quickstart switcher (`CLI`, `GitHub Action`, `Playwright`, `API / Webhook`)
 * with 1-click copy and keyboard arrow parity.
 */
export function HeroQuickstartBar() {
  const [activeStack, setActiveStack] = useState<QuickstartStack>('cli');
  const [copied, setCopied] = useState(false);

  const current = STACK_MODES.find((item) => item.id === activeStack) ?? STACK_MODES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  const triggerPalette = () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  };

  return (
    <div className="rounded-none border border-forge-border bg-forge-surface">
      <div className="flex items-center justify-between gap-2 border-b border-forge-border px-3">
        <div
          role="tablist"
          aria-label="Quickstart integration stack"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 sm:flex-nowrap sm:gap-4"
        >
          {STACK_MODES.map((stack, idx) => {
            const active = stack.id === current.id;
            return (
              <button
                key={stack.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveStack(stack.id)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    setActiveStack(STACK_MODES[(idx + 1) % STACK_MODES.length].id);
                  } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    setActiveStack(
                      STACK_MODES[(idx - 1 + STACK_MODES.length) % STACK_MODES.length].id
                    );
                  }
                }}
                className={`-mb-px shrink-0 whitespace-nowrap border-b-2 py-2.5 font-mono text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-forge-accent text-forge-ink'
                    : 'border-transparent text-forge-muted hover:text-forge-ink'
                }`}
              >
                {stack.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={triggerPalette}
          className="hidden h-7 shrink-0 items-center gap-1 border border-forge-border bg-forge-bg px-2 font-mono text-[11px] text-forge-muted hover:text-forge-ink sm:inline-flex"
          title="Open quick-jump palette (Cmd+K / Ctrl+K)"
        >
          <Command className="h-3 w-3" aria-hidden="true" />
          <span>K</span>
        </button>
      </div>

      <div className="code-surface flex items-center justify-between gap-3 px-3.5 py-3">
        <div className="flex min-w-0 items-start gap-2 font-mono text-[11.5px] leading-snug">
          <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
          <code className="break-all text-slate-200 sm:break-normal">{current.command}</code>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${current.label} starter command`}
          className="btn-press inline-flex h-7 shrink-0 items-center gap-1 border border-slate-700 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:border-sky-500"
        >
          {copied ? (
            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>

      <div className="flex items-baseline justify-between gap-3 border-t border-forge-border bg-forge-bg px-3.5 py-2 text-[11px] text-forge-muted">
        <span className="min-w-0 flex-1">{current.note}</span>
        <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-forge-accent">
          {current.tag}
        </span>
      </div>
    </div>
  );
}
