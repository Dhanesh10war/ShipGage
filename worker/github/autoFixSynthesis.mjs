import crypto from 'node:crypto';
import { verifyUnifiedDiffInScratchSandbox } from '../executor/scratch.mjs';
import { deliverFixProposalToGitHub } from './fixPr.mjs';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_AUTO_PATCHES_PER_RUN = 3;
const MAX_SOURCE_FILE_BYTES = 262_144;

/**
 * Deterministically converts a non-UUID defect id into a valid UUID so `fix_proposals.defect_id`
 * always satisfies PostgreSQL's `UUID NOT NULL` column constraint.
 *
 * @param {string} rawId
 * @returns {string}
 */
export function toDeterministicDefectUuid(rawId) {
  if (UUID_REGEX.test(rawId)) return rawId;
  const hex = crypto
    .createHash('sha256')
    .update(String(rawId || 'defect'))
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Fetches implicated source files from GitHub Contents API using normalized repo-relative paths.
 *
 * @param {{
 *   repo: string;
 *   ref: string;
 *   paths: string[];
 *   token: string;
 *   existingFiles?: Record<string, string>;
 *   fetchFn?: typeof fetch;
 * }} params
 * @returns {Promise<Record<string, string>>}
 */
async function resolveImplicatedSourceFiles({
  repo,
  ref,
  paths,
  token,
  existingFiles = {},
  fetchFn = globalThis.fetch,
}) {
  /** @type {Record<string, string>} */
  const resolved = { ...existingFiles };
  if (!repo || !token?.trim()) return resolved;

  const headers = {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  for (const relPath of paths.slice(0, 3)) {
    if (typeof resolved[relPath] === 'string') continue;
    const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
    try {
      const res = await fetchFn(
        `https://api.github.com/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(ref || 'HEAD')}`,
        { method: 'GET', headers, signal: AbortSignal.timeout(4_000) }
      );
      if (!res.ok) continue;
      const data = /** @type {{ content?: string; encoding?: string; size?: number }} */ (
        await res.json().catch(() => ({}))
      );
      if (
        typeof data.content === 'string' &&
        data.encoding === 'base64' &&
        (data.size ?? 0) <= MAX_SOURCE_FILE_BYTES
      ) {
        resolved[relPath] = Buffer.from(data.content, 'base64').toString('utf8');
      }
    } catch {
      // Skip unfetchable paths safely without blocking the run completion
    }
  }
  return resolved;
}

/**
 * Automatically synthesizes deterministic minimal patches (`FF_FIX_PATCHES`) for verified
 * non-suppressed defects when original source frames or source maps are available, verifies them
 * with `git apply --check`, persists `fix_proposals`, and delivers GitHub PR suggestions/Fix PRs
 * when repository write metadata is configured.
 *
 * @param {{
 *   run: any;
 *   projectId: string;
 *   options?: Record<string, any>;
 *   pool?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> } | null;
 *   engine: any;
 *   githubToken?: string;
 *   env?: Record<string, string | undefined>;
 *   fetchFn?: typeof fetch;
 * }} params
 * @returns {Promise<{ run: any; proposalsCreated: number }>}
 */
export async function runAutoFixSynthesisForRun({
  run,
  projectId,
  options = {},
  pool = null,
  engine,
  githubToken,
  env = process.env,
  fetchFn,
}) {
  if (!engine?.isFeatureEnabled?.('FF_FIX_PATCHES', env)) {
    return { run, proposalsCreated: 0 };
  }
  if (!run || !Array.isArray(run.defects) || run.defects.length === 0) {
    return { run, proposalsCreated: 0 };
  }

  const targetDefects = run.defects
    .filter(
      (/** @type {any} */ d) =>
        d.verificationStatus === 'VERIFIED_DEFECT' && !d.suppressedByPolicy && !d.fixProposal
    )
    .slice(0, MAX_AUTO_PATCHES_PER_RUN);

  if (targetDefects.length === 0) {
    return { run, proposalsCreated: 0 };
  }

  const repoFullName = String(options.repoFullName || '').trim();
  const targetSha = String(options.headSha || 'HEAD').trim();
  const prHeadBranch = String(options.prHeadBranch || '').trim();
  const prNumber = typeof options.prNumber === 'number' ? options.prNumber : undefined;
  const domSourceMapFiles = Array.isArray(options.domSourceMapFiles)
    ? options.domSourceMapFiles
    : [];
  const baseSourceFiles =
    options.sourceFiles && typeof options.sourceFiles === 'object' ? options.sourceFiles : {};

  let proposalsCreated = 0;
  /** @type {Map<string, any>} */
  const proposalsByDefectId = new Map();

  for (const defect of targetDefects) {
    const frames = defect.rootCause?.resolvedFrames || defect.resolvedFrames || [];
    /** @type {string[]} */
    const candidatePaths = [];
    for (const rawFile of [
      ...frames.map((/** @type {any} */ f) => f?.file),
      ...domSourceMapFiles,
    ]) {
      if (typeof rawFile !== 'string') continue;
      const norm = engine.normalizePatchRepoPath?.(rawFile);
      if (norm?.valid && norm.path && !candidatePaths.includes(norm.path)) {
        candidatePaths.push(norm.path);
      }
    }

    if (candidatePaths.length === 0 && Object.keys(baseSourceFiles).length === 0) {
      continue;
    }

    const sourceFiles = await resolveImplicatedSourceFiles({
      repo: repoFullName,
      ref: targetSha,
      paths: candidatePaths,
      token: githubToken || '',
      existingFiles: baseSourceFiles,
      fetchFn,
    });

    const synth = await engine
      .synthesizeFixPatch?.({
        defect,
        projectId,
        targetSha,
        resolvedFrames: frames,
        domSourceMapFiles: domSourceMapFiles.length > 0 ? domSourceMapFiles : candidatePaths,
        sourceFiles,
        verifyApplyCheck: (/** @type {any} */ files, /** @type {any} */ diff) =>
          verifyUnifiedDiffInScratchSandbox(files, diff),
        env,
      })
      .catch(() => null);

    if (!synth?.ok || !synth.proposal) {
      continue;
    }

    let proposal = {
      ...synth.proposal,
      ...(prHeadBranch ? { baseBranch: prHeadBranch } : {}),
      ...(targetSha !== 'HEAD' ? { targetSha } : {}),
    };
    proposalsCreated += 1;

    if (pool && UUID_REGEX.test(String(projectId || ''))) {
      await pool
        .query(
          `INSERT INTO fix_proposals (
             id, defect_id, project_id, target_sha, branch_name, base_branch,
             strategy, template_id, diff, files, lines_changed, apply_check, reverify_status
           )
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9, $10::text[], $11, $12, $13)
           ON CONFLICT (id) DO NOTHING`,
          [
            UUID_REGEX.test(proposal.id) ? proposal.id : toDeterministicDefectUuid(proposal.id),
            toDeterministicDefectUuid(defect.id),
            projectId,
            targetSha,
            `qaforge/fix-${defect.id}`,
            prHeadBranch || null,
            proposal.strategy,
            proposal.templateId || null,
            proposal.diff,
            proposal.files || [],
            Number(proposal.linesChanged || 0),
            proposal.applyCheck || 'passed',
            proposal.reverifyStatus || 'pending',
          ]
        )
        .catch(() => {});
    }

    if (repoFullName && githubToken?.trim() && prHeadBranch && targetSha !== 'HEAD') {
      const parsed = engine.parseUnifiedDiff?.(proposal.diff);
      const applied = engine.applyUnifiedDiffToSourceMap?.(sourceFiles, proposal.diff);
      if (parsed?.ok && parsed.parsed && applied?.ok && applied.updatedFiles) {
        const delivery = await deliverFixProposalToGitHub({
          repo: repoFullName,
          prNumber,
          prHeadBranch,
          expectedHeadSha: targetSha,
          token: githubToken,
          proposal,
          parsedDiff: parsed.parsed,
          updatedFileContents: applied.updatedFiles,
          defectSummary: defect.errorMessage,
          fetchImpl: fetchFn,
          env,
        }).catch(() => null);

        if (delivery) {
          proposal = {
            ...proposal,
            ...(delivery.prUrl ? { prUrl: delivery.prUrl } : {}),
            ...(typeof delivery.suggestionCommentsPosted === 'number'
              ? { suggestionCommentsPosted: delivery.suggestionCommentsPosted }
              : {}),
            ...(delivery.missingPermissionsReason
              ? { missingPermissionsReason: delivery.missingPermissionsReason }
              : {}),
          };
          if (pool && delivery.prUrl && UUID_REGEX.test(String(projectId || ''))) {
            await pool
              .query(`UPDATE fix_proposals SET pr_url = $1 WHERE id = $2::uuid`, [
                delivery.prUrl,
                UUID_REGEX.test(proposal.id) ? proposal.id : toDeterministicDefectUuid(proposal.id),
              ])
              .catch(() => {});
          }
        }
      }
    }

    proposalsByDefectId.set(defect.id, proposal);
  }

  if (proposalsByDefectId.size === 0) {
    return { run, proposalsCreated: 0 };
  }

  return {
    run: {
      ...run,
      defects: run.defects.map((/** @type {any} */ d) =>
        proposalsByDefectId.has(d.id) ? { ...d, fixProposal: proposalsByDefectId.get(d.id) } : d
      ),
    },
    proposalsCreated,
  };
}
