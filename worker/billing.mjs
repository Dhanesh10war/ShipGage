import crypto from 'node:crypto';

export const BILLING_PLANS = {
  starter: {
    id: 'starter',
    name: 'Starter',
    monthlyPriceUsd: 0,
    monthlyRunLimit: 150,
    concurrentWorkers: 1,
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    monthlyPriceUsd: 199,
    monthlyRunLimit: 2000,
    concurrentWorkers: 4,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    monthlyPriceUsd: 999,
    monthlyRunLimit: 25000,
    concurrentWorkers: 16,
  },
};

/**
 * Constant-time verification of Stripe webhook signatures (`Stripe-Signature: t=...,v1=...`).
 * Rejects stale signatures older than 300 seconds to prevent replay attacks.
 *
 * @param {Buffer | string} rawBody
 * @param {string | string[] | undefined} signatureHeader
 * @param {string | undefined} webhookSecret
 * @param {number} [nowSec]
 * @returns {boolean}
 */
export function verifyStripeWebhookSignature(
  rawBody,
  signatureHeader,
  webhookSecret,
  nowSec = Math.floor(Date.now() / 1000)
) {
  if (!webhookSecret?.trim()) return false;
  const header = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!header) return false;

  const parts = Object.fromEntries(
    header
      .split(',')
      .map((kv) => kv.split('='))
      .filter((pair) => pair.length === 2)
  );
  const timestamp = Number(parts.t);
  const sigHex = parts.v1;
  if (!timestamp || !sigHex) return false;
  if (Math.abs(nowSec - timestamp) > 300) return false;

  const payload = `${timestamp}.${Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret.trim())
    .update(payload)
    .digest('hex');

  const sigBuf = Buffer.from(sigHex, 'utf8');
  const expBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Resolves the Stripe Price ID for a requested plan tier from environment variables.
 * @param {'growth' | 'enterprise'} planTier
 * @param {Record<string, string | undefined>} [env]
 */
export function resolveStripePriceId(planTier, env = process.env) {
  if (planTier === 'growth') return env.STRIPE_PRICE_GROWTH?.trim() || null;
  if (planTier === 'enterprise') return env.STRIPE_PRICE_ENTERPRISE?.trim() || null;
  return null;
}

/**
 * Creates a Stripe Checkout subscription session without requiring extra SDK runtime weight.
 * @param {{
 *   secretKey: string;
 *   priceId: string;
 *   orgId: string;
 *   orgEmail?: string;
 *   planTier: 'growth' | 'enterprise';
 *   successUrl: string;
 *   cancelUrl: string;
 *   fetchFn?: typeof fetch;
 * }} params
 */
export async function createStripeCheckoutSession(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('line_items[0][price]', params.priceId);
  form.set('line_items[0][quantity]', '1');
  form.set('client_reference_id', params.orgId);
  form.set('metadata[org_id]', params.orgId);
  form.set('metadata[plan_tier]', params.planTier);
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  if (params.orgEmail?.trim()) {
    form.set('customer_email', params.orgEmail.trim());
  }

  const res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey.trim()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Stripe Checkout API returned HTTP ${res.status}`);
  }
  const session = await res.json();
  return { id: session.id, url: session.url };
}

/**
 * Creates a Stripe Customer Billing Portal session for managing invoices, cards, and upgrades.
 * @param {{
 *   secretKey: string;
 *   customerId: string;
 *   returnUrl: string;
 *   fetchFn?: typeof fetch;
 * }} params
 */
export async function createStripePortalSession(params) {
  const fetchImpl = params.fetchFn ?? globalThis.fetch;
  const form = new URLSearchParams();
  form.set('customer', params.customerId);
  form.set('return_url', params.returnUrl);

  const res = await fetchImpl('https://api.stripe.com/v1/billing_portal/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey.trim()}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(err || `Stripe Portal API returned HTTP ${res.status}`);
  }
  const session = await res.json();
  return { url: session.url };
}
