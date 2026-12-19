export type DefectType =
  'Console' | 'Network500' | 'DeadEnd' | 'VisualOverlap' | 'A11yViolation' | 'ProtocolError';

export type PrdDefectType =
  | 'CONSOLE_ERROR'
  | 'NETWORK_FAILURE'
  | 'DEAD_END_CTA'
  | 'VISUAL_REGRESSION'
  | 'A11Y_VIOLATION'
  | 'PROTOCOL_ERROR';

export const DEFECT_TYPE_TO_PRD: Record<DefectType, PrdDefectType> = {
  Console: 'CONSOLE_ERROR',
  Network500: 'NETWORK_FAILURE',
  DeadEnd: 'DEAD_END_CTA',
  VisualOverlap: 'VISUAL_REGRESSION',
  A11yViolation: 'A11Y_VIOLATION',
  ProtocolError: 'PROTOCOL_ERROR',
};

export type DefectSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type DefectDisposition =
  | 'open'
  | 'confirmed_bug'
  | 'fixed_via_proposal'
  | 'false_positive'
  | 'third_party_noise'
  | 'accepted_risk';

export type VerificationStatus = 'PENDING' | 'VERIFIED_DEFECT' | 'INTERMITTENT_WARNING';

export type TriggerType = 'MANUAL' | 'SCHEDULED' | 'CI_PULL_REQUEST';

export type TestRunStatus = 'RUNNING' | 'PASSED' | 'FAILED' | 'TIMED_OUT' | 'COVERAGE_INCOMPLETE';

export type A11yRole =
  | 'button'
  | 'link'
  | 'textbox'
  | 'searchbox'
  | 'combobox'
  | 'checkbox'
  | 'radio'
  | 'tab'
  | 'menuitem';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StorageStateCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: 'Strict' | 'Lax' | 'None';
}

export interface StorageStateLocalStorageEntry {
  name: string;
  value: string;
}

export interface StorageStateOrigin {
  origin: string;
  localStorage: StorageStateLocalStorageEntry[];
}

export interface StorageState {
  cookies: StorageStateCookie[];
  origins: StorageStateOrigin[];
}

export type VaultKeyMode = 'passphrase' | 'device-vault' | 'envelope-kms';

export interface EncryptedStoragePayload {
  algorithm: 'AES-GCM';
  keyMode: VaultKeyMode;
  iv: string;
  ciphertext: string;
  salt: string;
  wrappedDek?: string;
  kekId?: string;
}

export interface AutoLoginConfig {
  loginUrl: string;
  username: string;
  password: string;
  totpSecret?: string;
}

export interface Project {
  id: string;
  name: string;
  baseUrl: string;
  allowedDomains: string[];
  destructiveActionsBlocked: boolean;
  allowTransactionalFlows?: boolean;
  releaseSha?: string;
  storageStateJson?: string;
  encryptedStorageState?: EncryptedStoragePayload;
  storageStateLocked?: boolean;
  autoLogin?: AutoLoginConfig;
  slackWebhookUrl?: string;
  githubRepo?: string;
  remoteWorkerUrl?: string;
  mockTargetId?: string;
  createdAt: string;
}

export interface CoverageGap {
  type: 'closed_shadow_root' | 'blocked_iframe' | 'ssrf_blocked_iframe' | 'protocol_body_skipped';
  frameUrl?: string;
  selector?: string;
  reason: string;
  ts: string;
}

export interface ResolvedSourceFrame {
  file: string;
  line: number;
  column: number;
  name?: string;
}

export interface ProtocolDefectDetails {
  protocol: 'graphql' | 'trpc';
  classification: 'graphql_total_failure' | 'graphql_partial_data' | 'trpc_procedure_error';
  operationName?: string;
  procedurePath?: string;
  errorCode?: string;
  paths?: Array<Array<string | number>>;
}

