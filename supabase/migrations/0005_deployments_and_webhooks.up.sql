-- Wave 5: Deployment-Triggered Runs, Webhook Idempotency & Hardening (QAFORGE_FF_DEPLOYMENTS)
-- Additive, reversible schema for 72-hour X-GitHub-Delivery webhook deduplication and security rejection audit logs.

CREATE TABLE IF NOT EXISTS github_webhook_deliveries (
  delivery_id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  repo_full_name TEXT,
  action TEXT,
  idempotency_key TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '72 hours')
);

CREATE INDEX IF NOT EXISTS idx_github_webhook_deliveries_expires
  ON github_webhook_deliveries (expires_at);

ALTER TABLE github_webhook_deliveries ENABLE ROW LEVEL SECURITY;

-- Service-role only; no client tenant SELECT policy needed for raw webhook receipts.
