import type { Browser, BrowserContext, Page } from 'playwright';
import type { ActionStep, StorageState } from '../../types';
import type { CandidateDefect } from '../defectDetector';
import type { FlowPostcondition, FlowSpec, FlowStep } from './flowSpec';

export interface FlowStepResult {
  stepId: string;
  label: string;
  passed: boolean;
  stoppedBeforeTransaction?: boolean;
  failureReason?: string;
  checkpointState?: StorageState;
}

export interface FlowExecutionResult {
  flowId: string;
  status: 'passed' | 'failed' | 'stopped_before_transaction';
  stepResults: FlowStepResult[];
  candidates: CandidateDefect[];
}

function parseCurrencyNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9.-]+/g, '');
  if (!cleaned) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

/**
 * Checks whether the current DOM appears to use Stripe test-mode keys (`pk_test_`),
 * so real production payment forms are never submitted even if `allowTransactionalFlows` is enabled.
 */
export async function detectStripeTestMode(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const html = document.documentElement?.innerHTML || '';
    if (/\bpk_test_[a-zA-Z0-9]{8,}/.test(html)) return true;
    const keyInput = document.querySelector<HTMLInputElement>(
      'input[name="stripePublishableKey"], [data-stripe-key]'
    );
    const val = keyInput?.value || keyInput?.getAttribute('data-stripe-key') || '';
    return /\bpk_test_/.test(val);
  });
}

async function readPostconditionPreState(
  page: Page,
  conditions: FlowPostcondition[]
): Promise<Map<FlowPostcondition, number | null>> {
  const before = new Map<FlowPostcondition, number | null>();
  for (const cond of conditions) {
    if (cond.type === 'cartCountDelta') {
      const txt = await page
        .locator(cond.selector)
        .first()
        .textContent()
        .catch(() => null);
      before.set(cond, parseCurrencyNumber(txt));
    }
  }
  return before;
}

async function evaluatePostcondition(
  page: Page,
  cond: FlowPostcondition,
  preState: Map<FlowPostcondition, number | null>,
  recentResponses: Array<{ url: string; status: number }>
): Promise<{ ok: boolean; reason?: string }> {
  if (cond.type === 'cartCountDelta') {
    const beforeVal = preState.get(cond) ?? 0;
    const afterTxt = await page
      .locator(cond.selector)
      .first()
      .textContent()
      .catch(() => null);
    const afterVal = parseCurrencyNumber(afterTxt);
    if (afterVal === null) {
      return { ok: false, reason: `Cart counter "${cond.selector}" missing numeric value.` };
    }
    const actualDelta = afterVal - beforeVal;
    if (actualDelta !== cond.delta) {
      return {
        ok: false,
        reason: `Expected cart count delta ${cond.delta} (${beforeVal} -> ${beforeVal + cond.delta}), got ${afterVal}.`,
      };
    }
    return { ok: true };
  }

  if (cond.type === 'lineItemTotalEqualsSum') {
    const { itemTexts, totalText } = await page.evaluate(
      ({ itemsSel, totalSel }) => {
        const items = Array.from(document.querySelectorAll(itemsSel)).map(
          (el) => el.textContent || ''
        );
        const totalEl = document.querySelector(totalSel);
        return { itemTexts: items, totalText: totalEl?.textContent || '' };
      },
      { itemsSel: cond.itemPricesSelector, totalSel: cond.totalSelector }
    );
    const nums = itemTexts.map(parseCurrencyNumber).filter((n): n is number => n !== null);
    const expectedSum = nums.reduce((acc, n) => acc + n, 0);
    const displayedTotal = parseCurrencyNumber(totalText);
    if (displayedTotal === null) {
      return { ok: false, reason: `Displayed total "${cond.totalSelector}" unreadable.` };
    }
    if (Math.abs(displayedTotal - expectedSum) > 0.01) {
      return {
        ok: false,
        reason: `Cart total mismatch: line items sum to ${expectedSum.toFixed(2)}, but total renders ${displayedTotal.toFixed(2)}.`,
      };
    }
    return { ok: true };
  }

  if (cond.type === 'urlPattern') {
    const matches = new RegExp(cond.pattern).test(page.url());
    return matches
      ? { ok: true }
      : { ok: false, reason: `Expected URL matching /${cond.pattern}/, landed at ${page.url()}.` };
  }

  if (cond.type === 'networkStatus') {
    const hit = recentResponses.find((r) => r.url.includes(cond.urlSubstring));
    if (!hit) {
      return { ok: false, reason: `Expected response matching "${cond.urlSubstring}" not seen.` };
    }
    if (hit.status !== cond.expectedStatus) {
      return {
        ok: false,
        reason: `Expected HTTP ${cond.expectedStatus} for ${cond.urlSubstring}, got HTTP ${hit.status}.`,
      };
    }
    return { ok: true };
  }

  if (cond.type === 'elementVisible') {
    const visible = await page
      .locator(cond.selector)
      .first()
      .isVisible()
      .catch(() => false);
    return visible
      ? { ok: true }
      : { ok: false, reason: `Expected element "${cond.selector}" to be visible.` };
  }

  return { ok: true };
}