export interface VisualMaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface A11yNode {
  id: string;
  role: A11yRole;
  name: string;
  semanticLocator: string;
  fallbackLocators?: string[];
  tagName: string;
  inputType?: string;
  label?: string;
  placeholder?: string;
  testId?: string;
  hasAccessibleName?: boolean;
  href?: string;
  value?: string;
  options?: string[];
  disabled: boolean;
  isAlreadyActive?: boolean;
  inGlobalNav?: boolean;
  inShadowDom?: boolean;
  frameChain?: string[];
  destructiveBlocked: boolean;
  boundingBox: BoundingBox;
  isClipped?: boolean;
}

export interface CrawlNode {
  stateHash: string;
  url: string;
  pathname: string;
  title: string;
  depth: number;
  a11yNodes: A11yNode[];
  discoveredAt: string;
}

export interface ConsoleEvent {
  level: 'error' | 'warn' | 'info';
  message: string;
  stack?: string;
  source?: string;
  timestamp: string;
}

export interface NetworkEvent {
  url: string;
  method: string;
  status: number;
  requestPayload?: string;
  responseBody?: string;
  durationMs: number;
  timestamp: string;
}

export interface SnapshotFrame {
  stepIndex: number;
  title: string;
  url: string;
  viewport: { width: number; height: number };
  domSignature: string;
  domSummary: string;
  htmlPreview: string;
  screenshotDataUrl?: string;
  baselineScreenshotUrl?: string;
  heatmapDataUrl?: string;
  pixelMismatchPct?: number;
  highlightedBox?: BoundingBox;
  secondaryBox?: BoundingBox;
  consoleEvents: ConsoleEvent[];
  networkEvents: NetworkEvent[];
  capturedAt: string;
}

export interface ActionStep {
  stepIndex: number;
  actionType: 'goto' | 'fill' | 'click' | 'select' | 'wait' | 'assert';
  targetLocator: string;
  fallbackLocators?: string[];
  frameChain?: string[];
  checkpointStorageState?: StorageState;
  targetLabel: string;
  inputValue?: string;
  urlBefore: string;
  urlAfter: string;
  domSummaryBefore: string;
  domSummaryAfter: string;
  snapshotBefore?: SnapshotFrame;
  snapshotAfter?: SnapshotFrame;
  durationMs: number;
  timestamp: string;
  blockedReason?: string;
}

export interface VisualOverlapEvidence {
  reason: 'ELEMENT_OVERLAP' | 'CLIPPED_TEXT' | 'HORIZONTAL_OVERFLOW' | 'PERCEPTUAL_SHIFT';
  viewport: { width: number; height: number };
  primaryElement: string;
  secondaryElement?: string;
  primaryBox?: BoundingBox;
  secondaryBox?: BoundingBox;
  overflowPx?: number;
  perceptualDiffPct?: number;
}

export interface DetectedDefect {
  id: string;
  testRunId: string;
  type: DefectType;
  prdType: PrdDefectType;
  severity: DefectSeverity;
  verificationStatus: VerificationStatus;
  reproductionCount: number;
  reproducedSuccessfully: boolean;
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
  screenshotUrl?: string;
  baselineScreenshotUrl?: string;
  geminiVisionReport?: string;
  visualEvidence?: VisualOverlapEvidence;
  rootCause?: RootCauseInsight;
  signatureHash?: string;
  routeKey?: string;
  flakeScore?: number;
  flakeSampleSize?: number;
  protocolDetails?: ProtocolDefectDetails;
  visualBaselineStatus?: 'approved_diff' | 'baseline_pending';
  baselineMasks?: VisualMaskRect[];
  baselineR2Key?: string;
  baselineSha256?: string;
  suppressedByPolicy?: boolean;
  disposition?: DefectDisposition;
  fixProposal?: FixProposal;
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
  createdAt: string;
  scriptId?: string;
}

export type FixPatchStrategy = 'template' | 'model';
export type FixPatchReverifyStatus = 'pending' | 'passed' | 'failed' | 'skipped';
export type FixPatchTemplateId =
  | 'missingAccessibleName'
  | 'missingAltText'
  | 'buttonDefaultSubmit'
  | 'undefinedPropertyAccess'
  | 'unhandledRejection'
  | 'flexOverflow';

