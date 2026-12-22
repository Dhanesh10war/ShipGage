import {
  DEFECT_TYPE_TO_PRD,
  type A11yNode,
  type ActionStep,
  type BoundingBox,
  type ConsoleEvent,
  type DefectSeverity,
  type DefectType,
  type DetectedDefect,
  type NetworkEvent,
  type ProtocolDefectDetails,
  type SnapshotFrame,
  type VisualOverlapEvidence,
} from '../types';
import { computeDefectSignature } from './defectSignature';
import { analyzeDefectRootCause } from './rootCauseAnalyzer';

export const DEFAULT_NETWORK_IDLE_DEBOUNCE_MS = 500;
export const DEFAULT_DEAD_END_TIMEOUT_MS = 1000;

export interface CandidateDefect {
  signature: string;
  type: DefectType;
  severity: DefectSeverity;
  errorMessage: string;
  pageUrl: string;
  failingLocator: string;
  fallbackLocators?: string[];
  healedFromLocator?: string;
  healedToLocator?: string;
  stackTrace?: string;
  httpStatus?: number;
  endpointUrl?: string;
  requestPayload?: string;
  responseBody?: string;
  visualEvidence?: VisualOverlapEvidence;
  protocolDetails?: ProtocolDefectDetails;
  visualBaselineStatus?: 'approved_diff' | 'baseline_pending';
  baselineScreenshotUrl?: string;
  baselineMasks?: DetectedDefect['baselineMasks'];
  baselineR2Key?: string;
  baselineSha256?: string;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}

/**
 * Vector 1: Detects console errors, uncaught runtime exceptions, and unhandled Promise rejections.
 */
export function detectConsoleDefects(params: {
  consoleEvents: ConsoleEvent[];
  pageUrl: string;
  failingLocator: string;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}): CandidateDefect[] {
  const defects: CandidateDefect[] = [];
  const seen = new Set<string>();

  for (const evt of params.consoleEvents) {
    if (evt.level !== 'error') continue;
    const key = `Console:${evt.message}:${params.failingLocator}`;
    if (seen.has(key)) continue;
    seen.add(key);

    defects.push({
      signature: key,
      type: 'Console',
      severity: 'HIGH',
      errorMessage: evt.message,
      pageUrl: params.pageUrl,
      failingLocator: params.failingLocator,
      stackTrace: evt.stack || `${evt.message}\n    at ${evt.source || params.pageUrl}`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    });
  }

  return defects;
}

/**
 * Vector 2: Detects HTTP 4xx/5xx failures on background fetch/XHR requests.
 */
