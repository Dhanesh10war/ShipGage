import type {
  ActionStep,
  DetectedDefect,
  PlaywrightScript,
  Project,
  StorageState,
  TestRun,
  TriggerType,
} from '../types';
import { BRAND } from '../config/brand';
import { getMockTargetById, getMockTargetByUrl } from '../data/mockTargets';
import { detectActiveSpinnerInDocument, parseA11yTree } from './a11yParser';
import { parseStorageState } from './authInjector';
import {
  evaluateClickableActionCandidate,
  selectClickableNodesForPage,
  selectInputNodesForPage,
} from './crawlPolicy';
import {
  DEFAULT_DEAD_END_TIMEOUT_MS,
  detectA11yViolations,
  detectConsoleDefects,
  detectDeadEndDefect,
  detectNetworkDefects,
  detectVisualOverlaps,
  type CandidateDefect,
} from './defectDetector';
import { applySyntheticInputToElement, generateSyntheticValue } from './formFiller';
import { PageGraph } from './pageGraph';
import { verifyDefectWithReplayGate } from './replayGate';
import {
  captureSandboxSnapshot,
  findElementForNode,
  hashDomText,
  mountIsolatedFrame,
  summarizeDom,
  waitMs,
  type FrameHandle,
} from './sandboxFrame';
import { synthesizePlaywrightScript } from './scriptSynthesizer';

export interface BrowserAuditCallbacks {
  onLog?: (line: string) => void;
  onStep?: (step: ActionStep) => void;
}

