import type {
  DefectType,
  ProtocolDefectDetails,
  ResolvedSourceFrame,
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
  protocolDetails?: ProtocolDefectDetails;
  resolvedFrames?: ResolvedSourceFrame[];
  verificationStatus: VerificationStatus;
  reproductionCount: number;
}

/**
 * Deterministic 10x Root-Cause Forensics Engine:
 * Extracts failing symbols, de-minified original source frames, HTTP/GraphQL/tRPC failure
 * diagnostics, geometry collision vectors, or WCAG fixes directly from telemetry.
 */
export function analyzeDefectRootCause(input: RootCauseInput): RootCauseInsight {
  const baseConfidence =
    input.verificationStatus === 'VERIFIED_DEFECT'
      ? Math.min(99, 90 + input.reproductionCount * 4)
      : 48;

  const resolvedFrames =
    input.resolvedFrames && input.resolvedFrames.length > 0 ? input.resolvedFrames : undefined;
  const topFrame = resolvedFrames?.[0];
  const fixHints: string[] = [];
  if (topFrame) {
    fixHints.push(
      `Source location: ${topFrame.file}:${topFrame.line}:${topFrame.column}${topFrame.name ? ` (${topFrame.name})` : ''}`
    );
  }

  if (input.type === 'ProtocolError') {
    const details = input.protocolDetails;
    if (details?.protocol === 'graphql') {
      const target = details.operationName || input.endpointUrl || input.pageUrl;
      const modeLabel =
        details.classification === 'graphql_total_failure'
          ? 'GraphQL Total Failure (HTTP 2xx, data: null)'
          : 'GraphQL Partial Failure (HTTP 2xx, partial data + errors[])';
      fixHints.push(`Check resolver paths ${JSON.stringify(details.paths || [])} for ${target}`);
      return {
        category: modeLabel,
        suspectedCause: `GraphQL operation "${target}" returned errors[] inside an HTTP 2xx payload (${details.errorCode || 'GRAPHQL_ERROR'}).`,
        suggestedFix: `Inspect resolver ${JSON.stringify(details.paths?.[0] || [])}, throw typed domain errors or handle partial GraphQL errors explicitly in UI state.`,
        confidenceScore: baseConfidence,
        resolvedFrames,
        fixHints,
      };
    }

    const proc = details?.procedurePath || input.endpointUrl || input.pageUrl;
    fixHints.push(`Check tRPC procedure handler for ${proc}`);
    return {
      category: `tRPC Procedure Error (${details?.errorCode || 'TRPC_ERROR'})`,
      suspectedCause: `tRPC procedure "${proc}" returned an error envelope inside HTTP ${input.httpStatus ?? 200}.`,
      suggestedFix: `Validate input/auth state on "${proc}" and attach an explicit tRPC client error boundary handler.`,
      confidenceScore: baseConfidence,
      resolvedFrames,
      fixHints,
    };
  }

  if (input.type === 'Console') {
    const propMatch = input.errorMessage.match(/reading ['"]([^'"]+)['"]/i);
    if (/undefined|null/i.test(input.errorMessage)) {
      const prop = propMatch?.[1] || 'property';
      fixHints.push(`Guard property access ".${prop}" with optional chaining (?.)`);
      return {
        category: 'Runtime Null / Undefined Dereference',
        suspectedCause: `Event handler or render path for ${input.failingLocator}${topFrame ? ` at ${topFrame.file}:${topFrame.line}` : ''} accessed ".${prop}" on an uninitialized object before data resolved.`,
        suggestedFix: `Guard with optional chaining (obj?.${prop}) and validate state initialization before triggering ${input.failingLocator}.`,
        confidenceScore: baseConfidence,
        resolvedFrames,
        fixHints,
      };
    }
    const frameLocation = topFrame
      ? `${topFrame.file}:${topFrame.line}`
      : input.stackTrace?.split('\n')[1]?.trim() || input.pageUrl;
    fixHints.push(`Wrap async call at ${frameLocation} in try/catch`);
    return {
      category: 'Unhandled Client Exception',
      suspectedCause: `Uncaught runtime exception thrown during ${input.failingLocator} execution at ${frameLocation}.`,
      suggestedFix: `Wrap the async handler in try/catch, inspect top stack frame (${frameLocation}), and render an explicit error state.`,
      confidenceScore: Math.max(82, baseConfidence - 4),
      resolvedFrames,
      fixHints,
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