export function detectNetworkDefects(params: {
  networkEvents: NetworkEvent[];
  pageUrl: string;
  failingLocator: string;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}): CandidateDefect[] {
  const defects: CandidateDefect[] = [];
  const seen = new Set<string>();

  for (const evt of params.networkEvents) {
    if (evt.status < 400) continue;
    const key = `Network500:${evt.method}:${evt.url}:${evt.status}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const severity: DefectSeverity = evt.status >= 500 ? 'CRITICAL' : 'HIGH';
    defects.push({
      signature: key,
      type: 'Network500',
      severity,
      errorMessage: `HTTP ${evt.status} on ${evt.method} ${evt.url}`,
      pageUrl: params.pageUrl,
      failingLocator: params.failingLocator,
      httpStatus: evt.status,
      endpointUrl: evt.url,
      requestPayload: evt.requestPayload,
      responseBody: evt.responseBody,
      stackTrace: evt.responseBody
        ? `Response (${evt.status}): ${evt.responseBody}`
        : `Request failed with HTTP ${evt.status} at ${evt.url}`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    });
  }

  return defects;
}

function isSelfNavigationLink(clickedNode: A11yNode, urlBefore: string): boolean {
  if (clickedNode.role !== 'link' || !clickedNode.href) return false;
  const rawHref = clickedNode.href.trim();
  if (!rawHref || rawHref.startsWith('#')) return true;
  try {
    const before = new URL(urlBefore);
    const target = new URL(rawHref, before);
    const norm = (u: URL) =>
      `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`.toLowerCase();
    return norm(target) === norm(before);
  } catch {
    return false;
  }
}

/**
 * Vector 3: Detects Dead-End CTAs (clicks producing zero DOM mutation, navigation, or network activity,
 * or redirecting to a 404 page / stuck loading spinner).
 */
export function detectDeadEndDefect(params: {
  clickedNode: A11yNode;
  urlBefore: string;
  urlAfter: string;
  domSignatureBefore: string;
  domSignatureAfter: string;
  newConsoleErrorCount: number;
  newNetworkEventCount: number;
  pageTitleAfter: string;
  hasInfiniteSpinner?: boolean;
  waitDurationMs?: number;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}): CandidateDefect | null {
  const {
    clickedNode,
    urlBefore,
    urlAfter,
    domSignatureBefore,
    domSignatureAfter,
    newConsoleErrorCount,
    newNetworkEventCount,
    pageTitleAfter,
    hasInfiniteSpinner,
    waitDurationMs = DEFAULT_DEAD_END_TIMEOUT_MS,
  } = params;

  const is404 = /\/404(\b|$)/i.test(urlAfter) || /\b404\b.*not\s+found/i.test(pageTitleAfter);

  if (is404) {
    return {
      signature: `DeadEnd:404:${clickedNode.semanticLocator}`,
      type: 'DeadEnd',
      severity: 'HIGH',
      errorMessage: `Clicking "${clickedNode.name}" navigated to a 404 Not Found page (${urlAfter}).`,
      pageUrl: urlAfter,
      failingLocator: clickedNode.semanticLocator,
      stackTrace: `Navigation from ${urlBefore} to ${urlAfter} yielded 404 state.`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    };
  }

  if (hasInfiniteSpinner) {
    return {
      signature: `DeadEnd:Spinner:${clickedNode.semanticLocator}`,
      type: 'DeadEnd',
      severity: 'HIGH',
      errorMessage: `Clicking "${clickedNode.name}" left an unresolved loading spinner after ${waitDurationMs}ms.`,
      pageUrl: urlAfter,
      failingLocator: clickedNode.semanticLocator,
      stackTrace: `aria-busy / spinner state did not resolve within ${waitDurationMs}ms.`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    };
  }

  if (clickedNode.isAlreadyActive || isSelfNavigationLink(clickedNode, urlBefore)) {
    return null;
  }

  const domChanged = domSignatureBefore !== domSignatureAfter;
  const urlChanged = urlBefore !== urlAfter;
  const hadSideEffect =
    domChanged || urlChanged || newConsoleErrorCount > 0 || newNetworkEventCount > 0;

  if (!hadSideEffect && (clickedNode.role === 'button' || clickedNode.role === 'link')) {
    return {
      signature: `DeadEnd:NoOp:${clickedNode.semanticLocator}`,
      type: 'DeadEnd',
      severity: 'HIGH',
      errorMessage: `Dead-End CTA: Clicking "${clickedNode.name}" produced zero DOM mutation or navigation after ${waitDurationMs}ms.`,
      pageUrl: urlAfter,
      failingLocator: clickedNode.semanticLocator,
      stackTrace: `Before/After DOM signature unchanged (${domSignatureBefore.slice(0, 12)}) and URL remained ${urlAfter}.`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    };
  }

  return null;
}

function boxesIntersect(a: BoundingBox, b: BoundingBox, minOverlapPx = 4): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return false;
  }
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlapX > minOverlapPx && overlapY > minOverlapPx;
}

function isBoxContained(outer: BoundingBox, inner: BoundingBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/**
 * Vector 4: Detects overlapping interactive elements, clipped text, and horizontal viewport overflow.
 */
export function detectVisualOverlaps(params: {
  nodes: A11yNode[];
  pageUrl: string;
  viewport: { width: number; height: number };
  documentScrollWidth?: number;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}): CandidateDefect[] {
  const defects: CandidateDefect[] = [];
  const { nodes, pageUrl, viewport, documentScrollWidth } = params;

  // 1. Pairwise bounding-box overlap detection among interactive nodes
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (!boxesIntersect(a.boundingBox, b.boundingBox)) continue;
      if (
        isBoxContained(a.boundingBox, b.boundingBox) ||
        isBoxContained(b.boundingBox, a.boundingBox)
      ) {
        continue;
      }

      const evidence: VisualOverlapEvidence = {
        reason: 'ELEMENT_OVERLAP',
        viewport,
        primaryElement: a.semanticLocator,
        secondaryElement: b.semanticLocator,
        primaryBox: a.boundingBox,
        secondaryBox: b.boundingBox,
      };

      defects.push({
        signature: `VisualOverlap:Pair:${a.semanticLocator}:${b.semanticLocator}`,
        type: 'VisualOverlap',
        severity: 'MEDIUM',
        errorMessage: `Visual overlap detected between "${a.name}" and "${b.name}" at ${viewport.width}x${viewport.height}.`,
        pageUrl,
        failingLocator: a.semanticLocator,
        visualEvidence: evidence,
        stackTrace: `Bounding boxes intersect:\n  1) ${a.semanticLocator} -> (${a.boundingBox.x}, ${a.boundingBox.y}, ${a.boundingBox.width}x${a.boundingBox.height})\n  2) ${b.semanticLocator} -> (${b.boundingBox.x}, ${b.boundingBox.y}, ${b.boundingBox.width}x${b.boundingBox.height})`,
        reproductionSteps: [...params.reproductionSteps],
        snapshots: [...params.snapshots],
      });
      return defects; // Report primary layout collision cleanly per state
    }
  }

  // 2. Clipped text / button overflow check
  for (const node of nodes) {
    if (node.isClipped) {
      defects.push({
        signature: `VisualOverlap:Clipped:${node.semanticLocator}`,
        type: 'VisualOverlap',
        severity: 'MEDIUM',
        errorMessage: `Clipped element text detected on "${node.name}" (scrollWidth exceeds clientWidth).`,
        pageUrl,
        failingLocator: node.semanticLocator,
        visualEvidence: {
          reason: 'CLIPPED_TEXT',
          viewport,
          primaryElement: node.semanticLocator,
          primaryBox: node.boundingBox,
        },
        stackTrace: `Element ${node.semanticLocator} overflows its container bounds at ${viewport.width}x${viewport.height}.`,
        reproductionSteps: [...params.reproductionSteps],
        snapshots: [...params.snapshots],
      });
      return defects;
    }
  }

  // 3. Horizontal viewport overflow check
  if (typeof documentScrollWidth === 'number' && documentScrollWidth > viewport.width + 2) {
    const overflowPx = Math.round(documentScrollWidth - viewport.width);
    defects.push({
      signature: `VisualOverlap:Overflow:${pageUrl}:${viewport.width}`,
      type: 'VisualOverlap',
      severity: 'MEDIUM',
      errorMessage: `Horizontal viewport overflow of ${overflowPx}px detected at ${viewport.width}x${viewport.height}.`,
      pageUrl,
      failingLocator: 'page.locator("body")',
      visualEvidence: {
        reason: 'HORIZONTAL_OVERFLOW',
        viewport,
        primaryElement: 'document.documentElement',
        overflowPx,
      },
      stackTrace: `documentElement.scrollWidth (${documentScrollWidth}px) > viewport.width (${viewport.width}px).`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    });
  }

  return defects;
}

/**
 * Vector 5: Detects WCAG 2.2 AA accessibility violations (unlabeled interactive controls
 * missing accessible text, aria-label, or associated <label>/placeholder).
 */
export function detectA11yViolations(params: {
  nodes: A11yNode[];
  pageUrl: string;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
}): CandidateDefect[] {
  const unlabeled = params.nodes.find((n) => n.hasAccessibleName === false && !n.disabled);
  if (!unlabeled) return [];

  return [
    {
      signature: `A11yViolation:Unlabeled:${unlabeled.semanticLocator}`,
      type: 'A11yViolation',
      severity: 'MEDIUM',
      errorMessage: `Accessibility violation: <${unlabeled.tagName}> (${unlabeled.role}) is missing an accessible name or label.`,
      pageUrl: params.pageUrl,
      failingLocator: unlabeled.semanticLocator,
      fallbackLocators: unlabeled.fallbackLocators,
      stackTrace: `Element ${unlabeled.tagName}#${unlabeled.id} has empty textContent, aria-label, associated <label>, placeholder, and title attributes (WCAG 4.1.2 Name, Role, Value).`,
      reproductionSteps: [...params.reproductionSteps],
      snapshots: [...params.snapshots],
    },
  ];
}

