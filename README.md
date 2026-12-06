# QAForge — Autonomous Web QA & Regression Verification Bench

**QAForge** is a pre-release web verification agent that explores live applications via Accessibility (A11y) trees, catches multi-vector functional and visual regressions, verifies bugs with a **2x isolated Replay Verification Gate**, and exports editable, standalone TypeScript Playwright tests (`.spec.ts`).

---

## Core Capabilities

1. **Zero-Blank-State Onboarding & Auth Storage Vault (`src/components/OnboardingHero.tsx`, `src/engine/authInjector.ts`)**
   - Launch an autonomous audit from any staging URL (via local bridge or self-hosted worker) or trigger live interactive mock scenarios (`Broken Checkout`, `Unhandled Crash`, `Dead-End Review CTA`, `Mobile Overlap`) in under 60 seconds.
   - Inject Playwright JSON storage states (`cookies` + `localStorage`) encrypted at rest via Web Crypto **AES-GCM-256** + envelope-KMS DEK wrapping.
   - Enforces **Domain Whitelist Bounds** and the **Safe-Action Boundary Gate** (`delete`, `purge`, `cancel`, `terminate`, `drop`).

2. **Semantic A11y Tree Explorer & Multi-Viewport BFS (`src/engine/a11yParser.ts`, `src/engine/playwrightRunner.ts`)**
   - Maps interactive ARIA roles (`button`, `link`, `textbox`, `searchbox`, `combobox`, `checkbox`, `radio`, `tab`, `menuitem`) into semantic locators (`getByRole`, `getByLabel`, `getByPlaceholder`).
   - Traverses multi-page BFS queues (`PageGraph` FNV-1a state hashing, max depth & 50-page/10-minute ceilings) across Desktop (`1366x900`) and Mobile (`390x844`) viewports with global nav deduplication.

3. **Multi-Vector Defect Detection & 2x Replay Gate (`src/engine/defectDetector.ts`, `src/engine/replayGate.ts`)**
   - **Console Errors:** Unhandled `pageerror`, `console.error`, and rejected Promises.
   - **Network 4xx/5xx:** Failing fetch/XHR requests with endpoint URL, method, status, and response snippet.
   - **Dead-End CTAs & Stuck Spinners:** Zero DOM/navigation mutation after 1,000ms (with 500ms `MutationObserver` idle debounce) or unresolved `[aria-busy="true"]` / `[role="progressbar"]` spinners.
   - **Visual Overlaps & SSIM Diff:** Overlapping bounding boxes, clipped text, horizontal overflow, SSIM perceptual layout comparison (`visualDiff.ts`), and optional Gemini 2.5 Flash Vision inspection (advisory).
   - **2x Isolated Replay Gate:** Quarantines non-reproducible flakes (`INTERMITTENT_WARNING`) before promoting `VERIFIED_DEFECT`.

4. **Editable, Controllable & Live-Verifiable `.spec.ts` Synthesis (`src/engine/scriptSynthesizer.ts`, `src/components/CodeModal.tsx`)**
   - Toggle **Edit Script** source mode with multi-step **Undo**, regenerate with assertion/input controls, or click **Verify Live** to run the edited `.spec.ts` through `@playwright/test`.

5. **Triage Workbench UI & Power-User Workflow**
   - Light & Dark themes (`Obsidian Graphite` & `Paper`), WCAG 2.2 AA modal focus trapping, responsive mobile run cards, `Cmd/Ctrl + K` Command Palette, `J`/`K` defect cycling, `[`/`]` step scrubbing, bounding-box screenshot overlays, and HTML5 `.webm` replay video playback.
   - 1-click Slack/Discord alert relay (with SSRF protection in `src/engine/urlSecurity.ts`) and GitHub REST API issue publishing (`src/engine/githubClient.ts`).

6. **Standalone Remote Worker & Cloud Sync (`worker/`, `src/storage/supabaseClient.ts`, `src/engine/r2Storage.ts`)**
   - `worker/server.mjs`: Containerized HTTP worker (`Dockerfile`, `fly.toml`) with `/audit`, `/audit/stream` (NDJSON), `/verify-spec`, `/slack-notify`, `/github-issue`, HMAC-SHA256 `/webhooks/github`, `/cron/nightly`, rate limiting, and fail-closed production auth.
   - Cloudflare R2 AWS SigV4 artifact uploader + multi-tenant Supabase Auth & PostgREST RLS client (`supabase/schema.sql`).

---

## Quick Start

```bash
# Install dependencies
npm install

# Run formatting, lint, builds, and Vitest suite
npm run format:check
npm run lint
npm run build
npm run build:worker
npm test

# Start dashboard + local Playwright Chromium bridge
npm run dev

# Start standalone production HTTP worker (after build:worker)
npm run start:worker

# Run headless Chromium CLI audit against any local/staging URL
npm run audit -- --url http://localhost:5173 --name "TargetApp"
```

### Automated Verification Scripts

```bash
node scripts/verify-mock-targets.mjs      # 7 Chromium engine, BFS, mobile & spinner checks
node scripts/verify-synthesized-spec.mjs  # End-to-end @playwright/test execution of generated spec
node scripts/verify-worker-e2e.mjs        # Standalone HTTP worker, WebM video, NDJSON stream & PR webhook
node scripts/verify-ui-e2e.mjs            # Headless Chromium desktop + mobile UI verification
```