async function runSandboxReplayGate(params: {
  candidateDefects: CandidateDefect[];
  mockHtml: string;
  storageState: StorageState;
  project: Project;
  runId: string;
  deadEndWaitMs: number;
  log: (msg: string) => void;
}): Promise<{
  verifiedDefects: DetectedDefect[];
  scripts: PlaywrightScript[];
  intermittentWarningsCount: number;
}> {
  const verifiedDefects: DetectedDefect[] = [];
  const scripts: PlaywrightScript[] = [];
  let intermittentWarningsCount = 0;

  const uniqueCandidates = Array.from(
    new Map(params.candidateDefects.map((c) => [c.signature, c])).values()
  );

  for (let i = 0; i < uniqueCandidates.length; i++) {
    const candidate = uniqueCandidates[i];
    params.log(
      `Replay Verification Gate: verifying candidate "${candidate.type}" (2 isolated runs)...`
    );

    const gateResult = await verifyDefectWithReplayGate({
      candidate,
      testRunId: params.runId,
      defectId: `def-${params.runId}-${i + 1}`,
      requiredPasses: 2,
      replayExecutor: async (reproSteps, targetCandidate) => {
        const replayFrame = await mountIsolatedFrame(params.mockHtml, params.storageState);
        try {
          const domBefore = hashDomText(replayFrame.doc);
          for (const st of reproSteps) {
            if (st.actionType === 'goto') continue;
            const nodes = parseA11yTree(replayFrame.doc, {
              destructiveActionsBlocked: params.project.destructiveActionsBlocked,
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
              await waitMs(params.deadEndWaitMs);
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
              pageUrl: params.project.baseUrl,
              viewport: { width: 390, height: 844 },
              documentScrollWidth: replayFrame.doc.documentElement?.scrollWidth ?? 390,
              reproductionSteps: reproSteps,
              snapshots: [],
            });
            return { reproduced: visualCheck.length > 0 };
          }
          if (targetCandidate.type === 'A11yViolation') {
            const nodesAfter = parseA11yTree(replayFrame.doc);
            return {
              reproduced:
                detectA11yViolations({
                  nodes: nodesAfter,
                  pageUrl: params.project.baseUrl,
                  reproductionSteps: reproSteps,
                  snapshots: [],
                }).length > 0,
            };
          }

          if (targetCandidate.signature.startsWith('DeadEnd:Spinner:')) {
            return { reproduced: detectActiveSpinnerInDocument(replayFrame.doc) };
          }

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
      const script = synthesizePlaywrightScript(gateResult.defect, params.project);
      gateResult.defect.scriptId = script.id;
      scripts.push(script);
      verifiedDefects.push(gateResult.defect);
      params.log(
        `VERIFIED_DEFECT (${gateResult.reproductionCount}/2 replays): ${gateResult.defect.errorMessage}`
      );
    } else {
      intermittentWarningsCount += 1;
      verifiedDefects.push(gateResult.defect);
      params.log(`INTERMITTENT_WARNING blocked false alarm: ${gateResult.defect.errorMessage}`);
    }
  }

  return { verifiedDefects, scripts, intermittentWarningsCount };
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
      `Browser Sandbox mode only crawls built-in mock targets. Run "npx ${BRAND.cliBin} --url ${project.baseUrl} --verbose" in your terminal, or configure a Remote Playwright Worker URL in Project Settings.`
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
      snapshotAfter: captureSandboxSnapshot(frame, 1, project.baseUrl),
      durationMs: 35,
      timestamp: new Date().toISOString(),
    };
    steps.push(gotoStep);
    options.callbacks?.onStep?.(gotoStep);

    const docScrollWidth = frame.doc.documentElement?.scrollWidth ?? 390;
    candidateDefects.push(
      ...detectVisualOverlaps({
        nodes: initialNodes,
        pageUrl: project.baseUrl,
        viewport: { width: 390, height: 844 },
        documentScrollWidth: docScrollWidth,
        reproductionSteps: steps,
        snapshots: gotoStep.snapshotAfter ? [gotoStep.snapshotAfter] : [],
      }),
      ...detectA11yViolations({
        nodes: initialNodes,
        pageUrl: project.baseUrl,
        reproductionSteps: steps,
        snapshots: gotoStep.snapshotAfter ? [gotoStep.snapshotAfter] : [],
      })
    );

    const inputNodes = selectInputNodesForPage(initialNodes, 6);
    for (const inputNode of inputNodes) {
      const el = findElementForNode(frame.doc, inputNode);
      if (!el) continue;
      const syntheticVal = generateSyntheticValue(inputNode);
      const snapBefore = captureSandboxSnapshot(
        frame,
        steps.length + 1,
        project.baseUrl,
        inputNode
      );
      const domSummaryBefore = summarizeDom(frame.doc);
      applySyntheticInputToElement(el, syntheticVal);
      await waitMs(15);
      const snapAfter = captureSandboxSnapshot(frame, steps.length + 1, project.baseUrl, inputNode);
      const step: ActionStep = {
        stepIndex: steps.length + 1,
        actionType: inputNode.role === 'combobox' ? 'select' : 'fill',
        targetLocator: inputNode.semanticLocator,
        fallbackLocators: inputNode.fallbackLocators,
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

    const actionNodes = selectClickableNodesForPage(initialNodes, 12);

    for (const actionNode of actionNodes) {
      if (graph.hasExceededBudget()) {
        log('Hard crawl ceiling reached; stopping exploration.');
        break;
      }
      const gate = evaluateClickableActionCandidate({
        node: actionNode,
        baseUrl: project.baseUrl,
        allowedDomains: project.allowedDomains,
      });
      if (!gate.execute) {
        if (gate.logMessage) log(gate.logMessage);
        continue;
      }

      const el = findElementForNode(frame.doc, actionNode);
      if (!el) continue;

      const consoleBeforeCount = frame.telemetry.consoleEvents.length;
      const networkBeforeCount = frame.telemetry.networkEvents.length;
      const domSigBefore = hashDomText(frame.doc);
      const domSummaryBefore = summarizeDom(frame.doc);
      const urlBefore = project.baseUrl;
      const snapBefore = captureSandboxSnapshot(frame, steps.length + 1, urlBefore, actionNode);

      const clickStarted = Date.now();
      (el as HTMLElement).click();
      await waitMs(deadEndWaitMs);

      const domSigAfter = hashDomText(frame.doc);
      const urlAfter =
        frame.doc.location?.pathname && frame.doc.location.pathname !== 'srcdoc'
          ? new URL(frame.doc.location.pathname, project.baseUrl).toString()
          : project.baseUrl;
      const snapAfter = captureSandboxSnapshot(frame, steps.length + 1, urlAfter, actionNode);

      const step: ActionStep = {
        stepIndex: steps.length + 1,
        actionType: 'click',
        targetLocator: actionNode.semanticLocator,
        fallbackLocators: actionNode.fallbackLocators,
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

      candidateDefects.push(
        ...detectConsoleDefects({
          consoleEvents: newConsoleEvents,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
          snapshots: stepSnapshots,
        }),
        ...detectNetworkDefects({
          networkEvents: newNetworkEvents,
          pageUrl: urlAfter,
          failingLocator: actionNode.semanticLocator,
          reproductionSteps: [...steps],
          snapshots: stepSnapshots,
        })
      );

      const deadEnd = detectDeadEndDefect({
        clickedNode: actionNode,
        urlBefore,
        urlAfter,
        domSignatureBefore: domSigBefore,
        domSignatureAfter: domSigAfter,
        newConsoleErrorCount: newConsoleEvents.filter((e) => e.level === 'error').length,
        newNetworkEventCount: newNetworkEvents.length,
        pageTitleAfter: frame.doc.title || '',
        hasInfiniteSpinner: detectActiveSpinnerInDocument(frame.doc),
        waitDurationMs: deadEndWaitMs,
        reproductionSteps: [...steps],
        snapshots: stepSnapshots,
      });
      if (deadEnd) candidateDefects.push(deadEnd);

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

  const { verifiedDefects, scripts, intermittentWarningsCount } = await runSandboxReplayGate({
    candidateDefects,
    mockHtml: mockTarget.html,
    storageState: parsedAuth.storageState,
    project,
    runId,
    deadEndWaitMs,
    log,
  });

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

/**
 * Re-verifies a single defect inside the browser sandbox (<1s) on built-in mock targets.
 */
export async function replaySingleDefectInSandbox(
  project: Project,
  defect: DetectedDefect
): Promise<{ reproduced: boolean; durationMs: number; message: string }> {
  const startedAt = Date.now();
  const mockTarget = getMockTargetById(project.mockTargetId) || getMockTargetByUrl(project.baseUrl);
  if (!mockTarget) {
    throw new Error('Single-defect sandbox replay requires a mock target or live worker.');
  }
  const parsedAuth = parseStorageState(project.storageStateJson || '', project.baseUrl);
  const frame = await mountIsolatedFrame(mockTarget.html, parsedAuth.storageState);
  try {
    const domBefore = hashDomText(frame.doc);
    for (const st of defect.reproductionSteps) {
      if (st.actionType === 'goto') continue;
      const nodes = parseA11yTree(frame.doc, {
        destructiveActionsBlocked: project.destructiveActionsBlocked,
      });
      const match = nodes.find((n) => n.semanticLocator === st.targetLocator);
      if (!match) continue;
      const el = findElementForNode(frame.doc, match);
      if (!el) continue;
      if (st.actionType === 'fill' || st.actionType === 'select') {
        applySyntheticInputToElement(el, st.inputValue ?? '');
        await waitMs(10);
      } else if (st.actionType === 'click') {
        (el as HTMLElement).click();
        await waitMs(250);
      }
    }

    let reproduced = false;
    if (defect.type === 'Console') {
      reproduced = frame.telemetry.consoleEvents.some((e) => e.level === 'error');
    } else if (defect.type === 'Network500') {
      reproduced = frame.telemetry.networkEvents.some((e) => e.status >= 400);
    } else if (defect.type === 'VisualOverlap') {
      reproduced =
        detectVisualOverlaps({
          nodes: parseA11yTree(frame.doc),
          pageUrl: project.baseUrl,
          viewport: { width: 390, height: 844 },
          documentScrollWidth: frame.doc.documentElement?.scrollWidth ?? 390,
          reproductionSteps: defect.reproductionSteps,
          snapshots: [],
        }).length > 0;
    } else if (defect.type === 'A11yViolation') {
      reproduced =
        detectA11yViolations({
          nodes: parseA11yTree(frame.doc),
          pageUrl: project.baseUrl,
          reproductionSteps: defect.reproductionSteps,
          snapshots: [],
        }).length > 0;
    } else {
      const domAfter = hashDomText(frame.doc);
      reproduced =
        detectActiveSpinnerInDocument(frame.doc) ||
        (domBefore === domAfter &&
          frame.telemetry.consoleEvents.length === 0 &&
          frame.telemetry.networkEvents.length === 0);
    }

    return {
      reproduced,
      durationMs: Math.max(10, Date.now() - startedAt),
      message: reproduced
        ? `Defect still reproduces (${defect.type}) on isolated sandbox replay.`
        : 'Resolved! Defect did not reproduce on isolated sandbox replay.',
    };
  } finally {
    frame.cleanup();
  }
}
