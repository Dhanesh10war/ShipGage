-- QAForge v1.0 PostgreSQL / Supabase Schema Contract
-- Matches PRD Section 5: Relational Database Schema

-- Organizations (Tenants)
CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Projects (Target Web Applications)
CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    base_url VARCHAR(500) NOT NULL,
    storage_state_json JSONB,
    allowed_domains TEXT[] DEFAULT ARRAY[]::TEXT[],
    destructive_actions_blocked BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Test Runs (Audits)
CREATE TABLE IF NOT EXISTS test_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    trigger_type VARCHAR(50) DEFAULT 'MANUAL',
    status VARCHAR(50) DEFAULT 'RUNNING',
    pages_crawled_count INT DEFAULT 0,
    actions_executed_count INT DEFAULT 0,
    defects_count INT DEFAULT 0,
    duration_ms INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Detected Defects
CREATE TABLE IF NOT EXISTS detected_defects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    test_run_id UUID REFERENCES test_runs(id) ON DELETE CASCADE,
    type VARCHAR(50) NOT NULL,
    severity VARCHAR(50) DEFAULT 'HIGH',
    error_message TEXT NOT NULL,
    page_url VARCHAR(500) NOT NULL,
    failing_locator VARCHAR(255),
    stack_trace TEXT,
    reproduction_steps JSONB NOT NULL,
    reproduced_successfully BOOLEAN DEFAULT TRUE,
    screenshot_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Generated Playwright Scripts
CREATE TABLE IF NOT EXISTS playwright_scripts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    defect_id UUID REFERENCES detected_defects(id) ON DELETE CASCADE,
    script_title VARCHAR(255) NOT NULL,
    file_name VARCHAR(100) NOT NULL,
    code_content TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
