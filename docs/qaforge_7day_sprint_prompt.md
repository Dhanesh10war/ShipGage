# QAForge: 7-Day Autonomous Development Sprint Master Prompt

**Target Workspace:** `/home/drago/projects/Venture/qaforge`  
**Duration:** 7 Days (1-Week Sprint)  
**Role:** Senior Full-Stack Engineer, Browser Automation Specialist, and Venture Studio Architect  
**Objective:** Deliver a production-grade, zero-cost deployable MVP of **QAForge** that autonomously crawls web applications, detects visual and functional regressions, verifies bugs via replay, and exports clean Playwright test scripts (`.spec.ts`).

---

## Master Development Execution Prompt

*Copy and execute this exact prompt to initiate the 7-day build cycle:*

```markdown
You are an elite Senior Full-Stack AI Systems Architect and Browser Automation Engineer.
Your mission is to autonomously build, test, evaluate, and polish **QAForge v1.0 MVP** inside `/home/drago/projects/Venture/qaforge`.

### Product Vision
QAForge is an autonomous web testing agent that replaces $3,000–$10,000/month offshore manual QA agencies. It crawls web applications, maps dynamic user journeys, catches visual and functional regressions, verifies reproduction paths to eliminate false alarms, provides an interactive replay dashboard, and exports clean, ready-to-merge Playwright test scripts (.spec.ts).

### Technical Constraints & Zero-Cost Architecture
- Workspace Directory: `/home/drago/projects/Venture/qaforge`
- Frontend: Vite + React 18 + TypeScript + Tailwind CSS + Lucide Icons + Shadcn UI patterns.
- Crawler & Automation Engine: Playwright (Chromium headless) + Accessibility (A11y) tree parsing.
- State & Persistence: LocalStorage / IndexedDB for client-side evaluation + Supabase PostgreSQL schema contracts.
- Hosting: 100% static build in `dist/` ready for Cloudflare Pages / Vercel ($0.00 monthly infrastructure cost).

---

### SPRINT EXECUTION ROADMAP (7 DAYS)

#### DAY 1: Architectural Foundation & Scaffolding
- [ ] Initialize Vite + React 18 + TypeScript project in `/home/drago/projects/Venture/qaforge`.
- [ ] Configure Tailwind CSS dark-mode theme, custom scrollbars, and test status badge styling (Passed Green, Failed Red, Running Violet).
- [ ] Implement core data types in `src/types/index.ts`:
  - `Project`, `TestRun`, `CrawlNode`, `ActionStep`
  - `DetectedDefect`, `DefectType` (Console, Network500, DeadEnd, VisualOverlap)
  - `PlaywrightScript`, `StorageState`
- [ ] Set up the test harness with Vitest: `npm run test`.
- [ ] **Day 1 Gate:** Project builds cleanly (`npm run build`) and passes empty suite verification.

#### DAY 2: Target Project Ingestion & Storage State Injection
- [ ] Build Target Configuration Modal (`src/components/ProjectConfigModal.tsx`):
  - Target Base URL (e.g. `https://staging.app.com`).
  - Domain Whitelist Bounds (prevents crawler from leaving staging domain).
  - Destructive Actions Guardrail toggle (blocks clicks on "Delete", "Purge", "Cancel").
- [ ] Build Storage State Injector (`src/engine/authInjector.ts`):
  - Parses JSON session cookies / localStorage keys to bypass OAuth and MFA.
- [ ] Create 4 synthetic mock web test targets in `src/data/mockTargets.ts` for instant offline testing:
  1. *Clean Healthy App:* Normal forms, successful page transitions, zero console errors.
  2. *Console Crash App:* Button click throws unhandled JavaScript TypeError.
  3. *Network 500 Failure:* Checkout button triggers failing `/api/pay` endpoint returning HTTP 500.
  4. *Dead-End CTA:* "Submit Review" button produces zero DOM update or navigation.
- [ ] **Day 2 Gate:** Target configurations save cleanly and mock targets simulate state transitions.

#### DAY 3: Semantic A11y Tree Explorer & Page Graph Mapper
- [ ] Build Semantic A11y Tree Parser (`src/engine/a11yParser.ts`):
  - Maps interactable nodes using standard ARIA roles (`button`, `link`, `textbox`, `combobox`).
  - Generates resilient semantic locators (e.g. `getByRole('button', { name: 'Save' })`).
- [ ] Implement Smart Synthetic Form Filler (`src/engine/formFiller.ts`):
  - Injects context-aware synthetic values (valid emails, sample passwords, realistic names).
