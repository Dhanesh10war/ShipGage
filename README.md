# QAForge — Autonomous Web QA & Regression Testing Agent

**QAForge** is an autonomous web testing agent that crawls web applications, maps dynamic user journeys via Accessibility (A11y) trees, detects multi-vector regressions, verifies bugs with a 2x isolated Replay Verification Gate, provides an interactive split-screen replay dashboard, and exports clean, standalone TypeScript Playwright scripts (`.spec.ts`).

---

## Core Capabilities

1. **Zero-Script Setup & Auth Storage Injection (`src/engine/authInjector.ts`)**
   - Paste Playwright-compatible JSON storage state (cookies + `localStorage`) or shorthand tokens to bypass OAuth/MFA.
   - Encrypted at rest in the browser using Web Crypto **AES-GCM-256**.
   - Hard **Domain Whitelist Bounds** and **Safe-Action Boundary Gate** (`delete`, `purge`, `cancel`, `terminate`, `drop`).

2. **Semantic A11y Tree Discovery & Page Graph (`src/engine/a11yParser.ts`, `src/engine/pageGraph.ts`, `src/engine/formFiller.ts`)**
   - Discovers interactive ARIA roles (`button`, `link`, `textbox`, `searchbox`, `combobox`, `checkbox`, `radio`, `tab`, `menuitem`).
   - Synthesizes resilient semantic locators (`page.getByRole()`, `page.getByLabel()`, `page.getByPlaceholder()`).
   - Populates forms with context-aware synthetic inputs and hashes `Pathname + Normalized A11y Tree` to prevent crawler cycles (hard ceilings: 50 pages / 10 minutes).

3. **Multi-Vector Defect Detection Engine (`src/engine/defectDetector.ts`)**
   - **Console Errors:** Captures `console.error`, uncaught `pageerror`, and unhandled Promise rejections with stack traces.
   - **Network 5xx / 4xx:** Intercepts failing background fetch/XHR responses with endpoint URL, payload, status, and body.
   - **Dead-End CTAs:** Flags primary buttons producing zero DOM mutation/navigation after 1,000ms (with 500ms network idle debounce) or navigating to 404 states.
   - **Visual Overlaps:** Detects intersecting element bounding boxes, clipped text, and horizontal viewport overflow.

4. **Replay Verification Gate (`src/engine/replayGate.ts`)**
   - Re-executes the exact action breadcrumbs in **two fresh isolated contexts** before promoting any candidate to `VERIFIED_DEFECT`.
   - Non-reproducible anomalies are quarantined as `INTERMITTENT_WARNING`, blocking flaky false alarms.

5. **Self-Healing Playwright Code Synthesizer (`src/engine/scriptSynthesizer.ts`)**
   - Compiles verified reproduction paths into standalone, type-safe `.spec.ts` files with semantic locators and vector-specific assertions.

6. **Operator Replay Dashboard (`src/App.tsx`)**
   - **Summary Metrics Bar:** Total Runs, Verified Defects Caught, Flaky False Alarms Blocked, Hours of Manual QA Saved.
   - **Test Runs Overview Queue:** Filterable by `All`, `Passed`, `Failed`, `Running` and searchable by run ID / URL.
   - **Split-Screen Defect Inspector:** Interactive step timeline scrubber with Before/After state snapshots, stack trace & HTTP inspector, 1-click `.spec.ts` exporter, 1-click GitHub Issue Markdown draft, and Slack alert formatter.
   - **100% Static Deployable:** Compiles to static assets in `dist/` (Cloudflare Pages / Vercel ready via `vercel.json`) with an isolated browser sandbox runner for instant offline mock testing and an optional local Playwright Chromium bridge during `npm run dev`.

---

## Quick Start

```bash
# Install dependencies
npm install

# Run unit & UI test suite (Vitest)
npm run test

# Start dashboard + local Playwright Chromium bridge
npm run dev

# Build static production bundle into dist/
npm run build
```

### Run Headless Chromium CLI Audit Against Any Live URL

```bash
npm run audit -- --url http://localhost:5173 --name "ChunkLens"
npm run audit -- --url http://localhost:5174 --name "OpsPulse"
```

### Verify All 5 Synthetic Mock Targets in Headless Chromium

```bash
node scripts/verify-mock-targets.mjs
```

---

## Architecture & Database Contract

- `src/types/index.ts` — Core domain types (`Project`, `TestRun`, `CrawlNode`, `ActionStep`, `DetectedDefect`, `PlaywrightScript`, `StorageState`).
- `src/engine/` — Pure browser-safe & Node Playwright crawler engine modules.
- `src/data/mockTargets.ts` — 5 synthetic target applications (`Clean Healthy App`, `Console Crash App`, `Network 500 Failure`, `Dead-End CTA`, `Visual Overlap App`).
- `src/storage/persistence.ts` — LocalStorage + IndexedDB persistence layer.
- `supabase/schema.sql` — PostgreSQL schema contract (`organizations`, `projects`, `test_runs`, `detected_defects`, `playwright_scripts`).
