import crypto from 'node:crypto';
import os from 'node:os';
import {
  fetchRouteStatsForProject,
  fetchSuppressedSignaturesForProject,
  recordRunToAnalyticsTables,
} from '../analyticsRollup.mjs';
import { isTransientPgError } from '../broker/postgresBroker.mjs';
import { runAutoFixSynthesisForRun } from '../github/autoFixSynthesis.mjs';
import {
  formatPullRequestCommentMarkdown,
  postPullRequestVerdictComment,
  publishGitHubCheckRun,
} from '../githubWebhook.mjs';
import {
  calculateActualComputeUnits,
  releaseOrgComputeUnits,
  settleOrgComputeUnits,
} from '../metering.mjs';
import {
  R2_MULTIPART_PART_SIZE_BYTES,
  streamScratchFileToR2Multipart,
} from '../storage/r2Multipart.mjs';
import { createJobScratch } from './scratch.mjs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Sleeps for `ms` unless aborted via `signal`.
 *
 * @param {number} ms
 * @param {AbortSignal} [signal]
 */
function sleepWithAbort(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(undefined);
    }, ms);
    t.unref?.();
    const onAbort = () => {
      clearTimeout(t);
      resolve(undefined);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Resolves a content-addressed artifact or streams scratch bytes to R2 via multipart upload.
 * Skips redundant R2 uploads whenever an identical `(projectId, sha256)` object already exists.
 *
 * @param {{
 *   run: any;
 *   projectId: string;
 *   r2Config: any;
 *   engine: any;
 *   broker: import('../broker/index.mjs').Broker;
 *   scratch: ReturnType<typeof createJobScratch>;
 *   telemetry?: any;
 *   signal?: AbortSignal;
 *   partSizeBytes?: number;
 *   fetchFn?: typeof fetch;
 * }} params
 */
async function uploadRunArtifactsViaScratchMultipart({
  run,
  projectId,
  r2Config,
  engine,
  broker,
  scratch,
  telemetry,
  signal,
  partSizeBytes = R2_MULTIPART_PART_SIZE_BYTES,
  fetchFn,
}) {
  if (!r2Config) {
    return { run, artifacts: [] };
  }

  /** @type {Array<{ kind: string; r2Key: string; sha256: string; bytes: number; contentType: string }>} */
  const artifactRows = [];
  const artifactUrls = [...(run.artifactUrls || [])];
  let replayVideoUrl = run.replayVideoUrl;
  let traceUrl = run.traceUrl;

  /**
   * Resolves a deduplicated artifact hit and appends metadata + presigned URL without touching R2.
   *
   * @param {{ r2Key: string; bytes: number; contentType: string }} existing
   * @param {string} kind
   * @param {string} sha256
   * @param {number} fallbackBytes
   * @param {string} fallbackContentType
   */
  const resolveDeduplicatedArtifact = async (
    existing,
    kind,
    sha256,
    fallbackBytes,
    fallbackContentType
  ) => {
    telemetry?.increment('artifactDedupHitsTotal');
    telemetry?.increment('artifactDedupBytesSavedTotal', fallbackBytes);
    const url =
      typeof engine.createR2PresignedGetUrl === 'function'
        ? await engine.createR2PresignedGetUrl({
            config: r2Config,
            objectKey: existing.r2Key,
            expiresInSec: 3600,
          })
        : existing.r2Key;
    artifactRows.push({
      kind,
      r2Key: existing.r2Key,
      sha256,
      bytes: existing.bytes || fallbackBytes,
      contentType: existing.contentType || fallbackContentType,
    });
    artifactUrls.push(url);
    return url;
  };

  /**
   * Deduplicates against existing project artifacts by SHA-256 before performing multipart upload.
   *
   * @param {string} localPath
   * @param {string} objectKey
   * @param {string} kind
   * @param {string} contentType
   * @param {{ sha256: string; bytes: number }} digest
   */
  const uploadOrDedupLocalFile = async (localPath, objectKey, kind, contentType, digest) => {
    const existing = await broker
      .findArtifactBySha256?.(projectId, digest.sha256)
      .catch(() => null);
    if (existing && existing.r2Key) {
      await scratch.removeFile(localPath).catch(() => {});
      return resolveDeduplicatedArtifact(existing, kind, digest.sha256, digest.bytes, contentType);
    }

    const result = await streamScratchFileToR2Multipart({
      config: r2Config,
      filePath: localPath,
      objectKey,
      contentType,
      signRequest: engine.signR2RequestHeaders,
      createPresignedGetUrl: engine.createR2PresignedGetUrl,
      partSizeBytes,
      deleteAfterUpload: true,
      fetchFn,
      signal,
    });
    const row = {
      kind,
      r2Key: result.objectKey,
      sha256: result.sha256,
      bytes: result.bytes,
      contentType: result.contentType,
    };
    artifactRows.push(row);
    artifactUrls.push(result.url);
    return result.url;
  };

  /**
   * @param {string} dataUrl
   * @param {string} scratchFilename
   * @param {string} objectKey
   * @param {string} kind
   * @param {string} fallbackContentType
   */
  const uploadDataUrl = async (dataUrl, scratchFilename, objectKey, kind, fallbackContentType) => {
    if (typeof engine.decodeDataUrlBytes !== 'function') return dataUrl;
    const decoded = engine.decodeDataUrlBytes(dataUrl);
    if (!decoded) return dataUrl;
    const sha256 = crypto.createHash('sha256').update(decoded.bytes).digest('hex');
    const existing = await broker.findArtifactBySha256?.(projectId, sha256).catch(() => null);
    if (existing && existing.r2Key) {
      return resolveDeduplicatedArtifact(
        existing,
        kind,
        sha256,
        decoded.bytes.byteLength,
        decoded.contentType || fallbackContentType
      );
    }
    const localPath = await scratch.writeFile(scratchFilename, decoded.bytes);
    return uploadOrDedupLocalFile(
      localPath,
      objectKey,
      kind,
      decoded.contentType || fallbackContentType,
      { sha256, bytes: decoded.bytes.byteLength }
    );
  };

  /** @type {Array<() => Promise<void>>} */
  const uploadTasks = [];

  if (run.artifactFiles?.replayVideoPath) {
    const vp = run.artifactFiles.replayVideoPath;
    uploadTasks.push(async () => {
      const digest = await scratch.sha256(vp);
      replayVideoUrl = await uploadOrDedupLocalFile(
        vp,
        `runs/${run.id}/replay.webm`,
        'video',
        'video/webm',
        digest
      );
    });
  } else if (replayVideoUrl?.startsWith('data:video/')) {
    const raw = replayVideoUrl;
    uploadTasks.push(async () => {
      replayVideoUrl = await uploadDataUrl(
        raw,
        'replay.webm',
        `runs/${run.id}/replay.webm`,
        'video',
        'video/webm'
      );
    });
  }

  if (run.artifactFiles?.traceZipPath) {
    const tp = run.artifactFiles.traceZipPath;
    uploadTasks.push(async () => {
      const digest = await scratch.sha256(tp);
      traceUrl = await uploadOrDedupLocalFile(
        tp,
        `runs/${run.id}/trace.zip`,
        'trace',
        'application/zip',
        digest
      );
    });
  } else if (traceUrl?.startsWith('data:application/zip')) {
    const raw = traceUrl;
    uploadTasks.push(async () => {
      traceUrl = await uploadDataUrl(
        raw,
        'trace.zip',
        `runs/${run.id}/trace.zip`,
        'trace',
        'application/zip'
      );
    });
  }

  const nextDefects = [...(run.defects || [])];
  for (let idx = 0; idx < nextDefects.length; idx += 1) {
    const defect = nextDefects[idx];
    if (defect.screenshotUrl?.startsWith('data:image/')) {
      const rawShot = defect.screenshotUrl;
      uploadTasks.push(async () => {
        const nextUrl = await uploadDataUrl(
          rawShot,
          `defect-${defect.id}.png`,
          `runs/${run.id}/defects/${defect.id}.png`,
          'screenshot',
          'image/png'
        );
        nextDefects[idx] = { ...defect, screenshotUrl: nextUrl };
      });
    }
  }

  // Bounded parallel upload concurrency (4 concurrent streams per job)
  let nextIdx = 0;
  const workerCount = Math.min(4, uploadTasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < uploadTasks.length) {
        const i = nextIdx;
        nextIdx += 1;
        await uploadTasks[i]();
      }
    })
  );

  const { artifactFiles: _omitFiles, ...restRun } = run;
  return {
    run: {
      ...restRun,
      replayVideoUrl,
      traceUrl,
      defects: nextDefects,
      artifactUrls,
    },
    artifacts: artifactRows,
  };
}

