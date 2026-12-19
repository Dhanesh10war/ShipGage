import { useState } from 'react';
import { BRAND } from '../../config/brand';

const BOUNDARY_ZONES = [
  {
    id: 'executor',
    code: '01 · EPHEMERAL SANDBOX',
    title: 'Isolated Container & Browser Runners',
    where: 'Stateless Executor Pod (tmpfs)',
    rule: 'DNS-pinned IP check on every redirect hop',
    details:
      'Every run launches fresh, isolated Chromium contexts inside ephemeral tmpfs scratch directories cleaned immediately after artifact upload. Outbound requests resolve DNS once and block RFC1918, loopback, link-local (169.254.169.254), and CGNAT ranges.',
    blocks: [
      'Scratch artifacts destroyed once streamed to private R2',
      'DNS-rebinding and private metadata hops blocked at fetch layer',
    ],
    modulePath: 'src/engine/urlSecurity.ts · worker/executor/main.mjs',
  },
  {
    id: 'credentials',
    code: '02 · VAULT & PII SCRUBBING',
    title: 'Masked Staging Credentials & Secret Redaction',
    where: 'Client Vault / Worker Memory',
    rule: 'AES-GCM-256 + automatic [redacted] scrub',
    details:
      'Staging cookies and TOTP seeds are encrypted with AES-GCM-256 at rest, decrypted solely in worker memory during execution, and stripped alongside Authorization headers, Set-Cookie headers, password fields, and token/key query parameters before persistence.',
    blocks: [
      'Zero plaintext cookies or TOTP seeds written to job_events or share snapshots',
      'Presigned R2 URLs expire automatically (X-Amz-Expires=600 on shares)',
    ],
    modulePath: 'src/engine/authInjector.ts · worker/shareLinks.mjs',
  },
  {
    id: 'mutations',
    code: '03 · APPROVAL-GATED MUTATIONS',
    title: 'Read-Only Guardrails vs. Explicit Approval',
    where: 'Action Policy & Fix PR Review',
    rule: 'Destructive actions blocked + <= 40 line diff cap',
    details:
      'Exploratory crawls block destructive buttons (Delete, Remove, Drop, Cancel, Revoke) and payment completion by default unless explicitly permitted. Proposed code fixes apply only after sandbox `git apply --check` and engineer PR review.',
    blocks: [
      'Patches touching .github/**, lockfiles, or env configs rejected',
      'Visual baseline promotions require explicit Workbench approval',
    ],
    modulePath: 'src/engine/crawlPolicy.ts · src/engine/patchSynthesizer.ts',
  },
  {
    id: 'privacy',
    code: '04 · CUSTOMER DATA ISOLATION',
    title: 'Zero Training on Private Customer Code or Tests',
    where: 'Multi-Tenant RLS & Private-VPC Option',
    rule: 'Strict RLS scoping + local-first deterministic checks',
    details: `${BRAND.name} runs deterministic replay, DOM, protocol, and patch checks without retaining private customer codebases for model training. Organizations requiring strict air-gapping can deploy workers and Postgres inside their own VPC.`,
    blocks: [
      'Advisory model features remain opt-in and wrap DOM data as untrusted input',
      'Share viewers isolate read access to scrubbed R2 JSON snapshots only',
    ],
    modulePath: 'supabase/migrations/0006 · infra/k8s/',
  },
] as const;

/**
 * Interactive 4-zone security and sandbox boundary explorer.
 */
export function TrustBoundaryDiagram() {
  const [selectedId, setSelectedId] = useState<(typeof BOUNDARY_ZONES)[number]['id']>('executor');
  const active = BOUNDARY_ZONES.find((z) => z.id === selectedId) ?? BOUNDARY_ZONES[0];

  return (
    <div className="grid grid-cols-1 border-y border-forge-border lg:grid-cols-12 lg:divide-x lg:divide-forge-border">
      <div
        role="tablist"
        aria-label="Architecture security boundaries"
        className="divide-y divide-forge-border border-b border-forge-border lg:col-span-5 lg:border-b-0"
      >
        {BOUNDARY_ZONES.map((zone, idx) => {
          const isSelected = zone.id === active.id;
          return (
            <button
              key={zone.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedId(zone.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  setSelectedId(BOUNDARY_ZONES[(idx + 1) % BOUNDARY_ZONES.length].id);
                } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setSelectedId(
                    BOUNDARY_ZONES[(idx - 1 + BOUNDARY_ZONES.length) % BOUNDARY_ZONES.length].id
                  );
                }
              }}
              className={`w-full px-4 py-4 text-left transition-colors ${
                isSelected ? 'bg-forge-elevated' : 'bg-transparent hover:bg-forge-bg/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-semibold text-forge-accent">
                  {zone.code}
                </span>
                <span className="font-mono text-[10px] text-forge-muted">{zone.where}</span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-forge-ink">{zone.title}</p>
                {isSelected && (
                  <span className="font-mono text-xs text-forge-accent" aria-hidden="true">
                    -&gt;
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col justify-between p-6 lg:col-span-7 lg:p-8">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-forge-border pb-3">
            <span className="font-mono text-xs font-semibold text-forge-accent">{active.code}</span>
            <span className="font-mono text-[11px] text-forge-ink">{active.rule}</span>
          </div>

          <h3 className="mt-5 font-display text-2xl font-semibold tracking-tight text-forge-ink sm:text-3xl">
            {active.title}
          </h3>
          <p className="mt-3 text-sm leading-relaxed text-forge-muted">{active.details}</p>

          <dl className="mt-6 divide-y divide-forge-border border-y border-forge-border text-xs">
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-12 sm:gap-4">
              <dt className="font-mono font-semibold text-forge-muted sm:col-span-4">
                BOUNDARY CHECK
              </dt>
              <dd className="text-forge-ink sm:col-span-8">{active.blocks[0]}</dd>
            </div>
            <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-12 sm:gap-4">
              <dt className="font-mono font-semibold text-forge-muted sm:col-span-4">
                FAIL-CLOSED RULE
              </dt>
              <dd className="text-forge-ink sm:col-span-8">{active.blocks[1]}</dd>
            </div>
          </dl>
        </div>

        <div className="mt-6 pt-3 font-mono text-[11px] text-forge-muted">
          Implemented in: <span className="text-forge-ink">{active.modulePath}</span>
        </div>
      </div>
    </div>
  );
}
