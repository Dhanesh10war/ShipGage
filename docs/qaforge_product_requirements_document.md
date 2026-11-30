# Product Requirements Document (PRD): QAForge v1.0 MVP

**Product Name:** QAForge  
**Category:** Autonomous Web QA & Regression Testing Agent (Service-as-a-Software)  
**Target Market:** B2B SaaS Startups, High-Velocity Engineering Teams, and Solo Founders (1–25 engineers)  
**Primary Competitor Replaced:** Offshore Manual QA Agencies & Contract Testing Staff (\$3,000–\$10,000/mo)  
**Author:** Dhaneshwar (Venture Studio Founder & Lead Architect)  
**Status:** Approved for Implementation  
**Version:** 1.0 (MVP)  

---

## 1. Executive Summary & Problem Definition

### 1.1 Objective
Build and deploy the v1.0 MVP of **QAForge**—an autonomous web testing agent that crawls web applications, maps dynamic user journeys, catches visual and functional regressions, verifies reproduction paths, and exports clean, ready-to-merge **Playwright test scripts (`.spec.ts`)** with zero manual test script authoring.

### 1.2 Target Personas
1. **Persona A: Marcus (Head of Engineering / VP at Series A B2B SaaS):**
   - *Team Size:* 12 full-stack engineers deploying 3–5 times per week.
   - *Pain:* Employs 2 offshore QA contractors (\$6,000/month) who take 4 hours to test staging builds before releases. Tests still miss regressions in production because manual human testing is inconsistent.
   - *Job to be Done:* *"Autonomously test our web app on every pull request, catch broken flows before production, and generate the Playwright code so my engineers don't have to write it."*
2. **Persona B: Elena (Solo Founder / Technical Lead):**
   - *Team Size:* 1–3 engineers.
   - *Pain:* Has zero dedicated QA staff. Spends Sunday afternoons clicking through signup and checkout flows manually to ensure new updates didn't break core revenue loops.
   - *Job to be Done:* *"Set up a 5-minute autonomous audit that checks my app nightly and alerts me on Slack with a video if anything breaks."*

---

## 2. Product Goals & Non-Goals

### 2.1 Core Success Metrics (v1.0 Goals)
- **Zero-Script Setup:** Users input a target URL and begin automated crawling in $< 60$ seconds.
- **Defect Detection Fidelity:** $100\%$ detection of unhandled JavaScript console errors and HTTP 4xx/5xx network failures during crawls.
- **Zero-Junk Guarantee:** $< 5\%$ false-positive alert rate, enforced by the automated **Replay Verification Gate**.
- **Code Export Utility:** 1-click export of clean, standalone TypeScript Playwright scripts requiring zero proprietary dependencies.
- **Run Execution Speed:** Complete crawl and regression audit of an average 15-page web app in $< 5$ minutes.

### 2.2 Non-Goals (Out of Scope for MVP)
- **Native Mobile Apps (iOS/Android):** QAForge v1.0 strictly targets responsive web applications (Desktop, Tablet, Mobile browser viewports).
- **Load / Stress Testing:** Focused on functional and visual regression testing, not multi-thousand concurrent user DDoS simulation.
- **Direct Database Mutation Rollbacks:** QAForge operates on staging/preview environments; it does not manage backend database rollbacks.

---

