import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { synthesizePlaywrightScript } from '../../src/engine/scriptSynthesizer';
import type { DetectedDefect } from '../../src/types';

describe('Self-Healing Playwright Code Synthesizer (Day 6)', () => {
  it('generates standalone, type-safe .spec.ts with semantic locators that compiles with zero TS diagnostics', () => {
    const defect: DetectedDefect = {
      id: 'def-synth-1',
      testRunId: 'run-synth-1',
      type: 'Network500',
      prdType: 'NETWORK_FAILURE',
      severity: 'CRITICAL',
      verificationStatus: 'VERIFIED_DEFECT',
      reproductionCount: 2,
      reproducedSuccessfully: true,
      errorMessage: 'HTTP 500 on POST /api/pay',
      pageUrl: 'https://checkout-demo.qaforge.local',
      failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
      httpStatus: 500,
      endpointUrl: '/api/pay',
      reproductionSteps: [
        {
          stepIndex: 1,
          actionType: 'goto',
          targetLocator: 'page.goto',
          targetLabel: 'https://checkout-demo.qaforge.local',
          urlBefore: 'about:blank',
          urlAfter: 'https://checkout-demo.qaforge.local',
          domSummaryBefore: 'empty',
          domSummaryAfter: 'loaded',
          durationMs: 25,
          timestamp: '2026-11-30T08:00:00.000Z',
        },
        {
          stepIndex: 2,
          actionType: 'fill',
          targetLocator: "page.getByLabel('Billing Email')",
          targetLabel: 'Billing Email',
          inputValue: 'test+qaforge@example.com',
          urlBefore: 'https://checkout-demo.qaforge.local',
          urlAfter: 'https://checkout-demo.qaforge.local',
          domSummaryBefore: 'loaded',
          domSummaryAfter: 'filled',
          durationMs: 12,
          timestamp: '2026-11-30T08:00:01.000Z',
        },
        {
          stepIndex: 3,
          actionType: 'click',
          targetLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
          targetLabel: 'Complete Checkout',
          urlBefore: 'https://checkout-demo.qaforge.local',
          urlAfter: 'https://checkout-demo.qaforge.local',
          domSummaryBefore: 'filled',
          domSummaryAfter: 'error',
          durationMs: 120,
          timestamp: '2026-11-30T08:00:02.000Z',
        },
      ],
      snapshots: [],
      createdAt: '2026-11-30T08:00:03.000Z',
    };

    const script = synthesizePlaywrightScript(defect, {
      name: 'Network 500 Failure',
      baseUrl: 'https://checkout-demo.qaforge.local',
    });

    expect(script.fileName).toMatch(/^regression-.*\.spec\.ts$/);
    expect(script.codeContent).toContain("import { test, expect } from '@playwright/test';");
    expect(script.codeContent).toContain("await page.getByLabel('Billing Email').fill(");
    expect(script.codeContent).toContain(
      "await page.getByRole('button', { name: 'Complete Checkout' }).click();"
    );

    const transpiled = ts.transpileModule(script.codeContent, {
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        strict: true,
      },
    });
    expect(transpiled.diagnostics ?? []).toEqual([]);

    const resilientDefect: DetectedDefect = {
      ...defect,
      rootCause: {
        category: 'Backend Server Failure (HTTP 500)',
        suspectedCause: 'POST /api/pay crashed',
        suggestedFix: 'Handle timeout retry cleanly.',
        confidenceScore: 98,
      },
      reproductionSteps: [
        ...defect.reproductionSteps.slice(0, 2),
        {
          ...defect.reproductionSteps[2],
          fallbackLocators: ["page.getByTestId('checkout-btn')"],
        },
      ],
    };
    const enhanced = synthesizePlaywrightScript(
      resilientDefect,
      { name: 'Checkout', baseUrl: 'https://checkout-demo.qaforge.local' },
      { includeSelfHealingHelper: true, useTestSteps: true }
    );
    expect(enhanced.codeContent).toContain('resolveResilient(page,');
    expect(enhanced.codeContent).toContain('await test.step(');
    expect(enhanced.codeContent).toContain('Root Cause (98%)');

    const enhancedDiag = ts.transpileModule(enhanced.codeContent, {
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
        strict: true,
      },
    });
    expect(enhancedDiag.diagnostics ?? []).toEqual([]);
  });
});
