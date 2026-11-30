import type { Project } from '../types';

export interface MockTargetSpec {
  id: string;
  name: string;
  baseUrl: string;
  description: string;
  expectedOutcome: 'PASSED' | 'FAILED' | 'WARNING';
  expectedDefectLabel: string;
  /**
   * Real executable HTML document for isolated iframe / Playwright / JSDOM crawling.
   */
  html: string;
}

export const MOCK_TARGETS: MockTargetSpec[] = [
  {
    id: 'mock-healthy-app',
    name: 'Clean Healthy App',
    baseUrl: 'https://healthy-demo.qaforge.local',
    description: 'Normal workspace signup & settings transition with zero console or network errors.',
    expectedOutcome: 'PASSED',
    expectedDefectLabel: '0 defects (All flows healthy)',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>AcmeSaaS — Workspace Portal</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 440px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    label { display: block; font-size: 13px; color: #cbd5e1; margin-top: 12px; }
    input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 9px 11px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }
    button { margin-top: 16px; padding: 10px 16px; border-radius: 8px; border: none; background: #10b981; color: #052e16; font-weight: 600; cursor: pointer; }
    .status { margin-top: 14px; padding: 10px; border-radius: 8px; background: #064e3b; color: #a7f3d0; font-size: 13px; }
    nav { display: flex; gap: 12px; margin-bottom: 16px; }
    a { color: #93c5fd; text-decoration: none; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card" id="app-root">
    <nav>
      <a href="#/overview" id="nav-overview">Overview</a>
      <a href="#/settings" id="nav-settings">Settings</a>
    </nav>
    <h1>Workspace Onboarding</h1>
    <form id="onboarding-form">
      <label for="work-email">Work Email</label>
      <input id="work-email" name="email" type="email" placeholder="you@company.com" />
      <label for="org-name">Workspace Name</label>
      <input id="org-name" name="workspace" type="text" placeholder="Acme Corp" />
      <button type="submit" id="save-workspace-btn">Save Workspace</button>
    </form>
    <div id="result-banner"></div>
  </div>
  <script>
    (function () {
      var form = document.getElementById('onboarding-form');
      var banner = document.getElementById('result-banner');
      var navSettings = document.getElementById('nav-settings');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var email = document.getElementById('work-email').value || 'member@example.com';
        banner.className = 'status';
        banner.textContent = 'Workspace saved for ' + email + ' — All checks healthy.';
      });
      navSettings.addEventListener('click', function (e) {
        e.preventDefault();
        history.pushState({}, '', '/settings');
        banner.className = 'status';
        banner.textContent = 'Loaded Workspace Settings panel cleanly.';
      });
    })();
  </script>
</body>
</html>`,
  },
  {
    id: 'mock-console-crash',
    name: 'Console Crash App',
    baseUrl: 'https://crash-demo.qaforge.local',
    description: 'Clicking "Generate Export" throws an unhandled JavaScript TypeError.',
    expectedOutcome: 'FAILED',
    expectedDefectLabel: 'Console Error (Unhandled TypeError)',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Analytics Studio — Export</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 440px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    label { display: block; font-size: 13px; color: #cbd5e1; margin-top: 12px; }
    input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 9px 11px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }
    button { margin-top: 16px; padding: 10px 16px; border-radius: 8px; border: none; background: #8b5cf6; color: #ffffff; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Quarterly Metrics Export</h1>
    <label for="report-title">Report Name</label>
    <input id="report-title" type="text" placeholder="Q4 Revenue Summary" />
    <button type="button" id="export-btn">Generate Export</button>
  </div>
  <script>
    (function () {
      var btn = document.getElementById('export-btn');
      btn.addEventListener('click', function () {
        var reportPayload = undefined;
        // Intentional unhandled TypeError regression for Console vector testing
        return reportPayload.serializeReport();
      });
    })();
  </script>
</body>
</html>`,
  },
  {
    id: 'mock-network-500',
    name: 'Network 500 Failure',
    baseUrl: 'https://checkout-demo.qaforge.local',
    description: 'Checkout button triggers failing /api/pay endpoint returning HTTP 500.',
    expectedOutcome: 'FAILED',
    expectedDefectLabel: 'Network 500 (/api/pay)',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CloudPay — Checkout</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 440px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    label { display: block; font-size: 13px; color: #cbd5e1; margin-top: 12px; }
    input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 9px 11px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }
    button { margin-top: 16px; padding: 10px 16px; border-radius: 8px; border: none; background: #3b82f6; color: #ffffff; font-weight: 600; cursor: pointer; }
    .err { margin-top: 12px; color: #fda4af; font-size: 13px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Upgrade to Growth Plan</h1>
    <label for="billing-email">Billing Email</label>
    <input id="billing-email" type="email" placeholder="finance@company.com" />
    <label for="coupon-code">Coupon Code</label>
    <input id="coupon-code" type="text" placeholder="LAUNCH20" />
    <button type="button" id="checkout-btn">Complete Checkout</button>
    <div id="checkout-msg" class="err"></div>
  </div>
  <script>
    (function () {
      var origFetch = window.fetch;
      window.fetch = function (url, init) {
        if (String(url).indexOf('/api/pay') !== -1 && (location.protocol === 'about:' || !origFetch)) {
          var body = JSON.stringify({ error: 'PAYMENT_GATEWAY_TIMEOUT', message: 'Stripe upstream returned 500 Internal Server Error' });
          return Promise.resolve(new Response(body, { status: 500, statusText: 'Internal Server Error', headers: { 'Content-Type': 'application/json' } }));
        }
        return origFetch ? origFetch.apply(window, arguments) : Promise.reject(new Error('No fetch'));
      };
      document.getElementById('checkout-btn').addEventListener('click', function () {
        var email = document.getElementById('billing-email').value || 'test@example.com';
        var coupon = document.getElementById('coupon-code').value || '';
        window.fetch('/api/pay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ plan: 'growth', email: email, coupon: coupon })
        }).then(function (res) {
          if (!res.ok) {
            document.getElementById('checkout-msg').textContent = 'Payment failed (' + res.status + ')';
          }
        });
      });
    })();
  </script>
</body>
</html>`,
  },
  {
    id: 'mock-dead-end-cta',
    name: 'Dead-End CTA',
    baseUrl: 'https://review-demo.qaforge.local',
    description: '"Submit Review" button produces zero DOM update or navigation after click.',
    expectedOutcome: 'FAILED',
    expectedDefectLabel: 'Dead-End CTA ("Submit Review")',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Storefront — Product Review</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .card { max-width: 440px; margin: 0 auto; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; }
    label { display: block; font-size: 13px; color: #cbd5e1; margin-top: 12px; }
    input { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 9px 11px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }
    button { margin-top: 16px; padding: 10px 16px; border-radius: 8px; border: none; background: #f59e0b; color: #1f2937; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Leave a Product Review</h1>
    <label for="review-headline">Review Headline</label>
    <input id="review-headline" type="text" placeholder="Fast and reliable" />
    <button type="button" id="submit-review-btn">Submit Review</button>
  </div>
  <script>
    (function () {
      document.getElementById('submit-review-btn').addEventListener('click', function () {
        // Intentional dead-end CTA: handler forgets to mutate DOM or call API
        return false;
      });
    })();
  </script>
</body>
</html>`,
  },
  {
    id: 'mock-visual-overlap',
    name: 'Visual Overlap App',
    baseUrl: 'https://layout-demo.qaforge.local',
    description: 'Broken mobile card layout causes overlapping CTA buttons and clipped text.',
    expectedOutcome: 'FAILED',
    expectedDefectLabel: 'Visual Overlap & Clipped CTA',
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Pricing — Mobile Layout</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 16px; }
    .pricing-box { position: relative; width: 320px; height: 140px; background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 16px; }
    #pro-cta { position: absolute; top: 64px; left: 24px; width: 180px; height: 40px; background: #7c3aed; color: #fff; border: none; border-radius: 8px; }
    #enterprise-cta { position: absolute; top: 72px; left: 90px; width: 280px; height: 40px; background: #0ea5e9; color: #fff; border: none; border-radius: 8px; }
  </style>
</head>
<body>
  <div class="pricing-box">
    <h2>Pro &amp; Enterprise Tiers</h2>
    <button type="button" id="pro-cta">Start Pro Trial</button>
    <button type="button" id="enterprise-cta">Contact Enterprise Sales</button>
  </div>
</body>
</html>`,
  },
];

export function getMockTargetById(id?: string): MockTargetSpec | undefined {
  if (!id) return undefined;
  return MOCK_TARGETS.find((t) => t.id === id);
}

export function getMockTargetByUrl(url: string): MockTargetSpec | undefined {
  const normalized = url.trim().replace(/\/+$/, '').toLowerCase();
  return MOCK_TARGETS.find(
    (t) => t.baseUrl.replace(/\/+$/, '').toLowerCase() === normalized
  );
}

export function buildDefaultProjects(): Project[] {
  const now = new Date().toISOString();
  return MOCK_TARGETS.map((target) => {
    const hostname = new URL(target.baseUrl).hostname;
    return {
      id: `proj-${target.id}`,
      name: target.name,
      baseUrl: target.baseUrl,
      allowedDomains: [hostname],
      destructiveActionsBlocked: true,
      mockTargetId: target.id,
      githubRepo: 'qaforge-studio/demo-target',
      createdAt: now,
    };
  });
}