## 3. User Journey & Workflow Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer / CTO
    participant Dashboard as QAForge Dashboard
    participant Crawler as Headless Browser Agent (Playwright)
    participant Engine as Multi-Vector Defect Engine
    participant Gate as Replay Verification Gate
    participant Synthesizer as Playwright Code Generator
    participant Alert as GitHub / Slack

    Dev->>Dashboard: Adds Project (Target URL: https://staging.app.com)
    Dev->>Dashboard: (Optional) Injects Storage State / Auth Cookies
    Dev->>Dashboard: Clicks "Run Autonomous Audit" (or triggers via CI Webhook)
    
    Dashboard->>Crawler: Initializes Headless Browser Context
    Crawler->>Crawler: Maps A11y Tree & Explores Interactive Elements (Buttons, Inputs, Forms)
    
    Crawler->>Engine: Streams Console Logs, Network Traffic & DOM Snapshots
    
    alt Defect Detected (Console 500, Broken CTA, Visual Overlap)
        Engine->>Gate: Dispatches Reproduction Sequence
        Gate->>Crawler: Spawns Isolated Context & Replays Steps
        alt Bug Reproduces
            Gate->>Synthesizer: Passes Verified Failure Breadcrumbs
            Synthesizer->>Synthesizer: Generates Clean .spec.ts Test Script
            Synthesizer->>Alert: Dispatches Slack Notification & Drafts GitHub Issue
            Synthesizer->>Dashboard: Publishes Test Run with Annotated Video
        else Flaky / Intermittent
            Gate->>Dashboard: Logs as "Warning: Non-Reproducible Anomaly"
        end
    else All Flows Healthy
        Engine->>Dashboard: Marks Test Run "PASSED" (Green)
    end
```

---

## 4. Functional Requirements (P0 - MVP Scope)

### FR-1: Target Environment Ingestion & Auth Injection
- **Target URL Input:** User configures base URL (e.g. `https://staging.myproduct.com`).
- **Domain Whitelist Bounds:** Hard limit ensuring the crawler never navigates outside subdomains of the target domain (prevents leaving staging).
- **Storage State / Cookie Injection:**
  - Allows pasting a JSON storage state (cookies + `localStorage` keys) or session token.
  - Enables the headless browser to launch pre-authenticated as any role (Admin, Free User, Paid User), bypassing Google OAuth/MFA friction.

### FR-2: Semantic A11y & DOM State Discovery
- **Accessibility Tree Parser:** Uses Chromium's Accessibility Tree to discover interactable elements (`role="button"`, `role="link"`, `role="textbox"`, `role="combobox"`).
- **Smart Form Filler:**
  - Detects input types and fills safe synthetic data (e.g. `test+qa@example.com`, `Sample Street 12`, `(555) 019-2834`).
  - Automatically identifies search bars, filters, and pagination triggers.
- **Safe-Action Boundary Gate:**
  - Blacklists destructive keywords (`delete`, `purge`, `cancel subscription`, `terminate`) from being clicked unless explicitly allowed in project settings.

### FR-3: Multi-Vector Defect Detection Engine
The system continuously monitors 4 failure vectors:

| Vector | Failure Trigger | Severity | Evidence Captured |
|---|---|---|---|
| **Console Errors** | `page.on('console', msg => msg.type() === 'error')` or Unhandled Promise Rejections. | High | Full stack trace + source file and line number. |
| **Network 5xx / 4xx** | Any background fetch/XHR returning status $\ge 400$ during a valid user interaction. | Critical | Endpoint URL, HTTP status, request payload, response body. |
| **Dead-End CTAs** | Clicking a primary button produces zero DOM mutation, leaves an infinite spinner, or redirects to a 404 page. | High | Target element locator, screenshot before/after click, timeout duration. |
| **Visual Overlaps** | Perceptual visual regression detecting overlapping text, buttons clipped outside containers, or horizontal overflow on mobile viewports. | Medium | Bounding-box highlight on screenshot + viewport dimensions. |

### FR-4: Replay Verification Gate (Zero False-Positive Engine)
- When a failure is detected, QAForge does **not** immediately alert the user.
- It spins up a fresh, isolated headless browser instance and executes the exact sequence of actions leading up to the failure.
- **Verdict:**
  - If failure reoccurs: Status $\rightarrow$ `VERIFIED_DEFECT`.
  - If failure does not reoccur: Status $\rightarrow$ `INTERMITTENT_WARNING` (prevents spamming engineers with flaky alerts).

### FR-5: Self-Healing Playwright Code Synthesizer
- Automatically compiles the verified reproduction path into a standalone, idiomatic TypeScript Playwright test script (`.spec.ts`).
- Uses **Semantic Locators** (`page.getByRole()`, `page.getByLabel()`, `page.getByPlaceholder()`) rather than brittle CSS selectors, ensuring generated scripts do not break on minor styling changes.
- Formatted with standard `test()`, `expect()`, and descriptive assertions.

### FR-6: Test Run Replay Dashboard
- **Test Runs Overview:** Filterable table showing Project, Target URL, Status (`Passed`, `Failed`, `Running`), Defects Found, Duration, and Trigger Source.
- **Split-Screen Defect Inspector:**
  - **Left Pane (60%):** Interactive video/screenshot carousel with breadcrumb step scrubber (e.g. `1. Goto /dashboard` $\rightarrow$ `2. Click 'Billing'` $\rightarrow$ `3. Fill Coupon Code` $\rightarrow$ `4. CRASH`).
  - **Right Pane (40%):** 
    - Error Card: Stack trace and failing HTTP status.
    - Generated Playwright Script with 1-click **"Copy Code"** and **"Download .spec.ts"** buttons.
    - 1-Click **"Create GitHub Issue"** button.

### FR-7: 1-Click Alerting & Integrations
- **Slack / Discord Webhook:** Instant ping on verified defects with direct link to the test run replay.
- **GitHub Issue Generator:** Pre-fills GitHub issue markdown with reproduction steps, environment details, and embedded error screenshots.

---

## 5. Relational Database Schema (PostgreSQL)

```sql
-- Organizations (Tenants)
CREATE TABLE organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Projects (Target Web Applications)
CREATE TABLE projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    base_url VARCHAR(500) NOT NULL,
    storage_state_json JSONB, -- Injected authentication cookies/storage
    allowed_domains TEXT[] DEFAULT ARRAY[]::TEXT[],
    destructive_actions_blocked BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Test Runs (Audits)
CREATE TABLE test_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    trigger_type VARCHAR(50) DEFAULT 'MANUAL', -- MANUAL, SCHEDULED, CI_PULL_REQUEST
    status VARCHAR(50) DEFAULT 'RUNNING', -- RUNNING, PASSED, FAILED, TIMED_OUT
    pages_crawled_count INT DEFAULT 0,
    actions_executed_count INT DEFAULT 0,
    defects_count INT DEFAULT 0,
    duration_ms INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Detected Defects
CREATE TABLE detected_defects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    test_run_id UUID REFERENCES test_runs(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL, -- CONSOLE_ERROR, NETWORK_FAILURE, DEAD_END_CTA, VISUAL_REGRESSION
    severity VARCHAR(50) DEFAULT 'HIGH', -- CRITICAL, HIGH, MEDIUM, LOW
    error_message TEXT NOT NULL,
    page_url VARCHAR(500) NOT NULL,
    failing_locator VARCHAR(255),
    stack_trace TEXT,
    reproduction_steps JSONB NOT NULL, -- Array of actions
    reproduced_successfully BOOLEAN DEFAULT TRUE,
    screenshot_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Generated Playwright Scripts
CREATE TABLE playwright_scripts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    defect_id UUID REFERENCES detected_defects(id) ON DELETE CASCADE,
    script_title VARCHAR(255) NOT NULL,
    file_name VARCHAR(100) NOT NULL, -- e.g. 'regression-checkout-500.spec.ts'
    code_content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

---

## 6. Non-Functional Requirements

### 6.1 Security & Sandbox Isolation
- **Ephemeral Browser Contexts:** Every test run operates in a strictly isolated, clean Chromium profile that is purged immediately after execution.
- **Credential Encryption:** All injected session cookies and storage state tokens are encrypted at rest with AES-GCM-256.

### 6.2 Reliability & Execution Bounds
- **Hard Execution Ceilings:** Single test runs are throttled to a maximum of 10 minutes and 50 pages to prevent infinite crawler loops.
- **Network Idle Tolerance:** 500ms network debounce ensures the crawler does not flag temporary loading states as dead-ends.

---

## 7. Next Action

This PRD establishes the functional baseline. We are now ready to generate the companion **7-Day Sprint Master Prompt** for QAForge!
