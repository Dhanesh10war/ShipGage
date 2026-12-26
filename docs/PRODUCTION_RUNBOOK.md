# ShipGage Production Operations & Disaster Recovery Runbook

This runbook documents everything external to source code required to operate ShipGage safely in staging and production (`Cloudflare Workers` static frontend + `Fly.io` Playwright worker + `Supabase PostgreSQL` + `Cloudflare R2` + `Upstash Redis` + `Stripe`).

---

## 1. Environments (Staging vs. Production Isolation)

Never reuse production databases, R2 buckets, Stripe keys, or KMS master keys in staging.

| Layer | Production | Staging (Recommended Isolated Setup) |
| --- | --- | --- |
| Frontend Worker | `shipgage` (`https://shipgage.qaforge.workers.dev`) | `shipgage-staging` (`https://shipgage-staging.qaforge.workers.dev`) |
| Execution Worker App | `shipgage-worker` (`https://shipgage-worker.fly.dev`) | `shipgage-worker-staging` (`https://shipgage-worker-staging.fly.dev`) |
| PostgreSQL / Auth | Production Supabase Project | Separate Staging Supabase Project |
| Artifact Storage | `shipgage-artifacts-prod` R2 bucket | `shipgage-artifacts-staging` R2 bucket |
| Rate Limit / Streams | Production Upstash Redis | Separate Staging Upstash Redis |

### Provisioning Staging Secrets on Fly.io
```bash
fly apps create shipgage-worker-staging
fly secrets set -a shipgage-worker-staging \
  NODE_ENV=production \
  QAFORGE_ROLE=all \
  QAFORGE_ALLOWED_ORIGIN="https://shipgage-staging.qaforge.workers.dev" \
  QAFORGE_WORKER_SECRET="$(openssl rand -hex 24)" \
  QAFORGE_KMS_MASTER_KEY="$(openssl rand -hex 32)" \
  SUPABASE_URL="https://<staging-ref>.supabase.co" \
  SUPABASE_SERVICE_ROLE_KEY="<staging-service-role-key>" \
  DATABASE_URL="<staging-postgres-url>"
```

---

## 2. Deployment, Smoke Gate & Instant Rollback

### Immutable Release & Rollback Strategy
1. Tag every production release in Git before deploying:
   ```bash
   git tag -a v1.0.1 -m "Release v1.0.1"
   git push origin v1.0.1
   ```
2. Build and run pre-deploy checks:
   ```bash
   npm run format:check
   npm run lint
   npm run typecheck
   npm run check:secrets
   npm run build:worker && npm run build
   npm run smoke
   ```
3. Post-deploy live smoke verification:
   ```bash
   node scripts/smoke-check.mjs \
     --base-url https://shipgage.qaforge.workers.dev \
     --worker-url https://shipgage-worker.fly.dev
   ```
4. **Instant Rollback Commands:**
   - **Fly.io Worker Rollback (< 30s):**
     ```bash
     fly releases -a shipgage-worker
     fly releases rollback -a shipgage-worker
     ```
   - **Cloudflare Workers Frontend Rollback:**
     In Cloudflare Dashboard -> `Workers & Pages` -> `shipgage` -> `Deployments`, select the previous immutable version and click `Rollback`, OR check out the previous Git tag and run:
     ```bash
     git checkout v1.0.0
     VITE_QAFORGE_WORKER_URL="https://shipgage-worker.fly.dev" npm run build
     node scripts/deploy-cloudflare.mjs
     ```
   - **Feature-Flag Kill Switches (No Code Redeploy):**
     Disable risky capabilities immediately via Fly secrets:
     ```bash
     fly secrets set -a shipgage-worker \
       QAFORGE_FF_MODEL_PATCHES=false \
       QAFORGE_FF_FIX_PATCHES=false \
       QAFORGE_FF_DEPLOYMENTS=false
     ```
   - **Database Schema Safety:** Keep every migration in `supabase/migrations/` backward-compatible (additive columns/tables first; never drop active columns in the same release as code changes). Matched `.down.sql` scripts exist for controlled rollbacks.

---

## 3. Custom Domain, TLS/SSL & Email Authentication (`SPF` / `DKIM` / `DMARC`)

Authentication emails (magic links, password resets, email verification) are sent by Supabase Auth or a custom SMTP relay. Before switching from `shipgage.qaforge.workers.dev` to a custom domain (for example `shipgage.dev`), configure both TLS routing and DNS email authentication so transactional emails do not land in spam.

### Custom Domain & HTTPS/TLS (Cloudflare + Fly)
1. **Cloudflare Dashboard:** Add zone `shipgage.dev`, enable **SSL/TLS -> Full (strict)**, **Always Use HTTPS**, and **Minimum TLS 1.2**.
2. **Cloudflare Worker Custom Domain:** Under `Workers & Pages -> shipgage -> Settings -> Domains & Routes`, add `shipgage.dev` and `www.shipgage.dev` (redirect `www` -> apex).
3. **Worker CORS Update:** Update `QAFORGE_ALLOWED_ORIGIN` on Fly to include the custom domain:
   ```bash
   fly secrets set -a shipgage-worker \
     QAFORGE_ALLOWED_ORIGIN="https://shipgage.dev,https://shipgage.qaforge.workers.dev"
   ```
