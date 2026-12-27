import { useState } from 'react';
import { ArrowRight, Command } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { MarketingLayout } from '../components/marketing/MarketingLayout';
import { CodeBlock, DataTable, type DataTableColumn } from '../components/ui';
import { BRAND } from '../config/brand';

interface DocsPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const DOC_TOPICS = [
  { id: 'quickstart', label: '01 · Quickstart CLI' },
  { id: 'flags', label: '02 · CLI Flags & Exit Codes' },
  { id: 'ci-gate', label: '03 · GitHub Action & PR Gate' },
  { id: 'replay-gate', label: '04 · 2/2 Replay & Scoring' },
  { id: 'auth-vault', label: '05 · Auth Vault & Secrets' },
  { id: 'mcp-server', label: '06 · MCP Server Tools' },
  { id: 'worker-api', label: '07 · Worker HTTP Endpoints' },
] as const;

interface CliFlagRow {
  flag: string;
  defaultVal: string;
  purpose: string;
}

const CLI_FLAGS: readonly CliFlagRow[] = [
  {
    flag: '--url <httpUrl>',
    defaultVal: 'required',
    purpose: 'Starting URL for ARIA BFS crawl and checks',
  },
  {
    flag: '--max-pages <n>',
    defaultVal: '10',
    purpose: 'Maximum distinct same-origin routes per run',
  },
  {
    flag: '--out-dir <dir>',
    defaultVal: './shipgage-specs',
    purpose: 'Output folder for verified .spec.ts files',
  },
  { flag: '--junit <path>', defaultVal: 'none', purpose: 'Write standard JUnit XML suite report' },
  {
    flag: '--fail-on-defect',
    defaultVal: 'false',
    purpose: 'Exit non-zero when 2/2 defects are confirmed',
  },
  {
    flag: '--fail-on-incomplete',
    defaultVal: 'false',
    purpose: 'Exit non-zero if all routes were blocked/skipped',
  },
  {
    flag: '--verbose',
    defaultVal: 'false',
    purpose: 'Print live ARIA node counts, clicks, and diffs',
  },
];

const CLI_COLUMNS: ReadonlyArray<DataTableColumn<CliFlagRow>> = [
  {
    key: 'flag',
    label: 'Flag',
    sortable: true,
    render: (r) => <code className="font-mono font-semibold text-forge-accent">{r.flag}</code>,
  },
  {
    key: 'defaultVal',
    label: 'Default',
    render: (r) => <code className="font-mono text-forge-muted">{r.defaultVal}</code>,
  },
  {
    key: 'purpose',
    label: 'Behavior',
    render: (r) => <span className="text-forge-ink">{r.purpose}</span>,
  },
];

const QUICKSTART_CLI = `# Run headless Playwright verification from your terminal or CI runner
npx ${BRAND.cliBin} --url https://staging.example.com \\
  --max-pages 10 \\
  --out-dir ./shipgage-specs \\
  --junit ./shipgage-junit.xml \\
  --fail-on-defect`;

const GITHUB_WORKFLOW = `name: ShipGage PR Gate
on:
  pull_request:
  deployment_status:

jobs:
  verify-staging:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: npx playwright install --with-deps chromium
      - run: >
          npx ${BRAND.cliBin}
          --url \${{ github.event.deployment_status.target_url || 'http://127.0.0.1:4173' }}
          --junit ./shipgage-junit.xml
          --fail-on-defect`;

const MCP_CONFIG = `{
  "mcpServers": {
    "shipgage": {
      "command": "npx",
      "args": ["-y", "${BRAND.cliBin}", "mcp", "--allow-private"]
    }
  }
}`;