/**
 * Promotes a CandidateDefect into a persisted DetectedDefect record.
 */
export function materializeDefect(
  candidate: CandidateDefect,
  params: {
    id: string;
    testRunId: string;
    projectId?: string;
    verificationStatus: DetectedDefect['verificationStatus'];
    reproductionCount: number;
    reproducedSuccessfully: boolean;
    flakeScore?: number;
    flakeSampleSize?: number;
    scriptId?: string;
  }
): DetectedDefect {
  const latestScreenshot =
    [...candidate.snapshots].reverse().find((s) => Boolean(s.screenshotDataUrl))
      ?.screenshotDataUrl ?? undefined;

  const rootCause = analyzeDefectRootCause({
    type: candidate.type,
    errorMessage: candidate.errorMessage,
    pageUrl: candidate.pageUrl,
    failingLocator: candidate.failingLocator,
    stackTrace: candidate.stackTrace,
    httpStatus: candidate.httpStatus,
    endpointUrl: candidate.endpointUrl,
    responseBody: candidate.responseBody,
    visualEvidence: candidate.visualEvidence,
    protocolDetails: candidate.protocolDetails,
    verificationStatus: params.verificationStatus,
    reproductionCount: params.reproductionCount,
  });

  const sigInfo = computeDefectSignature({
    projectId: params.projectId || 'default',
    vector: candidate.type,
    routeKey: candidate.pageUrl,
    message: candidate.errorMessage,
  });

  return {
    id: params.id,
    testRunId: params.testRunId,
    type: candidate.type,
    prdType: DEFECT_TYPE_TO_PRD[candidate.type],
    severity: candidate.severity,
    verificationStatus: params.verificationStatus,
    reproductionCount: params.reproductionCount,
    reproducedSuccessfully: params.reproducedSuccessfully,
    errorMessage: candidate.errorMessage,
    pageUrl: candidate.pageUrl,
    failingLocator: candidate.failingLocator,
    fallbackLocators: candidate.fallbackLocators,
    healedFromLocator: candidate.healedFromLocator,
    healedToLocator: candidate.healedToLocator,
    stackTrace: candidate.stackTrace,
    httpStatus: candidate.httpStatus,
    endpointUrl: candidate.endpointUrl,
    requestPayload: candidate.requestPayload,
    responseBody: candidate.responseBody,
    screenshotUrl: latestScreenshot,
    baselineScreenshotUrl: candidate.baselineScreenshotUrl,
    visualEvidence: candidate.visualEvidence,
    protocolDetails: candidate.protocolDetails,
    visualBaselineStatus: candidate.visualBaselineStatus,
    baselineMasks: candidate.baselineMasks,
    baselineR2Key: candidate.baselineR2Key,
    baselineSha256: candidate.baselineSha256,
    signatureHash: sigInfo.signature,
    routeKey: sigInfo.routeKey,
    flakeScore: params.flakeScore,
    flakeSampleSize: params.flakeSampleSize,
    rootCause,
    reproductionSteps: candidate.reproductionSteps,
    snapshots: candidate.snapshots,
    createdAt: new Date().toISOString(),
    scriptId: params.scriptId,
  };
}