/**
 * Starts a stateless worker executor loop:
 * - Claims jobs from `broker` using `FOR UPDATE SKIP LOCKED` leases (30s default)
 * - Emits heartbeats every 5s using DB `NOW()` clocks
 * - Aborts immediately via `AbortController` when cancelled or when lease ownership is lost
 * - Streams artifacts from isolated scratch tmpfs to Cloudflare R2 via 8 MiB multipart uploads
 * - On `SIGTERM`, stops claiming new jobs and either finishes cleanly or releases the lease back
 *   to `queued` WITHOUT incrementing `attempt` before Kubernetes kills the pod
 *
 * @param {{
 *   broker: import('../broker/index.mjs').Broker;
 *   engine: any;
 *   env?: Record<string, string | undefined>;
 *   workerId?: string;
 *   leaseMs?: number;
 *   heartbeatIntervalMs?: number;
 *   idleWaitMs?: number;
 *   terminationGraceMs?: number;
 *   scratchRoot?: string;
 *   r2PartSizeBytes?: number;
 *   reuseBrowserPool?: boolean;
 *   telemetry?: any;
 *   fetchFn?: typeof fetch;
 *   onJobCompleted?: (jobId: string, status: string) => void;
 * }} options
 */
export function startExecutor(options) {
  const env = options.env || process.env;
  const telemetry = options.telemetry || null;
  const reuseBrowserPool = options.reuseBrowserPool ?? true;
  const workerId = options.workerId || env.QAFORGE_INSTANCE_ID || `${os.hostname()}-${process.pid}`;
  const leaseMs = Math.max(2_000, options.leaseMs ?? Number(env.QAFORGE_LEASE_MS || 30_000));
  const heartbeatIntervalMs = Math.max(
    250,
    options.heartbeatIntervalMs ?? Number(env.QAFORGE_HEARTBEAT_INTERVAL_MS || 5_000)
  );
  const idleWaitMs = Math.max(100, options.idleWaitMs ?? 1_000);
  const terminationGracePeriodSec = Number(env.QAFORGE_TERMINATION_GRACE_SEC || 60);
  const drainTimeoutMs =
    options.terminationGraceMs ?? Math.max(5_000, (terminationGracePeriodSec - 10) * 1_000);
  const allowPrivateTargets =
    env.NODE_ENV !== 'production' || env.QAFORGE_ALLOW_PRIVATE_TARGETS === 'true';

  const shutdownController = new AbortController();
  let stopping = false;
  let activeJobState =
    /** @type {{ jobId: string; leaseVersion: number; controller: AbortController; markShutdownRelease: () => void } | null} */ (
      null
    );
  let consecutiveErrors = 0;

  /**
   * @param {import('../broker/index.mjs').ClaimedJob} claimed
   */
  async function executeClaimedJob(claimed) {
    const jobController = new AbortController();
    let abortReason = /** @type {'none' | 'cancelled' | 'lease_lost' | 'shutdown_release'} */ (
      'none'
    );
    activeJobState = {
      jobId: claimed.jobId,
      leaseVersion: claimed.leaseVersion,
      controller: jobController,
      markShutdownRelease: () => {
        abortReason = 'shutdown_release';
      },
    };

    const scratch = createJobScratch(claimed.jobId, { rootDir: options.scratchRoot });

    const hbTimer = setInterval(async () => {
      if (jobController.signal.aborted) return;
      try {
        const hb = await options.broker.heartbeat(claimed.jobId, claimed.leaseVersion, leaseMs);
        if (!hb.ok) {
          abortReason = 'lease_lost';
          jobController.abort(new Error('Worker lost job lease'));
          return;
        }
        if (hb.cancelRequested) {
          abortReason = 'cancelled';
          jobController.abort(new Error('Job cancellation requested'));
        }
      } catch {
        // Keep trying until lease expires or succeeds cleanly
      }
    }, heartbeatIntervalMs);
    hbTimer.unref?.();

    const safeAppend = async (/** @type {import('../broker/index.mjs').JobEvent} */ evt) => {
      if (jobController.signal.aborted || abortReason === 'lease_lost') return;
      await options.broker.appendEvent(claimed.jobId, evt, claimed.leaseVersion).catch(() => {});
    };

    try {
      await safeAppend({
        level: 'info',
        type: 'log',
        data: {
          line: `[Executor ${workerId}] Claimed job ${claimed.jobId} (attempt ${claimed.attempt + 1}/${claimed.maxAttempts}).`,
        },
      });

      const r2Config =
        typeof engineResolveR2(options.engine, env) === 'object'
          ? engineResolveR2(options.engine, env)
          : null;
      const pgPool = /** @type {any} */ (options.broker)?.pool ?? null;
      const hasUuidProject = UUID_REGEX.test(String(claimed.projectId || ''));
      const engineV2Active =
        Boolean(claimed.options?.enableEngineV2) ||
        Boolean(options.engine?.isFeatureEnabled?.('FF_ENGINE_V2', env));

      // Moat Loop Activation: pre-load historical route flake stats, approved visual baselines,
      // and human-triaged policy suppressions concurrently before running the Playwright audit.
      /** @type {Record<string, any> | undefined} */
      let preloadedRouteStats = claimed.options?.routeStatsByRoute;
      /** @type {string[] | undefined} */
      let preloadedSuppressed = claimed.options?.suppressedSignatures;
      /** @type {Record<string, any> | undefined} */
      let approvedBaselinesByKey = claimed.options?.approvedBaselinesByKey;

      if (pgPool && hasUuidProject) {
        const shouldLoadBaselines =
          engineV2Active &&
          !approvedBaselinesByKey &&
          typeof options.engine?.loadApprovedBaselinesForProjectSql === 'function';

        const [fetchedStats, fetchedSuppressed, approvedRows] = await Promise.all([
          !preloadedRouteStats
            ? fetchRouteStatsForProject(pgPool, claimed.projectId).catch(() => undefined)
            : Promise.resolve(preloadedRouteStats),
          !preloadedSuppressed
            ? fetchSuppressedSignaturesForProject(pgPool, claimed.projectId).catch(() => undefined)
            : Promise.resolve(preloadedSuppressed),
          shouldLoadBaselines
            ? options.engine
                .loadApprovedBaselinesForProjectSql(pgPool, claimed.projectId, 'chromium')
                .catch(() => [])
            : Promise.resolve(null),
        ]);
        preloadedRouteStats = fetchedStats;
        preloadedSuppressed = fetchedSuppressed;

        if (Array.isArray(approvedRows)) {
          /** @type {Record<string, any>} */
          const baselineMap = {};
          const fetchImpl = options.fetchFn ?? globalThis.fetch;
          let rowIdx = 0;
          const hydrateConcurrency = Math.min(4, Math.max(1, approvedRows.length));
          await Promise.all(
            Array.from({ length: hydrateConcurrency }, async () => {
              while (rowIdx < approvedRows.length) {
                const row = approvedRows[rowIdx];
                rowIdx += 1;
                let dataUrl = row.screenshotDataUrl;
                if (
                  !dataUrl &&
                  r2Config &&
                  typeof options.engine?.createR2PresignedGetUrl === 'function'
                ) {
                  try {
                    const signedUrl = await options.engine.createR2PresignedGetUrl({
                      config: r2Config,
                      objectKey: row.r2Key,
                      expiresInSec: 120,
                    });
                    const imgRes = await fetchImpl(signedUrl, {
                      signal: AbortSignal.timeout(4_000),
                    });
                    if (imgRes.ok) {
                      const arrBuf = await imgRes.arrayBuffer();
                      dataUrl = `data:image/png;base64,${Buffer.from(arrBuf).toString('base64')}`;
                    }
                  } catch {
                    // Skip hydrating inaccessible baseline image rather than failing the audit
                  }
                }
                baselineMap[`${row.routeKey}::${row.viewport}::${row.browser}`] = {
                  ...row,
                  ...(dataUrl ? { screenshotDataUrl: dataUrl } : {}),
                };
              }
            })
          );
          approvedBaselinesByKey = baselineMap;
        }
      }

      const workerSecret =
        claimed.options?.workerSecret || env.QAFORGE_VAULT_SECRET || env.QAFORGE_WORKER_SECRET;
      const execStartMs = performance.now();
      let run = await options.engine.runPlaywrightAudit(claimed.project, {
        ...(claimed.options || {}),
        jobId: claimed.jobId,
        triggerType: claimed.triggerType || claimed.options?.triggerType || 'MANUAL',
        workerSecret,
        allowPrivateTargets,
        geminiApiKey: env.GEMINI_API_KEY,
        scratchDir: scratch.dir,
        skipInlineMediaBase64: true,
        reuseBrowserPool,
        ...(preloadedRouteStats ? { routeStatsByRoute: preloadedRouteStats } : {}),
        ...(preloadedSuppressed ? { suppressedSignatures: preloadedSuppressed } : {}),
        ...(approvedBaselinesByKey ? { approvedBaselinesByKey } : {}),
        evaluateBaselines: Boolean(engineV2Active && hasUuidProject),
        signal: jobController.signal,
        onLog: (/** @type {string} */ line) => {
          void safeAppend({ level: 'info', type: 'log', data: { line } });
        },
      });
      const executionMs = performance.now() - execStartMs;
      telemetry?.observeDuration('executionMs', executionMs);
      if (run.startupMetrics) {
        telemetry?.observeDuration('startupMs', run.startupMetrics.acquireMs);
        telemetry?.increment(run.startupMetrics.warmReused ? 'warmReusesTotal' : 'coldStartsTotal');
        telemetry?.increment(
          run.startupMetrics.setupCacheHit ? 'setupCacheHitsTotal' : 'setupCacheMissesTotal'
        );
      }

      if (jobController.signal.aborted) {
        throw new Error('Job aborted after audit pass');
      }

      /** @type {Array<{ kind: string; r2Key: string; sha256: string; bytes: number; contentType: string }>} */
      let artifacts = [];
      if (r2Config) {
        const uploadStartMs = performance.now();
        const uploaded = await uploadRunArtifactsViaScratchMultipart({
          run,
          projectId: claimed.projectId,
          r2Config,
          engine: options.engine,
          broker: options.broker,
          scratch,
          telemetry,
          signal: jobController.signal,
          partSizeBytes: options.r2PartSizeBytes,
          fetchFn: options.fetchFn,
        });
        telemetry?.observeDuration('artifactUploadMs', performance.now() - uploadStartMs);
        run = uploaded.run;
        artifacts = uploaded.artifacts;
      }

      if (claimed.options?.environment && !run.environment) {
        run = { ...run, environment: claimed.options.environment };
      }

      // Persist new visual baseline candidates concurrently to R2 + Postgres before storing compact summary
      if (
        Array.isArray(run.candidateBaselines) &&
        run.candidateBaselines.length > 0 &&
        pgPool &&
        hasUuidProject
      ) {
        const candidates = run.candidateBaselines;
        const sanitizedCandidates = new Array(candidates.length);
        let candIdx = 0;
        const candWorkers = Math.min(4, candidates.length);
        await Promise.all(
          Array.from({ length: candWorkers }, async () => {
            while (candIdx < candidates.length) {
              const i = candIdx;
              candIdx += 1;
              const cand = candidates[i];
              if (
                cand.screenshotDataUrl &&
                r2Config &&
                typeof options.engine?.uploadBytesToR2 === 'function' &&
                typeof options.engine?.decodeDataUrlBytes === 'function'
              ) {
                try {
                  const decoded = options.engine.decodeDataUrlBytes(cand.screenshotDataUrl);
                  if (decoded) {
                    await options.engine.uploadBytesToR2({
                      config: r2Config,
                      objectKey: cand.r2Key,
                      body: decoded.bytes,
                      contentType: decoded.contentType || 'image/png',
                      fetchFn: options.fetchFn,
                    });
                  }
                } catch {
                  // Keep candidate metadata upsert resilient if R2 upload fails
                }
              }
              if (typeof options.engine?.upsertCandidateBaselineSql === 'function') {
                await options.engine
                  .upsertCandidateBaselineSql(pgPool, {
                    ...cand,
                    projectId: claimed.projectId,
                    sourceJobId: claimed.jobId,
                  })
                  .catch(() => {});
              }
              const { screenshotDataUrl: _omit, ...candMeta } = cand;
              sanitizedCandidates[i] = candMeta;
            }
          })
        );
        run = { ...run, candidateBaselines: sanitizedCandidates };
      }

      if (options.engine?.isFeatureEnabled?.('FF_FIX_PATCHES', env) && run.status === 'FAILED') {
        const synthOut = await runAutoFixSynthesisForRun({
          run,
          projectId: claimed.projectId,
          options: claimed.options || {},
          pool: pgPool,
          engine: options.engine,
          githubToken: env.GITHUB_TOKEN,
          env,
          fetchFn: options.fetchFn,
        }).catch(() => ({ run, proposalsCreated: 0 }));
        run = synthOut.run;
      }

      // Fenced write: fails cleanly returning false if our lease expired while running
      const ok = await options.broker.complete(claimed.jobId, claimed.leaseVersion, {
        run,
        artifacts,
        coldStartMs: run.startupMetrics?.acquireMs,
        executionMs,
      });
      if (!ok) {
        abortReason = 'lease_lost';
        return;
      }

      /** @type {Array<Promise<unknown>>} */
      const postCompleteTasks = [
        options.broker
          .appendEvent(
            claimed.jobId,
            { level: 'info', type: 'result', data: { run } },
            claimed.leaseVersion
          )
          .catch(() => {}),
      ];
      if (pgPool && UUID_REGEX.test(String(claimed.orgId || ''))) {
        postCompleteTasks.push(
          settleOrgComputeUnits(pgPool, {
            orgId: claimed.orgId,
            jobId: claimed.jobId,
            actualUnits: calculateActualComputeUnits(run),
            metadata: { projectId: claimed.projectId, status: run.status },
          }).catch(() => {})
        );
      }
      if (options.broker.pool && claimed.options?.fixProposalId) {
        const verifiedCount = (run.defects || []).filter(
          (/** @type {any} */ d) => d.verificationStatus === 'VERIFIED_DEFECT'
        ).length;
        postCompleteTasks.push(
          options.broker.pool
            .query(`UPDATE fix_proposals SET reverify_status = $1 WHERE id = $2::uuid`, [
              verifiedCount === 0 ? 'passed' : 'failed',
              claimed.options.fixProposalId,
            ])
            .catch(() => {})
        );
      }
      if (
        pgPool &&
        hasUuidProject &&
        (env.QAFORGE_FF_ANALYTICS === 'true' || env.QAFORGE_FF_ENGINE_V2 === 'true')
      ) {
        postCompleteTasks.push(
          recordRunToAnalyticsTables(pgPool, {
            projectId: claimed.projectId,
            run,
            engine: options.engine,
          }).catch(() => {})
        );
      }
      if (claimed.options?.repoFullName && env.GITHUB_TOKEN) {
        if (claimed.options.prNumber) {
          const commentBody = formatPullRequestCommentMarkdown({
            run,
            targetUrl: claimed.project?.baseUrl || run.targetUrl,
          });
          postCompleteTasks.push(
            postPullRequestVerdictComment({
              repo: claimed.options.repoFullName,
              prNumber: claimed.options.prNumber,
              token: env.GITHUB_TOKEN,
              body: commentBody,
              fetchFn: options.fetchFn,
            }).catch(() => {})
          );
        }
        if (claimed.options.headSha) {
          postCompleteTasks.push(
            publishGitHubCheckRun({
              repo: claimed.options.repoFullName,
              headSha: claimed.options.headSha,
              run,
              targetUrl: claimed.project?.baseUrl || run.targetUrl,
              token: env.GITHUB_TOKEN,
              fetchFn: options.fetchFn,
            }).catch(() => {})
          );
        }
      }
      await Promise.all(postCompleteTasks);
      options.onJobCompleted?.(claimed.jobId, 'succeeded');
    } catch (err) {
      if (abortReason === 'lease_lost') {
        // Never emit events or failure when lease was already lost to another worker
        return;
      }
      if (abortReason === 'shutdown_release') {
        await options.broker
          .releaseLeaseOnShutdown(claimed.jobId, claimed.leaseVersion)
          .catch(() => {});
        options.onJobCompleted?.(claimed.jobId, 'released');
        return;
      }
      if (abortReason === 'cancelled') {
        const marked = await options.broker
          .markCancelled(claimed.jobId, claimed.leaseVersion)
          .catch(() => false);
        if (marked) {
          if (options.broker.pool && UUID_REGEX.test(String(claimed.orgId || ''))) {
            await releaseOrgComputeUnits(options.broker.pool, {
              orgId: claimed.orgId,
              jobId: claimed.jobId,
              reason: 'job_cancelled',
            }).catch(() => {});
          }
          await options.broker
            .appendEvent(
              claimed.jobId,
              { level: 'warn', type: 'cancelled', data: { reason: 'Cancelled by user' } },
              claimed.leaseVersion
            )
            .catch(() => {});
        }
        options.onJobCompleted?.(claimed.jobId, 'cancelled');
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      const retryable =
        isTransientPgError(err) ||
        /\b(?:HTTP\s+5\d\d|502|503|504)\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|fetch failed|network/i.test(
          msg
        );
      await options.broker
        .fail(claimed.jobId, claimed.leaseVersion, { message: msg }, retryable)
        .catch(() => {});
      if (
        (!retryable || claimed.attempt + 1 >= claimed.maxAttempts) &&
        options.broker.pool &&
        UUID_REGEX.test(String(claimed.orgId || ''))
      ) {
        await releaseOrgComputeUnits(options.broker.pool, {
          orgId: claimed.orgId,
          jobId: claimed.jobId,
          reason: 'job_terminal_failure',
        }).catch(() => {});
      }
      await options.broker
        .appendEvent(
          claimed.jobId,
          { level: 'error', type: 'error', data: { error: msg } },
          claimed.leaseVersion
        )
        .catch(() => {});
      options.onJobCompleted?.(claimed.jobId, 'failed');
    } finally {
      clearInterval(hbTimer);
      await scratch.cleanup().catch(() => {});
      activeJobState = null;
    }
  }

  /** Helper exposing graceful drain handler so tests can invoke `shutdown()` directly or via SIGTERM */
  async function shutdown() {
    if (stopping) {
      await loopPromise;
      return;
    }
    stopping = true;
    shutdownController.abort();

    if (activeJobState) {
      const deadline = setTimeout(() => {
        if (activeJobState) {
          // Release lease cleanly without incrementing attempt if drain window expires
          activeJobState.markShutdownRelease();
          void options.broker
            .releaseLeaseOnShutdown(activeJobState.jobId, activeJobState.leaseVersion)
            .catch(() => {});
          activeJobState.controller.abort(
            new Error('Graceful drain window expired; lease released')
          );
        }
      }, drainTimeoutMs);
      deadline.unref?.();
      try {
        await loopPromise;
      } finally {
        clearTimeout(deadline);
      }
    } else {
      await loopPromise;
    }
    await options.engine?.sharedBrowserPool?.closeAll?.().catch(() => {});
  }

  const loopPromise = (async () => {
    while (!stopping) {
      try {
        const claimed = await options.broker.claim(workerId, leaseMs);
        consecutiveErrors = 0;
        if (!claimed) {
          await options.broker.waitForWork(idleWaitMs, shutdownController.signal);
          continue;
        }
        await executeClaimedJob(claimed);
      } catch (err) {
        if (stopping || shutdownController.signal.aborted) break;
        consecutiveErrors += 1;
        const baseDelay = isTransientPgError(err) ? 200 : 300;
        const exp = Math.min(8_000, baseDelay * Math.pow(2, Math.min(6, consecutiveErrors - 1)));
        const jitter = Math.floor(Math.random() * Math.max(50, exp * 0.4));
        await sleepWithAbort(exp + jitter, shutdownController.signal);
      }
    }
  })();

  return {
    workerId,
    isBusy: () => activeJobState !== null,
    isDraining: () => stopping,
    stop: shutdown,
    loopPromise,
  };
}

/**
 * @param {any} engine
 * @param {Record<string, string | undefined>} env
 */
function engineResolveR2(engine, env) {
  return typeof engine?.buildR2ConfigFromEnv === 'function'
    ? engine.buildR2ConfigFromEnv(env)
    : null;
}
