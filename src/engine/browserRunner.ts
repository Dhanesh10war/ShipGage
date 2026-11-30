import type {
  A11yNode,
  ActionStep,
  ConsoleEvent,
  DetectedDefect,
  NetworkEvent,
  PlaywrightScript,
  Project,
  SnapshotFrame,
  StorageState,
  TestRun,
  TriggerType,
} from '../types';
import { getMockTargetById, getMockTargetByUrl } from '../data/mockTargets';
import { isUrlWithinDomainBounds, parseA11yTree } from './a11yParser';
import { buildStorageInjectionScript, parseStorageState } from './authInjector';
import {
  DEFAULT_DEAD_END_TIMEOUT_MS,
  detectConsoleDefects,
  detectDeadEndDefect,
  detectNetworkDefects,
  detectVisualOverlaps,
  type CandidateDefect,
} from './defectDetector';
import { applySyntheticInputToElement, generateSyntheticValue } from './formFiller';
import { PageGraph } from './pageGraph';
import { verifyDefectWithReplayGate } from './replayGate';
import { synthesizePlaywrightScript } from './scriptSynthesizer';

export interface BrowserAuditCallbacks {
  onLog?: (line: string) => void;
  onStep?: (step: ActionStep) => void;
}

interface TelemetryBridge {
  consoleEvents: ConsoleEvent[];
  networkEvents: NetworkEvent[];
  lastMutationAt: number;
}

interface FrameHandle {
  iframe: HTMLIFrameElement;
  doc: Document;
  win: Window;
  telemetry: TelemetryBridge;
  cleanup: () => void;
}

function hashDomText(doc: Document): string {
  const html = doc.body?.innerHTML ?? '';
  const url = doc.location?.href ?? '';
  const combined = `${url}::${html}`;
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    h ^= combined.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function summarizeDom(doc: Document): string {
  const title = doc.title || 'Untitled';
  const textLen = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim().length;
  const interactiveCount = doc.querySelectorAll('button, a[href], input, select, textarea').length;
  return `${title} | ${interactiveCount} interactive nodes | ${textLen} chars`;
}

function buildInjectedHtml(rawHtml: string, storageState: StorageState): string {
  const storageScript = buildStorageInjectionScript(storageState);
  const hookScript = `
    <script>
      (function () {
        ${storageScript}
        window.__qaforge = {
          consoleEvents: [],
          networkEvents: [],
          lastMutationAt: Date.now()
        };
        var origErr = console.error;
        console.error = function () {
          var msg = Array.prototype.slice.call(arguments).map(String).join(' ');
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: msg,
            stack: new Error(msg).stack,
            source: location.href,
            timestamp: new Date().toISOString()
          });
          return origErr.apply(console, arguments);
        };
        window.addEventListener('error', function (e) {
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: e.message || String(e.error || 'Uncaught Error'),
            stack: (e.error && e.error.stack) || (e.filename + ':' + e.lineno + ':' + e.colno),
            source: e.filename || location.href,
            timestamp: new Date().toISOString()
          });
        });
        window.addEventListener('unhandledrejection', function (e) {
          var reason = e.reason;
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: (reason && reason.message) || String(reason || 'Unhandled Promise Rejection'),
            stack: reason && reason.stack,
            source: location.href,
            timestamp: new Date().toISOString()
          });
        });
        var nativeFetch = window.fetch;
        if (typeof nativeFetch === 'function') {
          window.fetch = function (input, init) {
            var started = Date.now();
            var url = typeof input === 'string' ? input : (input && input.url) || '';
            var method = (init && init.method) || 'GET';
            var payload = init && init.body ? String(init.body) : undefined;
            return nativeFetch.apply(window, arguments).then(function (res) {
              var clone = res.clone();
              return clone.text().catch(function () { return ''; }).then(function (bodyText) {
                window.__qaforge.networkEvents.push({
                  url: url,
                  method: method,
                  status: res.status,
                  requestPayload: payload,
                  responseBody: bodyText.slice(0, 600),
                  durationMs: Date.now() - started,
                  timestamp: new Date().toISOString()
                });
                return res;
              });
            });
          };
        }
      })();
    </script>
  `;

  if (rawHtml.includes('<head>')) {
    return rawHtml.replace('<head>', `<head>\n${hookScript}`);
  }
  return `${hookScript}\n${rawHtml}`;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function mountIsolatedFrame(html: string, storageState: StorageState): Promise<FrameHandle> {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '390px';
  iframe.style.height = '844px';
  iframe.style.visibility = 'hidden';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');

  const loaded = new Promise<void>((resolve) => {
    iframe.onload = () => resolve();
  });

  iframe.srcdoc = buildInjectedHtml(html, storageState);
  document.body.appendChild(iframe);
  await loaded;
  await waitMs(30);

  const doc = iframe.contentDocument!;
  const win = iframe.contentWindow!;
  const bridge = (win as unknown as { __qaforge?: TelemetryBridge }).__qaforge ?? {
    consoleEvents: [],
    networkEvents: [],
    lastMutationAt: Date.now(),
  };

  // Re-wrap fetch in case app script overrode window.fetch inside body
  const appFetch = win.fetch?.bind(win);
  if (typeof appFetch === 'function') {
    win.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const started = Date.now();
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method || 'GET';
      const payload = init?.body ? String(init.body) : undefined;
      return appFetch(input, init).then(async (res) => {
        let bodyText: string;
        try {
          bodyText = await res.clone().text();
        } catch {
          bodyText = '';
        }
        bridge.networkEvents.push({
          url,
          method,
          status: res.status,
          requestPayload: payload,
          responseBody: bodyText.slice(0, 600),
          durationMs: Date.now() - started,
          timestamp: new Date().toISOString(),
        });
        return res;
      });
    };
  }

  return {
    iframe,
    doc,
    win,
    telemetry: bridge,
    cleanup: () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    },
  };
}

