export type DefectType = 'Console' | 'Network500' | 'DeadEnd' | 'VisualOverlap' | 'A11yViolation';

export type PrdDefectType =
  'CONSOLE_ERROR' | 'NETWORK_FAILURE' | 'DEAD_END_CTA' | 'VISUAL_REGRESSION' | 'A11Y_VIOLATION';

export const DEFECT_TYPE_TO_PRD: Record<DefectType, PrdDefectType> = {
  Console: 'CONSOLE_ERROR',
  Network500: 'NETWORK_FAILURE',
  DeadEnd: 'DEAD_END_CTA',
  VisualOverlap: 'VISUAL_REGRESSION',
  A11yViolation: 'A11Y_VIOLATION',
};

export type DefectSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type VerificationStatus = 'PENDING' | 'VERIFIED_DEFECT' | 'INTERMITTENT_WARNING';

export type TriggerType = 'MANUAL' | 'SCHEDULED' | 'CI_PULL_REQUEST';

export type TestRunStatus = 'RUNNING' | 'PASSED' | 'FAILED' | 'TIMED_OUT';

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
  reproductionSteps: ActionStep[];
  snapshots: SnapshotFrame[];
  createdAt: string;
  scriptId?: string;
}

export interface RootCauseInsight {
  category: string;
  suspectedCause: string;
  suggestedFix: string;
  confidenceScore: number;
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
  logs: string[];
  startedAt: string;
  completedAt?: string;
}