export interface FixProposal {
  id: string;
  defectId: string;
  projectId?: string;
  targetSha?: string;
  branchName?: string;
  baseBranch?: string;
  strategy: FixPatchStrategy;
  templateId?: FixPatchTemplateId | string;
  diff: string;
  files: string[];
  linesChanged: number;
  applyCheck: 'passed' | 'failed' | 'pending' | string;
  reverifyStatus: FixPatchReverifyStatus;
  verifiedFix?: boolean;
  prUrl?: string;
  prCommentId?: number;
  suggestionCommentsPosted?: number;
  missingPermissionsReason?: string;
  staleSha?: boolean;
  errorReason?: string;
  createdAt: string;
}

export interface RootCauseInsight {
  category: string;
  suspectedCause: string;
  suggestedFix: string;
  confidenceScore: number;
  resolvedFrames?: ResolvedSourceFrame[];
  fixHints?: string[];
}

export interface PlaywrightScript {
  id: string;
  defectId: string;
  scriptTitle: string;
  fileName: string;
  codeContent: string;
  healedFromLocator?: string;
  healedToLocator?: string;
  createdAt: string;
}

export interface TestRun {
  id: string;
  projectId: string;
  projectName: string;
  targetUrl: string;
  environment?: 'pr' | 'preview' | 'production';
  triggerType: TriggerType;
  status: TestRunStatus;
  executionMode: 'browser-sandbox' | 'playwright-chromium';
  pagesCrawledCount: number;
  actionsExecutedCount: number;
  defectsCount: number;
  intermittentWarningsCount: number;
  durationMs: number;
  crawlNodes: CrawlNode[];
  steps: ActionStep[];
  defects: DetectedDefect[];
  scripts: PlaywrightScript[];
  replayVideoUrl?: string;
  traceUrl?: string;
  artifactUrls?: string[];
  artifactFiles?: {
    replayVideoPath?: string;
    traceZipPath?: string;
  };
  startupMetrics?: {
    warmReused: boolean;
    acquireMs: number;
    setupCacheHit: boolean;
  };
  coverageGaps?: CoverageGap[];
  protocolSkippedCount?: number;
  candidateBaselines?: Array<{
    projectId: string;
    routeKey: string;
    viewport: string;
    browser: string;
    r2Key: string;
    sha256: string;
    masks: VisualMaskRect[];
    sourceJobId?: string | null;
    screenshotDataUrl?: string;
  }>;
  logs: string[];
  startedAt: string;
  completedAt?: string;
}

export type AnalyticsWindowDays = 7 | 30 | 90;

export interface EndpointLatencyPercentiles {
  method: string;
  endpointTemplate: string;
  sampleCount: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  approximate: true;
  bucketNote: string;
}

export interface FlakiestRouteEntry {
  routeKey: string;
  runs: number;
  failures: number;
  replayFlips: number;
  wilsonLowerBound: number;
}

export interface QualityAnalyticsSummary {
  windowDays: AnalyticsWindowDays;
  escapeRate: {
    sufficient: boolean;
    sampleSize: number;
    minRequired: number;
    escapedCount: number;
    valuePct: number | null;
    message?: string;
  };
  mttr: {
    sufficient: boolean;
    sampleSize: number;
    minRequired: number;
    medianMs: number | null;
    message?: string;
  };
  flakiestRoutes: FlakiestRouteEntry[];
  endpointLatencies: EndpointLatencyPercentiles[];
  dailySignatureCounts: Array<{ day: string; count: number }>;
}

export type ShareExpiryPreset = '24h' | '7d' | '30d';

export interface ShareSnapshotPayload {
  defectId: string;
  defectIdHash: string;
  routeKey: string;
  type: DefectType;
  severity: DefectSeverity;
  errorMessage: string;
  pageUrl: string;
  failingLocator: string;
  rootCause?: RootCauseInsight;
  steps: ActionStep[];
  script?: Pick<PlaywrightScript, 'fileName' | 'codeContent' | 'scriptTitle'>;
  videoUrl?: string;
  heatmapUrl?: string;
  screenshotUrls?: string[];
  expiresAt: string;
  createdAt: string;
  viewCount: number;
}