function captureSnapshot(
  frame: FrameHandle,
  stepIndex: number,
  displayUrl: string,
  highlightedNode?: A11yNode,
  secondaryBox?: A11yNode['boundingBox']
): SnapshotFrame {
  return {
    stepIndex,
    title: frame.doc.title || 'Target Page',
    url: displayUrl,
    viewport: { width: 390, height: 844 },
    domSignature: hashDomText(frame.doc),
    domSummary: summarizeDom(frame.doc),
    htmlPreview: frame.doc.body?.innerHTML?.slice(0, 2400) || '',
    highlightedBox: highlightedNode?.boundingBox,
    secondaryBox,
    consoleEvents: [...frame.telemetry.consoleEvents],
    networkEvents: [...frame.telemetry.networkEvents],
    capturedAt: new Date().toISOString(),
  };
}

function findElementForNode(doc: Document, node: A11yNode): Element | null {
  if (node.id && !node.id.startsWith('a11y-')) {
    const byId = doc.getElementById(node.id);
    if (byId) return byId;
  }
  const candidates = Array.from(doc.querySelectorAll(node.tagName));
  return (
    candidates.find((el) => {
      const txt = el.textContent?.replace(/\s+/g, ' ').trim();
      const label = el.getAttribute('aria-label')?.trim() || el.getAttribute('placeholder')?.trim();
      return txt === node.name || label === node.name;
    }) ??
    candidates[0] ??
    null
  );
}

/**
 * Executes a full autonomous crawl + Replay Verification Gate + Playwright Script Synthesis
 * inside an isolated browser sandbox iframe for zero-backend static deployments.
 */
