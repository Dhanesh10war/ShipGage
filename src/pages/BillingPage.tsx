import { useEffect, useState } from 'react';
import { ArrowRight, Check, CreditCard, ExternalLink, ShieldCheck } from 'lucide-react';
import { AppLink } from '../components/AppLink';
import { AppShell } from '../components/app/AppShell';
import { createBillingCheckoutSession } from '../engine/remoteWorkerClient';
import { loadTestRuns } from '../storage/persistence';
import {
  fetchBillingSummaryFromSupabase,
  getSupabaseConfig,
  loadEarlyAccessPass,
  loadSupabaseSession,
  saveEarlyAccessPass,
  type BillingSummary,
} from '../storage/supabaseClient';

export function BillingPage() {
  const stripeEnabled = import.meta.env.VITE_ENABLE_STRIPE_BILLING === 'true';
  const workerUrl =
    (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env?.VITE_QAFORGE_WORKER_URL?.trim() ?? '';
  const session = loadSupabaseSession();
  const cfg = getSupabaseConfig();
  const localRunsCount = loadTestRuns().length;

  const [billing, setBilling] = useState<BillingSummary>({
    planTier: 'starter',
    status: 'active',
    runsUsedCurrentMonth: localRunsCount,
    monthlyRunLimit: 150,
  });
  const [inviteCode, setInviteCode] = useState(() => loadEarlyAccessPass());
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!cfg || !session) return;
    let active = true;
    fetchBillingSummaryFromSupabase({ config: cfg, session })
      .then((summary) => {
        if (active) setBilling(summary);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [cfg, session]);

  const pct = Math.min(
    100,
    Math.round((billing.runsUsedCurrentMonth / Math.max(1, billing.monthlyRunLimit)) * 100)
  );

  const handleUpgrade = async (planTier: 'growth' | 'enterprise') => {
    setNotice(null);
    if (!stripeEnabled) {
      setNotice({
        ok: true,
        text: `Reserved ${planTier.toUpperCase()} Early Access inquiry. Self-serve Stripe Checkout unlocks after founding partner validation.`,
      });
      return;
    }
    if (!workerUrl || !session) {
      setNotice({
        ok: false,
        text: 'Sign in and configure a hosted Worker URL to launch Stripe Checkout.',
      });
      return;
    }
    setBusy(true);
    try {
      const checkout = await createBillingCheckoutSession({
        workerUrl,
        workerAuthToken: session.accessToken,
        orgId: session.orgId,
        orgEmail: session.email,
        planTier,
        successUrl: `${window.location.origin}/settings/billing?checkout=success`,
        cancelUrl: `${window.location.origin}/settings/billing?checkout=canceled`,
      });
      if (checkout.url) window.location.assign(checkout.url);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleCustomerPortal = async () => {
    setNotice(null);
    if (!stripeEnabled || !workerUrl || !session || !billing.stripeCustomerId) {
      setNotice({
        ok: false,
        text: stripeEnabled
          ? 'An active Stripe customer ID and worker connection are required to open Billing Portal.'
          : 'Stripe Customer Portal activates once paid Stripe billing is enabled.',
      });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${workerUrl.replace(/\/+$/, '')}/billing/portal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: JSON.stringify({
          customerId: billing.stripeCustomerId,
          returnUrl: `${window.location.origin}/settings/billing`,
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || `Portal returned HTTP ${res.status}`);
      }
      window.location.assign(data.url);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      currentPath="/settings/billing"
      runsCount={billing.runsUsedCurrentMonth}
      monthlyLimit={billing.monthlyRunLimit}
    >
      <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border pb-5">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-forge-ink">
              Plan Usage &amp; Billing
            </h1>
            <p className="mt-1 text-xs text-forge-muted">
              Track monthly audit consumption, manage Early Access passes, or open Stripe Portal.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCustomerPortal}
            disabled={busy}
            className="btn-press inline-flex h-9 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3.5 text-xs font-medium text-forge-ink hover:border-forge-accent disabled:opacity-60"
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>Open Stripe Customer Portal</span>
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className={`rounded-lg border px-3.5 py-2.5 text-xs ${
              notice.ok
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-200'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* Current Plan & Usage Meter */}
        <div className="panel-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-forge-muted">
                Active Subscription
              </p>
              <h2 className="mt-0.5 text-lg font-bold capitalize text-forge-ink">
                {billing.planTier} Plan ({billing.status})
              </h2>
            </div>
            <span className="tabular-metrics font-mono text-xs font-semibold text-forge-ink">
              {billing.runsUsedCurrentMonth} / {billing.monthlyRunLimit} monthly audits
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-forge-border">
            <div className="h-full bg-forge-accent" style={{ width: `${pct}%` }} />
          </div>
        </div>

        {/* Early Access Invite Code Banner */}
        {!stripeEnabled && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
            <p className="font-semibold">
              Limited Early Access Preview · Self-Serve Billing Paused
            </p>
            <p className="mt-1 opacity-90">
              Enter your pilot invite pass below to unlock remote Playwright workers; Stripe
              Checkout activates after founding partner validation.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="password"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                aria-label="Early Access Invite Code"
                placeholder="Enter Early Access Invite Code..."
                className="h-8 min-w-[200px] flex-1 rounded-md border border-forge-border bg-forge-bg px-2.5 font-mono text-forge-ink outline-none focus:border-forge-accent"
              />
              <button
                type="button"
                onClick={() => {
                  saveEarlyAccessPass(inviteCode);
                  setNotice({
                    ok: true,
                    text: inviteCode.trim()
                      ? 'Early Access invite code saved for this browser session.'
                      : 'Cleared Early Access invite code.',
                  });
                }}
                className="btn-press h-8 rounded-md bg-forge-accent px-3 font-semibold text-white hover:brightness-110"
              >
                Save Access Code
              </button>
            </div>
          </div>
        )}

        {/* Plan Options */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
          <div className="panel-surface flex flex-col justify-between p-4">
            <div>
              <p className="font-semibold text-forge-ink">Starter</p>
              <p className="mt-1 text-lg font-bold text-forge-ink">$0/mo</p>
              <p className="mt-1 text-forge-muted">150 audits/mo · 1 concurrent runner</p>
            </div>
            <span className="mt-4 inline-flex items-center gap-1 font-medium text-emerald-500">
              <Check className="h-3.5 w-3.5" />
              {billing.planTier === 'starter' ? 'Current Tier' : 'Included'}
            </span>
          </div>

          <div className="panel-surface flex flex-col justify-between border-forge-accent/50 p-4">
            <div>
              <p className="font-semibold text-forge-ink">Growth</p>
              <p className="mt-1 text-lg font-bold text-forge-ink">$199/mo</p>
              <p className="mt-1 text-forge-muted">2,000 audits/mo · 4 concurrent runners</p>
            </div>
            <button
              type="button"
              onClick={() => handleUpgrade('growth')}
              disabled={busy}
              className="btn-press mt-4 inline-flex h-8 items-center justify-center gap-1 rounded-md bg-forge-accent px-3 font-semibold text-white hover:brightness-110"
            >
              <span>{stripeEnabled ? 'Upgrade to Growth' : 'Request Founding Access'}</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>

          <div className="panel-surface flex flex-col justify-between p-4">
            <div>
              <p className="font-semibold text-forge-ink">Enterprise</p>
              <p className="mt-1 text-lg font-bold text-forge-ink">Custom</p>
              <p className="mt-1 text-forge-muted">25,000+ audits/mo · K8s &amp; Private VPC</p>
            </div>
            <AppLink
              to="/demo"
              className="btn-press mt-4 inline-flex h-8 items-center justify-center gap-1 rounded-md border border-forge-border bg-forge-elevated px-3 font-semibold text-forge-ink hover:border-forge-accent"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span>Book Demo</span>
            </AppLink>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
