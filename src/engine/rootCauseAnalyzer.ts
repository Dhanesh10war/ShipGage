import type {
  DefectType,
  RootCauseInsight,
  VerificationStatus,
  VisualOverlapEvidence,
} from '../types';

interface RootCauseInput {
  type: DefectType;
  errorMessage: string;
  pageUrl: string;
  failingLocator: string;
  stackTrace?: string;
  httpStatus?: number;
  endpointUrl?: string;
  responseBody?: string;
  visualEvidence?: VisualOverlapEvidence;
  verificationStatus: VerificationStatus;
  reproductionCount: number;
}

/**
 * Deterministic 10x Root-Cause Forensics Engine:
 * Extracts failing symbols, HTTP failure diagnostics, geometry collision vectors,
 * or WCAG fixes directly from telemetry to eliminate manual triage guesswork.
 */
export function analyzeDefectRootCause(input: RootCauseInput): RootCauseInsight {
  const baseConfidence =
    input.verificationStatus === 'VERIFIED_DEFECT'
      ? Math.min(99, 90 + input.reproductionCount * 4)
      : 48;

  if (input.type === 'Console') {
    const propMatch = input.errorMessage.match(/reading ['"]([^'"]+)['"]/i);
    if (/undefined|null/i.test(input.errorMessage)) {
      const prop = propMatch?.[1] || 'property';
      return {
        category: 'Runtime Null / Undefined Dereference',
        suspectedCause: `Event handler or render path for ${input.failingLocator} accessed ".${prop}" on an uninitialized object before data resolved.`,
        suggestedFix: `Guard with optional chaining (obj?.${prop}) and validate state initialization before triggering ${input.failingLocator}.`,
        confidenceScore: baseConfidence,
      };
    }
    return {
      category: 'Unhandled Client Exception',
      suspectedCause: `Uncaught runtime exception thrown during ${input.failingLocator} execution at ${input.pageUrl}.`,
      suggestedFix: `Wrap the async handler in try/catch, inspect top stack frame (${input.stackTrace?.split('\n')[1]?.trim() || input.pageUrl}), and render an explicit error state.`,
      confidenceScore: Math.max(82, baseConfidence - 4),
    };
  }

  if (input.type === 'Network500') {
    const status = input.httpStatus ?? 500;
    const endpoint = input.endpointUrl || input.pageUrl;
    if (status === 401 || status === 403) {
      return {
        category: `Auth / Permission Rejected (HTTP ${status})`,
        suspectedCause: `Request to ${endpoint} was rejected (${status}) due to missing/expired session cookie, CSRF token, or CORS preflight headers.`,
        suggestedFix: `Verify Authorization/cookie forwarding for ${endpoint} and handle ${status} gracefully in UI with re-auth prompt.`,
        confidenceScore: baseConfidence,
      };
    }
    if (status === 404) {
      return {
        category: 'Missing Backend Endpoint (HTTP 404)',
        suspectedCause: `${input.failingLocator} dispatches a request to nonexistent route ${endpoint}.`,
        suggestedFix: `Align frontend API path (${endpoint}) with deployed backend router prefix and return typed JSON error fallback.`,
        confidenceScore: baseConfidence,
      };
    }
    const bodyHint = input.responseBody ? ` Body: ${input.responseBody.slice(0, 90)}` : '';
    return {
      category: `Backend Server Failure (HTTP ${status})`,
      suspectedCause: `${endpoint} returned HTTP ${status} after ${input.failingLocator} action.${bodyHint}`,
      suggestedFix: `Inspect server logs for ${endpoint}, add upstream timeout/idempotency retry, and prevent unhandled UI rejection on >=500 responses.`,
      confidenceScore: baseConfidence,
    };
  }

  if (input.type === 'DeadEnd') {
    if (/404/i.test(input.errorMessage)) {
      return {
        category: 'Broken Internal Navigation Route (404)',
        suspectedCause: `Clicking ${input.failingLocator} routed to a non-existent path (${input.pageUrl}).`,
        suggestedFix: `Update the href / router link target on ${input.failingLocator} or add a matching SPA route handler.`,
        confidenceScore: baseConfidence,
      };
    }
    if (/spinner|aria-busy/i.test(input.errorMessage)) {
      return {
        category: 'Infinite Loading Spinner / Stuck Async State',
        suspectedCause: `${input.failingLocator} triggered loading UI without settling via finally() or network completion.`,
        suggestedFix: `Always clear loading/aria-busy state in a finally {} block and enforce a fetch AbortController timeout.`,
        confidenceScore: baseConfidence,
      };
    }
    return {
      category: 'Dead-End CTA / Detached Event Handler',
      suspectedCause: `${input.failingLocator} produced zero DOM mutation, URL change, or API request — missing onClick/onSubmit handler or swallowed validation.`,
      suggestedFix: `Bind a working onClick/onSubmit handler on ${input.failingLocator} and surface validation feedback when prerequisites fail.`,
      confidenceScore: Math.max(85, baseConfidence - 3),
    };
  }

  if (input.type === 'VisualOverlap') {
    const ev = input.visualEvidence;
    if (ev?.reason === 'ELEMENT_OVERLAP' && ev.secondaryElement) {
      return {
        category: 'Responsive Box Collision',
        suspectedCause: `${ev.primaryElement} (${ev.primaryBox?.width}x${ev.primaryBox?.height}) intersects ${ev.secondaryElement} at ${ev.viewport.width}x${ev.viewport.height}.`,
        suggestedFix: `Apply flex-wrap: wrap, gap, or responsive grid stacking below ${ev.viewport.width}px instead of fixed positioning/negative margins.`,
        confidenceScore: baseConfidence,
      };
    }
    if (ev?.reason === 'CLIPPED_TEXT') {
      return {
        category: 'Overflow / Clipped Interactive Label',
        suspectedCause: `${input.failingLocator} exceeds container bounds cleanly without wrapping at ${ev.viewport.width}px.`,
        suggestedFix: `Replace fixed width/nowrap with min-w-0, break-words, or responsive padding so label text never clips.`,
        confidenceScore: baseConfidence,
      };
    }
    return {
      category: 'Horizontal Viewport Overflow / Layout Shift',
      suspectedCause: `Document scrollWidth exceeds ${ev?.viewport.width ?? 390}px viewport by ${ev?.overflowPx ?? '>2'}px.`,
      suggestedFix: `Locate wide fixed-width blocks (use max-w-full, overflow-x: clip only after fixing min-w-0 flex children).`,
      confidenceScore: baseConfidence,
    };
  }

  return {
    category: 'WCAG 2.2 AA Missing Accessible Name',
    suspectedCause: `Interactive element ${input.failingLocator} lacks visible text, aria-label, or associated <label for="...">.`,
    suggestedFix: `Add a descriptive aria-label="..." or wrap the control with <label htmlFor="...">...</label> so screen readers and Playwright semantic locators can target it.`,
    confidenceScore: baseConfidence,
  };
}