export async function runBrowserSandboxAudit(
  project: Project,
  options: {
    triggerType?: TriggerType;
    deadEndWaitMs?: number;
    callbacks?: BrowserAuditCallbacks;
  } = {}
): Promise<TestRun> {
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const runId = `run-${startedAtMs}`;
  const logs: string[] = [];
  const log = (msg: string) => {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
    logs.push(line);
    options.callbacks?.onLog?.(line);
  };

  const parsedAuth = parseStorageState(project.storageStateJson || '', project.baseUrl);
  const mockTarget = getMockTargetById(project.mockTargetId) || getMockTargetByUrl(project.baseUrl);

  if (!mockTarget) {
    throw new Error(
      `Browser Sandbox mode can only crawl built-in mock targets or same-origin pages. Start the local dev bridge for external URL: ${project.baseUrl}`
    );
  }

  log(`Initializing isolated sandbox for "${project.name}" (${project.baseUrl})`);
  if (parsedAuth.cookieCount > 0 || parsedAuth.localStorageKeyCount > 0) {
    log(
      `Injected Storage State: ${parsedAuth.cookieCount} cookie(s), ${parsedAuth.localStorageKeyCount} localStorage key(s)`
    );
  }

  const graph = new PageGraph({ startedAtMs });
  const steps: ActionStep[] = [];
  const candidateDefects: CandidateDefect[] = [];
  const deadEndWaitMs = options.deadEndWaitMs ?? Math.min(DEFAULT_DEAD_END_TIMEOUT_MS, 250);

  let frame: FrameHandle | null = null;
  try {
    frame = await mountIsolatedFrame(mockTarget.html, parsedAuth.storageState);
    const initialNodes = parseA11yTree(frame.doc, {
      destructiveActionsBlocked: project.destructiveActionsBlocked,
    });
    const { node: rootCrawlNode } = graph.registerState({
      url: project.baseUrl,
      title: frame.doc.title || project.name,
      depth: 0,
      a11yNodes: initialNodes,
    });
    log(
      `A11y Tree parsed: ${initialNodes.length} interactive node(s) discovered (hash=${rootCrawlNode.stateHash})`
    );

    const gotoStep: ActionStep = {
      stepIndex: 1,
      actionType: 'goto',
      targetLocator: 'page.goto',
      targetLabel: project.baseUrl,
      urlBefore: 'about:blank',
      urlAfter: project.baseUrl,
      domSummaryBefore: 'Empty context',
      domSummaryAfter: summarizeDom(frame.doc),
      snapshotBefore: undefined,
      snapshotAfter: captureSnapshot(frame, 1, project.baseUrl),
      durationMs: 35,
      timestamp: new Date().toISOString(),
    };
    steps.push(gotoStep);
    options.callbacks?.onStep?.(gotoStep);

    // Check Visual Overlaps on initial render
    const docScrollWidth = frame.doc.documentElement?.scrollWidth ?? 390;
    const visualCandidates = detectVisualOverlaps({
      nodes: initialNodes,
      pageUrl: project.baseUrl,
      viewport: { width: 390, height: 844 },
      documentScrollWidth: docScrollWidth,
      reproductionSteps: steps,
      snapshots: gotoStep.snapshotAfter ? [gotoStep.snapshotAfter] : [],
    });
    candidateDefects.push(...visualCandidates);

    // Phase 1: Fill all discovered text/select inputs with smart synthetic data
    const inputNodes = initialNodes.filter(
      (n) =>
        (n.role === 'textbox' || n.role === 'searchbox' || n.role === 'combobox') && !n.disabled
    );
    for (const inputNode of inputNodes) {
      const el = findElementForNode(frame.doc, inputNode);
      if (!el) continue;
      const syntheticVal = generateSyntheticValue(inputNode);
      const snapBefore = captureSnapshot(frame, steps.length + 1, project.baseUrl, inputNode);
      const domSummaryBefore = summarizeDom(frame.doc);
      applySyntheticInputToElement(el, syntheticVal);
      await waitMs(15);
      const snapAfter = captureSnapshot(frame, steps.length + 1, project.baseUrl, inputNode);
      const step: ActionStep = {
        stepIndex: steps.length + 1,
        actionType: inputNode.role === 'combobox' ? 'select' : 'fill',
        targetLocator: inputNode.semanticLocator,
        targetLabel: inputNode.name,
        inputValue: syntheticVal,
        urlBefore: project.baseUrl,
        urlAfter: project.baseUrl,
        domSummaryBefore,
        domSummaryAfter: summarizeDom(frame.doc),
        snapshotBefore: snapBefore,
        snapshotAfter: snapAfter,
        durationMs: 18,
        timestamp: new Date().toISOString(),
      };
      steps.push(step);
      options.callbacks?.onStep?.(step);
      log(`Filled "${inputNode.name}" -> "${syntheticVal}"`);
    }

    // Phase 2: Click safe buttons and in-bound links
    const actionNodes = initialNodes.filter(
      (n) => (n.role === 'button' || n.role === 'link' || n.role === 'tab') && !n.disabled
    );

    for (const actionNode of actionNodes) {
      if (graph.hasExceededBudget()) {
        log('Hard crawl ceiling reached; stopping exploration.');
        break;
      }

      if (actionNode.destructiveBlocked) {
        log(`Safe-Action Boundary Gate blocked destructive element: "${actionNode.name}"`);
        continue;
      }

      if (
        actionNode.href &&
        !isUrlWithinDomainBounds(actionNode.href, project.baseUrl, project.allowedDomains)
      ) {
        log(`Domain Whitelist blocked external link: ${actionNode.href}`);
        continue;
      }

      const el = findElementForNode(frame.doc, actionNode);
      if (!el) continue;

      const consoleBeforeCount = frame.telemetry.consoleEvents.length;
      const networkBeforeCount = frame.telemetry.networkEvents.length;
      const domSigBefore = hashDomText(frame.doc);
      const domSummaryBefore = summarizeDom(frame.doc);
      const urlBefore = project.baseUrl;
      const snapBefore = captureSnapshot(frame, steps.length + 1, urlBefore, actionNode);

      const clickStarted = Date.now();
      (el as HTMLElement).click();
      await waitMs(deadEndWaitMs);

      const domSigAfter = hashDomText(frame.doc);
      const urlAfter =
        frame.doc.location?.pathname && frame.doc.location.pathname !== 'srcdoc'
          ? new URL(frame.doc.location.pathname, project.baseUrl).toString()
          : project.baseUrl;
      const snapAfter = captureSnapshot(frame, steps.length + 1, urlAfter, actionNode);

      const step: ActionStep = {
        stepIndex: steps.length + 1,
        actionType: 'click',
        targetLocator: actionNode.semanticLocator,
        targetLabel: actionNode.name,
        urlBefore,
        urlAfter,
        domSummaryBefore,
        domSummaryAfter: summarizeDom(frame.doc),
        snapshotBefore: snapBefore,
        snapshotAfter: snapAfter,
        durationMs: Date.now() - clickStarted,
        timestamp: new Date().toISOString(),
      };
      steps.push(step);
      options.callbacks?.onStep?.(step);
      log(`Clicked "${actionNode.name}" (${actionNode.semanticLocator})`);

      const newConsoleEvents = frame.telemetry.consoleEvents.slice(consoleBeforeCount);
      const newNetworkEvents = frame.telemetry.networkEvents.slice(networkBeforeCount);
      const stepSnapshots = [snapBefore, snapAfter];

      // Vector 1: Console errors
      candidateDefects.push(
        ...detectConsoleDefects({
          consoleEvents: newConsoleEvents,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
          snapshots: stepSnapshots,
        })
      );

      // Vector 2: Network 500/400
      candidateDefects.push(
        ...detectNetworkDefects({
          networkEvents: newNetworkEvents,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
          snapshots: stepSnapshots,
        })
      );

      // Vector 3: Dead-End CTA
      const deadEnd = detectDeadEndDefect({
        clickedNode: actionNode,
        urlBefore,
        urlAfter,
        domSignatureBefore: domSigBefore,
        domSignatureAfter: domSigAfter,
        newConsoleErrorCount: newConsoleEvents.filter((e) => e.level === 'error').length,
        newNetworkEventCount: newNetworkEvents.length,
        pageTitleAfter: frame.doc.title || '',
        waitDurationMs: deadEndWaitMs,
        reproductionSteps: [...steps],
        snapshots: stepSnapshots,
      });
      if (deadEnd) {
        candidateDefects.push(deadEnd);
      }

      // Register resulting page state in graph
      const nextNodes = parseA11yTree(frame.doc, {
        destructiveActionsBlocked: project.destructiveActionsBlocked,
      });
      const { node: nextState } = graph.registerState({
        url: urlAfter,
        title: frame.doc.title || project.name,
        depth: 1,
        a11yNodes: nextNodes,
      });
      graph.recordTransition({
        fromHash: rootCrawlNode.stateHash,
        toHash: nextState.stateHash,
        actionLocator: actionNode.semanticLocator,
        actionLabel: actionNode.name,
      });
    }
  } finally {
    frame?.cleanup();
  }

  // Replay Verification Gate: 2 consecutive isolated replays per candidate defect
  const verifiedDefects: DetectedDefect[] = [];
  const scripts: PlaywrightScript[] = [];
  let intermittentWarningsCount = 0;

  const uniqueCandidates = Array.from(
    new Map(candidateDefects.map((c) => [c.signature, c])).values()
  );

  for (let i = 0; i < uniqueCandidates.length; i++) {
    const candidate = uniqueCandidates[i];
    log(`Replay Verification Gate: verifying candidate "${candidate.type}" (2 isolated runs)...`);

    const gateResult = await verifyDefectWithReplayGate({
      candidate,
      testRunId: runId,
      defectId: `def-${runId}-${i + 1}`,
      requiredPasses: 2,
      replayExecutor: async (reproSteps, targetCandidate) => {
        const replayFrame = await mountIsolatedFrame(mockTarget.html, parsedAuth.storageState);
        try {
          const domBefore = hashDomText(replayFrame.doc);
          for (const st of reproSteps) {
            if (st.actionType === 'goto') continue;
            const nodes = parseA11yTree(replayFrame.doc, {
              destructiveActionsBlocked: project.destructiveActionsBlocked,
            });
            const match = nodes.find((n) => n.semanticLocator === st.targetLocator);
            if (!match) continue;
            const el = findElementForNode(replayFrame.doc, match);
            if (!el) continue;

            if (st.actionType === 'fill' || st.actionType === 'select') {
              applySyntheticInputToElement(el, st.inputValue ?? '');
              await waitMs(10);
            } else if (st.actionType === 'click') {
              (el as HTMLElement).click();
              await waitMs(deadEndWaitMs);
            }
          }

          if (targetCandidate.type === 'Console') {
            return {
              reproduced: replayFrame.telemetry.consoleEvents.some((e) => e.level === 'error'),
            };
          }
          if (targetCandidate.type === 'Network500') {
            return {
              reproduced: replayFrame.telemetry.networkEvents.some((e) => e.status >= 400),
            };
          }
          if (targetCandidate.type === 'VisualOverlap') {
            const nodesAfter = parseA11yTree(replayFrame.doc);
            const visualCheck = detectVisualOverlaps({
              nodes: nodesAfter,
              pageUrl: project.baseUrl,
              viewport: { width: 390, height: 844 },
              documentScrollWidth: replayFrame.doc.documentElement?.scrollWidth ?? 390,
              reproductionSteps: reproSteps,
              snapshots: [],
            });
            return { reproduced: visualCheck.length > 0 };
          }

          // DeadEnd check
          const domAfter = hashDomText(replayFrame.doc);
          return {
            reproduced:
              domBefore === domAfter &&
              replayFrame.telemetry.consoleEvents.length === 0 &&
              replayFrame.telemetry.networkEvents.length === 0,
          };
        } finally {
          replayFrame.cleanup();
        }
      },
    });

    if (gateResult.verificationStatus === 'VERIFIED_DEFECT') {
      const script = synthesizePlaywrightScript(gateResult.defect, project);
      gateResult.defect.scriptId = script.id;
      scripts.push(script);
      verifiedDefects.push(gateResult.defect);
      log(
        `VERIFIED_DEFECT (${gateResult.reproductionCount}/2 replays): ${gateResult.defect.errorMessage}`
      );
    } else {
      intermittentWarningsCount += 1;
      verifiedDefects.push(gateResult.defect);
      log(`INTERMITTENT_WARNING blocked false alarm: ${gateResult.defect.errorMessage}`);
    }
  }

  const verifiedOnlyCount = verifiedDefects.filter(
    (d) => d.verificationStatus === 'VERIFIED_DEFECT'
  ).length;
  const durationMs = Math.max(120, Date.now() - startedAtMs);

  return {
    id: runId,
    projectId: project.id,
    projectName: project.name,
    targetUrl: project.baseUrl,
    triggerType: options.triggerType ?? 'MANUAL',
    status: verifiedOnlyCount > 0 ? 'FAILED' : 'PASSED',
    executionMode: 'browser-sandbox',
    pagesCrawledCount: graph.getVisitedCount(),
    actionsExecutedCount: steps.length,
    defectsCount: verifiedOnlyCount,
    intermittentWarningsCount,
    durationMs,
    crawlNodes: graph.getNodes(),
    steps,
    defects: verifiedDefects,
    scripts,
    logs,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}