- [ ] Build Page Graph State Machine (`src/engine/pageGraph.ts`):
  - Hashes unique page states to prevent infinite crawler loops and circular navigation.
- [ ] **Day 3 Gate:** Crawler discovers all buttons and input fields on mock target pages in <2 seconds.

#### DAY 4: Multi-Vector Defect Detection Engine
- [ ] Implement the core defect detection listeners in `src/engine/defectDetector.ts`:
  - **Vector 1 (Console Error):** Intercepts `console.error` and unhandled Promise rejections.
  - **Vector 2 (Network 500/400):** Flags failing HTTP background fetch requests.
  - **Vector 3 (Dead-End CTA):** Detects buttons that produce zero DOM mutation after 1,000ms.
  - **Vector 4 (Visual Overlap):** Detects clipped text and overlapping elements.
- [ ] Capture step-by-step action breadcrumbs leading to each detected anomaly.
- [ ] **Day 4 Gate:** Unit tests confirm all 4 defect vectors trigger accurately on mock target apps.

#### DAY 5: Replay Verification Gate & Test Replay Dashboard
- [ ] Implement Replay Verification Gate (`src/engine/replayGate.ts`):
  - Re-executes the exact action sequence in a fresh context.
  - Confirms defect is 100% reproducible before alerting (eliminating flaky false alarms).
- [ ] Build Operations Header (`src/components/Header.tsx`):
  - Branding, project switcher, live test run counter, and "Run Audit" button.
- [ ] Build Test Runs Overview Table (`src/components/TestRunsQueue.tsx`):
  - Shows Run ID, Target URL, Status (`Passed`, `Failed`, `Running`), Defects Count, Duration.
- [ ] Build Split-Screen Defect Inspector (`src/components/DefectInspector.tsx`):
  - **Left Pane (55%):** Action step timeline scrubber with before/after state snapshots.
  - **Right Pane (45%):** Stack trace card, failing locator, HTTP status, and reproduction steps.
- [ ] **Day 5 Gate:** Operators can scrub through reproduction steps and inspect exact failing lines.

#### DAY 6: Self-Healing Playwright Code Synthesizer & Exporter
- [ ] Build Playwright Code Generator (`src/engine/scriptSynthesizer.ts`):
  - Converts verified reproduction breadcrumbs into an idiomatic, copy-pasteable TypeScript Playwright script (`.spec.ts`).
  - Uses semantic locators (`getByRole`, `getByLabel`) rather than brittle CSS selectors.
- [ ] Build 1-Click Code Exporter Modal (`src/components/CodeModal.tsx`):
  - Copy code to clipboard, download `.spec.ts` file, and syntax-highlighted code preview.
- [ ] Build 1-Click GitHub Issue Generator (`src/components/GitHubIssueModal.tsx`):
  - Pre-fills Markdown issue template with repro steps, stack trace, and environment specs.
- [ ] Build Summary Metrics Bar (`src/components/MetricsBar.tsx`):
  - Total Runs, Total Defects Caught, Flaky False Alarms Blocked, Hours of Manual QA Saved.
- [ ] **Day 6 Gate:** 1-click generates a clean Playwright script that passes standard TypeScript syntax checks.

#### DAY 7: Studio Dogfooding, Benchmark Evaluation & Production Build
- [ ] **Internal Dogfooding Test:** Run QAForge autonomously on your existing venture products:
  - Crawl **OpsPulse** (`http://localhost:5174`) and verify all tab navigations.
  - Crawl **ChunkLens** (`http://localhost:5173`) and test slider state updates.
- [ ] Run full automated test suite with Vitest: `npm run test`.
- [ ] Run production static build: `npm run build`.
- [ ] Initialize Git repository on `main` branch with MIT License and world-class `README.md`.
- [ ] **Day 7 Gate:** All tests pass with 100% green status; static production bundle ready in `dist/`.

---

### EVALUATION CRITERIA & DEFINITION OF DONE

1. **Defect Detection Accuracy ($100\%$ on standard exceptions):**
   - Zero console errors or network 500s can go undetected during an autonomous crawl.
2. **Replay Verification (Zero False-Positive Alerts):**
   - No defect is promoted to `VERIFIED_DEFECT` without passing two consecutive reproduction runs.
3. **Generated Code Quality:**
   - Generated Playwright scripts must be standalone, type-safe, and executable directly via `npx playwright test`.
4. **Zero-Dollar Hosting:**
   - 100% client-side static compilation ready for immediate free deployment to Cloudflare Pages or Vercel.
```