/**
 * Executes a multi-step stateful `FlowSpec`, capturing `storageState` checkpoints after each step,
 * evaluating measurable postconditions, and gating transactional payments behind
 * `allowTransactionalFlows && Stripe pk_test_`.
 */
export async function runStatefulFlow(params: {
  page: Page;
  context: BrowserContext;
  flow: FlowSpec;
  baseUrl: string;
  allowTransactionalFlows?: boolean;
}): Promise<FlowExecutionResult> {
  const { page, context, flow, baseUrl } = params;
  const stepResults: FlowStepResult[] = [];
  const candidates: CandidateDefect[] = [];
  const accumulatedSteps: ActionStep[] = [
    {
      stepIndex: 1,
      actionType: 'goto',
      targetLocator: 'page.goto',
      targetLabel: page.url() || baseUrl,
      urlBefore: 'about:blank',
      urlAfter: page.url() || baseUrl,
      domSummaryBefore: 'Flow start',
      domSummaryAfter: 'Flow loaded',
      durationMs: 0,
      timestamp: new Date().toISOString(),
    },
  ];

  const recentResponses: Array<{ url: string; status: number }> = [];
  const onRes = (res: { url: () => string; status: () => number }) => {
    recentResponses.push({ url: res.url(), status: res.status() });
  };
  page.on('response', onRes);

  try {
    let prevCheckpoint = (await context.storageState()) as StorageState;

    for (const step of flow.steps) {
      if (step.action === 'submitPayment') {
        const isStripeTest = await detectStripeTestMode(page);
        if (!params.allowTransactionalFlows || !isStripeTest) {
          stepResults.push({
            stepId: step.id,
            label: step.label,
            passed: true,
            stoppedBeforeTransaction: true,
            checkpointState: prevCheckpoint,
          });
          return {
            flowId: flow.id,
            status: 'stopped_before_transaction',
            stepResults,
            candidates,
          };
        }
      }

      const preState = await readPostconditionPreState(page, step.expect);
      const urlBefore = page.url();
      const respBefore = recentResponses.length;
      const loc = page.locator(step.target).first();

      if (step.action === 'goto') {
        await page.goto(new URL(step.target, baseUrl).toString(), {
          waitUntil: 'domcontentloaded',
          timeout: 15_000,
        });
      } else if (step.action === 'click' || step.action === 'submitPayment') {
        await loc.click({ timeout: 4000 });
      } else if (step.action === 'fill') {
        await loc.fill(step.input ?? '', { timeout: 4000 });
        await loc.dispatchEvent('change').catch(() => {});
      } else if (step.action === 'select') {
        await loc.selectOption(step.input ?? '', { timeout: 4000 });
      } else if (step.action === 'wait') {
        await page.waitForTimeout(Number(step.input || 300));
      }

      await page.waitForTimeout(150);

      const actionRecord: ActionStep = {
        stepIndex: accumulatedSteps.length + 1,
        actionType: step.action === 'submitPayment' ? 'click' : step.action,
        targetLocator: `page.locator('${step.target.replace(/'/g, "\\'")}')`,
        targetLabel: step.label,
        inputValue: step.input,
        checkpointStorageState: prevCheckpoint,
        urlBefore,
        urlAfter: page.url(),
        domSummaryBefore: step.label,
        domSummaryAfter: page.url(),
        durationMs: 150,
        timestamp: new Date().toISOString(),
      };
      accumulatedSteps.push(actionRecord);

      let failedReason: string | undefined;
      for (const cond of step.expect) {
        const res = await evaluatePostcondition(
          page,
          cond,
          preState,
          recentResponses.slice(respBefore)
        );
        if (!res.ok) {
          failedReason = res.reason;
          break;
        }
      }

      if (failedReason) {
        stepResults.push({
          stepId: step.id,
          label: step.label,
          passed: false,
          failureReason: failedReason,
          checkpointState: prevCheckpoint,
        });
        candidates.push({
          signature: `Flow:${flow.id}:${step.id}:${failedReason}`,
          type: 'DeadEnd',
          severity: 'HIGH',
          errorMessage: `Flow "${flow.name}" step "${step.label}" failed: ${failedReason}`,
          pageUrl: page.url(),
          failingLocator: actionRecord.targetLocator,
          stackTrace: `Failed flow postcondition on step ${step.id} (url=${page.url()}): ${failedReason}`,
          reproductionSteps: [accumulatedSteps[0], actionRecord],
          snapshots: [],
        });
        return {
          flowId: flow.id,
          status: 'failed',
          stepResults,
          candidates,
        };
      }

      prevCheckpoint = (await context.storageState()) as StorageState;
      stepResults.push({
        stepId: step.id,
        label: step.label,
        passed: true,
        checkpointState: prevCheckpoint,
      });
    }

    return {
      flowId: flow.id,
      status: 'passed',
      stepResults,
      candidates,
    };
  } finally {
    page.off('response', onRes);
  }
}

