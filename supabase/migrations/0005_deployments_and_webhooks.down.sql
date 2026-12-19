-- Down migration for Wave 5: Deployment-Triggered Runs & Webhook Idempotency

DROP INDEX IF EXISTS idx_github_webhook_deliveries_expires;
DROP TABLE IF EXISTS github_webhook_deliveries;