4. **Supabase Auth URL Configuration:** Add `https://shipgage.dev/dashboard` and `https://shipgage.qaforge.workers.dev/dashboard` under `Authentication -> URL Configuration -> Redirect URLs`.

### Email Deliverability DNS Records (Replace `<smtp-provider>` Values)
Add these TXT / CNAME records to Cloudflare DNS (with DNS-only / Proxy **OFF** on CNAME/MX records):

```dns
; SPF (authorize your SMTP sender, e.g. Resend / Postmark / SES)
@       IN  TXT     "v=spf1 include:_spf.resend.com ~all"

; DKIM (copy exact selector + public key from your SMTP provider / Supabase Custom SMTP panel)
resend._domainkey IN TXT "p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A..."

; DMARC (start with p=none for 7 days telemetry, then enforce p=quarantine or p=reject)
_dmarc  IN  TXT     "v=DMARC1; p=quarantine; rua=mailto:dhanesh10war@gmail.com; pct=100; adkim=s; aspf=s"
```

### Verification Commands
```bash
dig +short TXT shipgage.dev
dig +short TXT _dmarc.shipgage.dev
curl -I https://shipgage.qaforge.workers.dev
```

---

## 4. Spend Caps, Quotas & Billing Alerts

Configure hard limits and multi-threshold notifications (**50%**, **80%**, **100%**) across every metered provider before opening broad signup:

1. **Cloudflare Workers & R2:**
   - Enable Email Usage Notifications at `50% / 80% / 100%` of Free/Paid bundle limits under `Billing -> Notifications`.
   - Enforce an R2 Lifecycle Rule on `shipgage-artifacts-prod` to expire `runs/` objects after `30 days` so raw WebM/trace artifacts never grow unbounded.
2. **Fly.io (`shipgage-worker`):**
   - Set hard machine scaling limits and configure Billing Alerts (`$5 / $10 / $20` thresholds) under `Fly Organization -> Billing`.
   - Ensure `fly scale count 1` (or autoscale max `2`) matches your monthly budget.
3. **Google Gemini API (`GEMINI_API_KEY`):**
   - In Google Cloud / AI Studio quota settings, set a strict **Requests Per Minute (RPM)** and **Daily Token Quota cap** + GCP Budget Alerts at `50%`, `80%`, and `100%`.
   - App-level safeguard already enforced: screenshots exceeding `2MB` skip Gemini Vision (`MAX_VISION_SCREENSHOT_BASE64_BYTES`), prompt payloads are capped at `16,000` chars, and Vision falls back to local deterministic Pixelmatch when rate-limited.
4. **Supabase & Upstash Redis:**
   - Enable billing spend cap ("Spend Cap: Enabled" on Supabase Pro / strict free-tier hard stop) and set alert webhooks for DB size `> 80%` and Redis daily commands `> 80%`.

---

## 5. Observability, Health Checks & Alerting Rules

- **Worker Health & Readiness Endpoints:**
  - `GET /health` & `GET /api/health` & `GET /readyz`: return `200` when `!draining` and PostgreSQL `SELECT 1` responds within `1500ms`, or `503` if draining or DB unreachable.
  - `GET /metrics`: Prometheus exposition format (`qaforge_audits_active`, `qaforge_jobs_queued`, `qaforge_circuit_breaker_open`, `qaforge_latency_p95_ms`).
- **Uptime & Alert Monitors (Better Stack / Checkly / Cloudflare Health Checks):**
  1. Poll `https://shipgage-worker.fly.dev/readyz` every `60s` -> Alert on 2 consecutive non-200 responses.
  2. Poll `https://shipgage.qaforge.workers.dev/` every `60s` -> Alert on non-200 or missing `ShipGage` marker.
  3. Alert on `5xx > 1%` over 5 minutes, `P95 latency > 5000ms`, or `qaforge_circuit_breaker_open > 0` for > 3 minutes.

---

## 6. Database Backups & Verified Restore Drill

### Automated Backups & Point-in-Time Recovery (PITR)
- Enable **Daily Automated Backups** and **PITR** on Production Supabase Postgres (or pgBackRest / WAL archiving to R2 on self-hosted Postgres).
- Test restore monthly into an isolated target database (never restore directly onto live production).

### Automated Restore Drill Script (Run Anytime Locally or Against Staging)
The repository includes `scripts/db-restore-drill.mjs`, which proves full backup/restore integrity end-to-end:
```bash
# Local ephemeral Postgres backup + pg_dump + pg_restore + row verification
npm run db:restore-drill

# Verify backup + restore from a staging/read-replica URL into a clean isolated local instance
node scripts/db-restore-drill.mjs --source-url "postgres://readonly_user:pass@staging-db:5432/postgres"
```