/**
 * Replays a single failed flow step directly from its saved `storageState` checkpoint in an
 * isolated browser context so flaky state transitions never pollute the Replay Gate.
 */
export async function replayFlowStepFromCheckpoint(params: {
  browser: Browser;
  url: string;
  step: FlowStep;
  checkpointState?: StorageState;
}): Promise<{ reproduced: boolean; reason?: string }> {
  const ctx = await params.browser.newContext({
    storageState: params.checkpointState,
  });
  const page = await ctx.newPage();
  const recentResponses: Array<{ url: string; status: number }> = [];
  page.on('response', (r) => recentResponses.push({ url: r.url(), status: r.status() }));

  try {
    await page.goto(params.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    const preState = await readPostconditionPreState(page, params.step.expect);
    const loc = page.locator(params.step.target).first();
    if (params.step.action === 'fill') {
      await loc.fill(params.step.input ?? '', { timeout: 4000 });
      await loc.dispatchEvent('change').catch(() => {});
    } else if (params.step.action === 'click' || params.step.action === 'submitPayment') {
      await loc.click({ timeout: 4000 });
    } else if (params.step.action === 'select') {
      await loc.selectOption(params.step.input ?? '', { timeout: 4000 });
    }
    await page.waitForTimeout(150);

    for (const cond of params.step.expect) {
      const check = await evaluatePostcondition(page, cond, preState, recentResponses);
      if (!check.ok) {
        return { reproduced: true, reason: check.reason };
      }
    }
    return { reproduced: false };
  } finally {
    await ctx.close();
  }
}