export function DocsPage({ theme, onToggleTheme }: DocsPageProps) {
  const [activeTopic, setActiveTopic] = useState<string>('quickstart');

  const triggerPalette = () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
  };

  const jumpTo = (id: string) => {
    setActiveTopic(id);
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <MarketingLayout currentPath="/docs" theme={theme} onToggleTheme={onToggleTheme}>
      <div className="border-b border-forge-border bg-forge-surface px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-4">
          <div>
            <div className="ledger-kicker">
              <span className="h-2 w-2 bg-forge-accent" aria-hidden="true" />
              <span>Documentation · CLI, CI &amp; Worker Reference</span>
            </div>
            <h1 className="type-h2 mt-2">{BRAND.name} Quickstart &amp; Technical Manual</h1>
          </div>
          <button
            type="button"
            onClick={triggerPalette}
            className="btn-press inline-flex h-9 items-center gap-2 rounded-[3px] border border-forge-border bg-forge-bg px-3 font-mono text-xs text-forge-muted hover:border-forge-accent hover:text-forge-ink"
          >
            <Command className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Search commands &amp; routes (Cmd+K)</span>
          </button>
        </div>
      </div>

      {/* Three-Column Documentation Workspace */}
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 px-4 py-10 sm:px-6 lg:grid-cols-12">
        {/* Left Rail: Topic Tree */}
        <aside aria-label="Documentation topics" className="lg:col-span-3">
          <div className="sticky top-20 space-y-1 border-l border-forge-border pl-3">
            <p className="pb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-forge-muted">
              Contents
            </p>
            {DOC_TOPICS.map((topic) => {
              const active = activeTopic === topic.id;
              return (
                <a
                  key={topic.id}
                  href={`#${topic.id}`}
                  onClick={() => setActiveTopic(topic.id)}
                  className={`-ml-3 block border-l-2 py-1.5 pl-3 font-mono text-xs transition-colors ${
                    active
                      ? 'border-forge-accent font-semibold text-forge-ink'
                      : 'border-transparent text-forge-muted hover:text-forge-ink'
                  }`}
                >
                  {topic.label}
                </a>
              );
            })}
          </div>
        </aside>

        {/* Center Column: Readable Technical Prose & Code */}
        <article className="space-y-14 lg:col-span-6">
          <section id="quickstart" className="scroll-mt-20 space-y-4">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              01 · Quickstart
            </p>
            <h2 className="type-h2">Run Your First Browser Gate in 60 Seconds</h2>
            <p className="type-lead">
              Install nothing globally. {BRAND.name} bundles headless Chromium instrumentation,
              accessibility-tree exploration, 2/2 deterministic replay verification, and JUnit XML
              output into one Node.js CLI command.
            </p>
            <CodeBlock code={QUICKSTART_CLI} language="bash" title="terminal" />
          </section>

          <section id="flags" className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              02 · CLI Flags &amp; Exit Codes
            </p>
            <h2 className="type-h2">Command Parameters &amp; CI Exit Contract</h2>
            <p className="text-sm leading-relaxed text-forge-secondary">
              Use <code className="font-mono text-forge-ink">--fail-on-defect</code> inside pull
              request pipelines to block merges strictly on 2/2 confirmed regressions. Single
              unconfirmed glitches return warnings without breaking CI builds.
            </p>
            <DataTable
              rows={CLI_FLAGS}
              columns={CLI_COLUMNS}
              getRowKey={(r) => r.flag}
              filterPlaceholder="Search CLI flags..."
            />
          </section>

          <section
            id="ci-gate"
            className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10"
          >
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              03 · GitHub Action &amp; PR Gate
            </p>
            <h2 className="type-h2">Gate Preview Deployments Automatically</h2>
            <p className="text-sm leading-relaxed text-forge-secondary">
              Trigger verification automatically whenever Vercel, Netlify, or Fly emits a{' '}
              <code className="font-mono text-forge-ink">deployment_status</code> event, or generate
              custom CI workflow YAML directly from{' '}
              <AppLink to="/onboarding" className="text-forge-accent underline">
                /onboarding
              </AppLink>
              .
            </p>
            <CodeBlock
              code={GITHUB_WORKFLOW}
              language="yaml"
              title=".github/workflows/shipgage.yml"
            />
          </section>

          <section
            id="replay-gate"
            className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10"
          >
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              04 · 2/2 Replay &amp; Scoring
            </p>
            <h2 className="type-h2">How Candidate Failures Promote to VERIFIED_DEFECT</h2>
            <p className="text-sm leading-relaxed text-forge-secondary">
              During BFS traversal, {BRAND.name} records every step path across interactive ARIA
              nodes. When a runtime crash, HTTP 5xx, GraphQL error inside HTTP 200, mobile box
              overlap, or unresolved CTA occurs, two isolated contexts execute that exact minimal
              step path from scratch.
            </p>
            <div className="panel-surface grid grid-cols-1 divide-y divide-forge-border font-mono text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="p-4">
                <span className="text-forge-muted">2 / 2 REPRODUCED</span>
                <p className="mt-1 font-semibold text-rose-700 dark:text-rose-300">
                  VERIFIED_DEFECT
                </p>
              </div>
              <div className="p-4">
                <span className="text-forge-muted">1 / 2 REPRODUCED</span>
                <p className="mt-1 font-semibold text-amber-700 dark:text-amber-300">
                  INTERMITTENT_WARNING
                </p>
              </div>
              <div className="p-4">
                <span className="text-forge-muted">0 DEFECTS</span>
                <p className="mt-1 font-semibold text-emerald-700 dark:text-emerald-300">
                  PASSED · 100 PTS
                </p>
              </div>
            </div>
          </section>

          <section
            id="auth-vault"
            className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10"
          >
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              05 · Auth Vault &amp; Secrets
            </p>
            <h2 className="type-h2">Authenticated Staging Audits Without Leaking Cookies</h2>
            <p className="text-sm leading-relaxed text-forge-secondary">
              Upload Playwright <code className="font-mono text-forge-ink">storageState.json</code>{' '}
              or TOTP seeds encrypted via AES-GCM-256. Credentials decrypt solely inside isolated
              worker execution contexts and all logs, shared URLs, and error boundaries scrub{' '}
              <code className="font-mono">Authorization</code>,{' '}
              <code className="font-mono">Cookie</code>, and secret query parameters automatically.
            </p>
          </section>

          <section
            id="mcp-server"
            className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10"
          >
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              06 · MCP Server Tools
            </p>
            <h2 className="type-h2">Attach ShipGage to AI Coding Agents via Stdio MCP</h2>
            <p className="text-sm leading-relaxed text-forge-secondary">
              Coding agents can invoke browser audits, defect replays, fix diff synthesis, and share
              lookup tools directly over Model Context Protocol stdio transport. Pass{' '}
              <code className="font-mono text-forge-ink">--allow-private</code> only when testing{' '}
              <code className="font-mono">localhost</code> or staging VPC hosts intentionally.
            </p>
            <CodeBlock code={MCP_CONFIG} language="json" title="mcp-config.json" />
          </section>

          <section
            id="worker-api"
            className="scroll-mt-20 space-y-4 border-t border-forge-border pt-10"
          >
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-forge-accent">
              07 · Worker HTTP Endpoints
            </p>
            <h2 className="type-h2">Control Plane &amp; Readiness Endpoints</h2>
            <dl className="divide-y divide-forge-border border-y border-forge-border font-mono text-xs">
              <div className="flex flex-wrap justify-between gap-2 py-3">
                <dt className="text-forge-accent">GET /health · /readyz · /api/health</dt>
                <dd className="text-forge-muted">
                  Verifies worker drain status + PostgreSQL SELECT 1 probe (503 on outage)
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2 py-3">
                <dt className="text-forge-accent">POST /jobs</dt>
                <dd className="text-forge-muted">
                  Enqueues idempotent SKIP LOCKED browser audit jobs with HMAC bearer verification
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2 py-3">
                <dt className="text-forge-accent">GET /metrics</dt>
                <dd className="text-forge-muted">
                  Prometheus exposition metrics for active audits, queue depth &amp; P95 latency
                </dd>
              </div>
            </dl>
          </section>
        </article>

        {/* Right Rail: On-Page Anchor TOC & Quick Launch */}
        <aside aria-label="On this page" className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-20 space-y-5">
            <div className="panel-surface p-4">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-forge-muted">
                On This Page
              </p>
              <ul className="mt-3 space-y-2 font-mono text-[11px]">
                {DOC_TOPICS.map((topic) => (
                  <li key={topic.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(topic.id)}
                      className={`text-left transition-colors ${
                        activeTopic === topic.id
                          ? 'font-semibold text-forge-accent'
                          : 'text-forge-muted hover:text-forge-ink'
                      }`}
                    >
                      {topic.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="panel-inset p-4 text-xs">
              <p className="font-semibold text-forge-ink">Try Without Installing</p>
              <p className="mt-1 text-forge-muted">
                Launch the browser sandbox to replay real broken checkout, crash, and 390px layout
                scenarios immediately.
              </p>
              <AppLink
                to="/dashboard"
                className="btn-press mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-[3px] bg-forge-accent px-3 text-xs font-semibold text-white hover:brightness-110"
              >
                <span>Open Workbench</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </AppLink>
            </div>
          </div>
        </aside>
      </div>
    </MarketingLayout>
  );
}
