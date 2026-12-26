# ShipGage: Autonomous Web QA & Regression Verification Platform

**ShipGage** is a deterministic browser verification platform for staging apps, pull request gates, deployments, and AI coding agents. It explores live applications via Accessibility (A11y) trees, verifies candidate bugs with isolated **2/2** (or **3/3** for flaky routes) clean-context replays, synthesizes bounded unified-diff fixes, exports standalone `@playwright/test` specs (`.spec.ts`), and exposes a stdio **Model Context Protocol (MCP)** server (`shipgage mcp`).

---

## Architecture Overview

1. **Browser Engine (`src/engine/`)**
   - **A11y & Multi-Frame Crawler (`a11yParser.ts`, `playwrightRunner.ts`, `pageGraph.ts`):** Maps ARIA semantic roles into resilient Playwright locators (`getByRole`, `getByLabel`, `getByPlaceholder`), traverses open shadow roots and cross-origin OOPIFs via CDP, deduplicates global navigation, enforces Domain Whitelist Bounds + Safe-Action Guardrails, and records closed shadow roots or SSRF-blocked frames as coverage gaps (`COVERAGE_INCOMPLETE`).
   - **6+ Verification Vectors (`defectDetector.ts`, `protocolInspector.ts`, `visualPixelDiff.ts`):** Captures unhandled `Console` exceptions, `Network` 4xx/5xx errors, `DeadEnd` CTAs and unresolved loading spinners (ignoring self-navigation links and active toggles), `VisualOverlap` / responsive mobile (`390x844`) layout shifts against locked baselines (`baselineStore.ts`), `Accessibility` violations, and `ProtocolError` failures (GraphQL `errors[]` and tRPC errors hidden inside HTTP `200`).
   - **Stateful Flows & Source Maps (`flows/`, `sourceMapResolver.ts`, `rootCauseAnalyzer.ts`):** Runs checkpointed multi-step flows (`cart`, `checkout`) with transactional payment guards and resolves minified client stack traces to original source frames.
   - **Deterministic Patch Synthesis (`patchSynthesizer.ts`, `patchTemplates/`):** Generates guardrail-checked unified diffs (`missingAccessibleName`, `missingAltText`, `buttonDefaultSubmit`, `undefinedPropertyAccess`, `unhandledRejection`, `flexOverflow`, `<= 3` files, `<= 40` lines, denylisting lockfiles/CI/env configs) validated with `git apply --check`.
   - **Playwright Synthesis (`scriptSynthesizer.ts`, `specVerifier.ts`, `junitFormatter.ts`):** Compiles editable, standalone `.spec.ts` files and JUnit XML reports.

2. **Stateless Control Plane & Distributed Executors (`worker/`)**
   - **Control Plane / Executor Split (`worker/control/`, `worker/executor/`, `worker/broker/`):** Separates HTTP API / SSE log replay (`Last-Event-ID`) / lease reaper (`reaper.mjs`) from stateless Chromium executor pods running isolated tmpfs scratch directories (`scratch.mjs`) and multipart Cloudflare R2 streaming (`r2Multipart.mjs`), backed by PostgreSQL `SKIP LOCKED` leases + fencing tokens (`postgresBroker.mjs`) or optional TCP `redisStreamsBroker.mjs`.
   - **Metering & Moat Loops (`worker/metering.mjs`, `worker/analyticsRollup.mjs`, `worker/shareLinks.mjs`, `worker/github/`):** Enforces transactional Compute Unit (`CU`) reservations, signature triage dispositions (`false_positive`, `third_party_noise`, `accepted_risk`), longitudinal quality rollups, secret-scrubbed `/share/:token` replay snapshots, `deployment_status` triggers, and GitHub PR Check Runs / suggestion blocks.

3. **CLI & Stdio MCP Server (`scripts/qaforge-agent.mjs`, `worker/mcp/server.mjs`)**
   - Exposes `shipgage` (and backward-compatible `qaforge-agent` bin) for local audits, CI JUnit output, source map uploads, and JSON-RPC 2.0 MCP tools (`qaforge_verify_url`, `qaforge_replay_defect`, `qaforge_synthesize_fix`, `qaforge_get_share_report`, `qaforge_triage_disposition`).

4. **Security & Compliance Controls**
   - **SSRF Protection (`src/engine/urlSecurity.ts`, `worker/networkGuard.mjs`):** Validates URLs and redirects while blocking RFC1918, loopback (unless explicitly enabled for local dev targets), link-local/cloud metadata (`169.254.169.254`), CGNAT, ULA, and alternative IP encodings.
   - **Encrypted Auth Vault (`src/engine/authInjector.ts`, `worker/kmsVault.mjs`):** Encrypts cookies/localStorage and RFC 6238 TOTP seeds via AES-GCM-256 + envelope KMS key wrapping and scrubs secrets before logs, artifacts, or share snapshots.
   - **Centralized White-Label Brand Config (`src/config/brand.ts`):** Reads `VITE_BRAND_NAME`, `VITE_CLI_BIN_NAME`, `VITE_BRAND_DOMAIN`, `VITE_SUPPORT_EMAIL`, `VITE_LEGAL_ENTITY`, and `VITE_LEGAL_ADDRESS` cleanly at build time.

---

## Quick Start

