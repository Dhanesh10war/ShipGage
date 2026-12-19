export { runPlaywrightAudit, replaySingleDefect } from './playwrightRunner';
export { BrowserPool, sharedBrowserPool } from './browserPool';
export { CrawlSetupCache, sharedCrawlSetupCache } from './crawlCache';
export { decryptStorageStateWithEnvelope, resolveWorkerStorageState } from './authInjector';
export {
  uploadRunArtifactsToR2,
  uploadBytesToR2,
  buildR2ConfigFromEnv,
  buildR2PublicUrl,
  createR2PresignedGetUrl,
  signR2RequestHeaders,
  decodeDataUrlBytes,
} from './r2Storage';
export {
  formatSlackAlertText,
  buildSlackWebhookPayload,
  dispatchSlackAlert,
} from './slackNotifier';
export { publishGitHubIssue, isValidGitHubRepoSlug } from './githubClient';
export { createLinearIssue } from './linearClient';
export { formatRunAsJunitXml } from './junitFormatter';
export {
  validateExternalWebhookUrl,
  validateCrawlTargetUrl,
  isPrivateIpAddress,
  isPrivateOrLoopbackHostname,
  scrubSecrets,
  scrubUrlQueryParams,
  scrubStringSecrets,
} from './urlSecurity';
export { verifyPlaywrightSpecCode } from './specVerifier';
export { buildDefaultProjects } from '../data/mockTargets';
export { runStatefulFlow, replayFlowStepFromCheckpoint } from './flows/flowRunner';
export { BUILT_IN_CART_FLOW, BUILT_IN_CHECKOUT_FLOW } from './flows/flowSpec';
export { waitForFontsAndFreezeAnimations, resolveChromiumExecutable } from './telemetryCollector';
export { compareRgbaPixelBuffers } from './visualPixelDiff';
export { decodePngRgba } from './playwrightPngDiff';
export { inspectProtocolResponse } from './protocolInspector';
export {
  loadSourceMapForBundle,
  parseStackTraceFrames,
  resolveFramesWithRawMap,
  normalizeSourceMapPath,
} from './sourceMapResolver';
export { computeDefectSignature, normalizeRouteKey } from './defectSignature';
export { determineReplayPolicy, wilsonLowerBound } from './flakeMemory';
export {
  evaluateAgainstLockedBaseline,
  loadApprovedBaselinesForProjectSql,
  upsertCandidateBaselineSql,
  approveVisualBaselineAtomically,
  rejectVisualBaselineSql,
} from './baselineStore';
export {
  parseUnifiedDiff,
  validatePatchGuardrails,
  buildUnifiedDiffForLines,
  normalizePatchRepoPath,
  checkDenylistedPatchTarget,
} from './patchDiff';
export { synthesizeTemplatePatch, PATCH_TEMPLATES } from './patchTemplates';
export {
  synthesizeFixPatch,
  buildModelPatchPrompt,
  applyUnifiedDiffToSourceMap,
} from './patchSynthesizer';
export { isFeatureEnabled } from '../lib/featureFlags';
export {
  LATENCY_BUCKET_UPPER_BOUNDS_MS,
  createEmptyLatencyBuckets,
  recordLatencySample,
  mergeLatencyBuckets,
  estimateHistogramPercentile,
  normalizeEndpointTemplate,
  computeRegressionEscapeRate,
  computeMedianMttrMs,
  rankFlakiestRoutes,
  summarizeEndpointLatencies,
  buildDailySignatureTrend,
  buildQualityAnalyticsSummary,
} from './analyticsMetrics';