```bash
# Install dependencies
npm install

# Run formatting, lint, strict typecheck, builds, and all Vitest tests
npm run format:check
npm run lint -- --max-warnings=0
npm run typecheck
npm run build
npm run build:worker
npm test

# Start dashboard + local Playwright Chromium bridge
npm run dev

# Start standalone worker locally (after build:worker)
QAFORGE_ROLE=all npm run start:worker
```

### CLI, Agent Skill & MCP Usage

```bash
# Run headless Chromium audit directly via npm (no repo clone needed)
npx -y shipgage --url https://staging.example.com --out-dir ./shipgage-specs --junit ./shipgage-junit.xml --fail-on-defect

# Install the Agent Skill for Claude Code, Cursor, Codex, or Antigravity
npx skills add Dhanesh10war/ShipGage

# Upload release source maps to R2
npx -y shipgage sourcemaps upload --release "$GITHUB_SHA" ./dist

# Run stdio MCP server for coding agents
npx -y shipgage mcp --allow-private
```

MCP client configuration:

```json
{
  "mcpServers": {
    "shipgage": {
      "command": "npx",
      "args": ["-y", "shipgage", "mcp", "--allow-private"]
    }
  }
}
```

---

## Feature Flags & Environment Configuration

Copy [.env.example](.env.example) to `.env` (never commit `.env`). Progressive rollout flags default to `false` (`QAFORGE_FF_*` server-side, `VITE_FF_*` client-side):

- `QAFORGE_FF_DISTRIBUTED` / `VITE_FF_DISTRIBUTED`: Multi-replica Postgres/Redis broker + multipart R2 storage
- `QAFORGE_FF_ENGINE_V2` / `VITE_FF_ENGINE_V2`: Shadow DOM / OOPIFs, flows, protocol errors, source maps, flake memory, locked baselines
- `QAFORGE_FF_FIX_PATCHES` / `VITE_FF_FIX_PATCHES`: Deterministic patch synthesis & GitHub Fix PR / suggestions
- `QAFORGE_FF_ANALYTICS` / `VITE_FF_ANALYTICS`: Quality tab rollups (`Escape Rate`, `MTTR`, flake ranking, endpoint latency buckets)
- `QAFORGE_FF_SHARE` / `VITE_FF_SHARE`: Scrubbed read-only `/share/:token` replay links
- `QAFORGE_FF_DEPLOYMENTS` / `VITE_FF_DEPLOYMENTS`: GitHub `deployment_status` triggers & `/onboarding` CI YAML generator

Database schema migrations live in `supabase/migrations/` (`0001` through `0008` `.up.sql` / `.down.sql`).

---

## Deployment (Cloudflare Workers + Container Worker)

1. **Frontend (Cloudflare Workers Static Assets via `cloudflare.config.ts` & `public/_headers`):**
   ```bash
   npm run build
   node scripts/deploy-cloudflare.mjs --dry-run
   CLOUDFLARE_ACCOUNT_ID="<id>" CLOUDFLARE_API_TOKEN="<token>" node scripts/deploy-cloudflare.mjs
   ```
2. **Chromium Worker Container (`worker/Dockerfile` & `worker/fly.toml`):**
   ```bash
   npm run build:worker
   node scripts/deploy-stage1.mjs
   fly deploy --config worker/fly.toml --remote-only
   ```

---

## Verification Gate & E2E Suites

```bash
npm run e2e
```

Runs all 9 headless Chromium & worker verification scripts sequentially:

- `scripts/verify-mock-targets.mjs`: 7 healthy, console crash, network 500, dead-end CTA, mobile overlap, BFS, and spinner checks
- `scripts/verify-synthesized-spec.mjs`: Executes synthesized `.spec.ts` through `@playwright/test`
- `scripts/verify-worker-e2e.mjs`: Standalone HTTP worker `/health`, `/readyz`, `/audit`, NDJSON stream, `/jobs`, `/replay-defect`, and SSRF guards
- `scripts/verify-ui-e2e.mjs`: Live Chromium UI check at `1366x900` and `390x844` across marketing + app routes in dark and light themes
- `scripts/verify-distributed-e2e.mjs`: Multi-pod control/executor broker, R2 orphan check, `SIGKILL` reclaim, cross-pod cancel, and SSE replay
- `scripts/verify-engine-v2-e2e.mjs`: Shadow DOM, GraphQL `ProtocolError`, OOPIF iframe, checkpoint flow, visual diff mask, and sourcemaps CLI
- `scripts/verify-fix-patches-e2e.mjs`: Deterministic fix synthesis, `git apply --check`, and re-verification
- `scripts/verify-analytics-share-e2e.mjs`: Scrubbed `/share/:token` viewer, mobile overflow check, WebM playback, and revocation
- `scripts/verify-deployments-e2e.mjs`: `deployment_status` deduplication, SSRF URL block event, and `/onboarding` CI YAML generator

---

## Production Hardening & Operations

For staging isolation, rollback procedures, custom domain TLS, `SPF`/`DKIM`/`DMARC` email DNS records, spend caps, alerting rules, and database restore drills, see [`docs/PRODUCTION_RUNBOOK.md`](docs/PRODUCTION_RUNBOOK.md).

Quick operational checks:

```bash
npm run check:secrets      # Verify no real API keys or tokens are tracked in Git
npm run smoke              # Verify built routes, SEO assets, and _headers cache rules
npm run db:restore-drill   # Run ephemeral pg_dump -> pg_restore integrity verification
```
