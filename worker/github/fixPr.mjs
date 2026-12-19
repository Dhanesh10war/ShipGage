/** @param {Record<string, string | undefined> | undefined} env */
function isFixPatchesEnabled(env) {
  const targetEnv = env || process.env;
  return targetEnv.QAFORGE_FF_FIX_PATCHES === 'true' || targetEnv.VITE_FF_FIX_PATCHES === 'true';
}

/**
 * @typedef {{ filename?: string; patch?: string }} PrFileEntry
 */

/**
 * Extracts exact reachable RIGHT-side line numbers from GitHub PR file patches so we only emit
 * pull-request review `suggestion` blocks when every changed line sits inside PR diff hunks.
 *
 * @param {PrFileEntry[]} prFiles
 * @returns {Map<string, Set<number>>}
 */
export function extractPrDiffRightSideLines(prFiles) {
  /** @type {Map<string, Set<number>>} */
  const hunkLineMap = new Map();
  for (const file of prFiles || []) {
    if (!file?.filename || typeof file.patch !== 'string') continue;
    const set = hunkLineMap.get(file.filename) || new Set();
    let newLine = 0;
    let inHunk = false;
    for (const rawLine of file.patch.replace(/\r\n/g, '\n').split('\n')) {
      if (rawLine.startsWith('@@ ')) {
        const m = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (m) {
          newLine = Number(m[1]);
          inHunk = true;
        }
        continue;
      }
      if (!inHunk) continue;
      if (rawLine.startsWith('+')) {
        set.add(newLine);
        newLine += 1;
      } else if (rawLine.startsWith(' ')) {
        set.add(newLine);
        newLine += 1;
      } else if (rawLine.startsWith('-')) {
        // Removed line exists only on LEFT side; does not advance RIGHT line cursor
      }
    }
    hunkLineMap.set(file.filename, set);
  }
  return hunkLineMap;
}

/**
 * Checks whether EVERY hunk replacement in a parsed unified diff falls cleanly inside PR diff hunks.
 * When true, builds GitHub review comment payloads containing exact ```` ```suggestion ```` blocks.
 *
 * @param {{
 *   files: Array<{
 *     newPath: string;
 *     hunks: Array<{ oldStart: number; oldCount: number; newStart: number; newCount: number; lines: string[] }>;
 *   }>;
 * }} parsedDiff
 * @param {Map<string, Set<number>>} prRightLinesMap
 * @returns {{
 *   allInHunks: boolean;
 *   comments: Array<{ path: string; line: number; start_line?: number; side: 'RIGHT'; start_side?: 'RIGHT'; body: string }>;
 * }}
 */
export function buildPrSuggestionCommentsIfInHunks(parsedDiff, prRightLinesMap) {
  /** @type {Array<{ path: string; line: number; start_line?: number; side: 'RIGHT'; start_side?: 'RIGHT'; body: string }>} */
  const comments = [];
  if (!parsedDiff?.files?.length) {
    return { allInHunks: false, comments: [] };
  }

  for (const file of parsedDiff.files) {
    const allowedLines = prRightLinesMap.get(file.newPath);
    if (!allowedLines || allowedLines.size === 0) {
      return { allInHunks: false, comments: [] };
    }

    for (const hunk of file.hunks) {
      // Collect contiguous replacement blocks within the hunk
      let curRight = hunk.newStart;
      let idx = 0;
      while (idx < hunk.lines.length) {
        const line = hunk.lines[idx];
        if (line.startsWith(' ')) {
          curRight += 1;
          idx += 1;
          continue;
        }
        if (line.startsWith('\\')) {
          idx += 1;
          continue;
        }

        // Start of a - / + modification sequence
        const origStart = curRight;
        let origEnd = curRight - 1;
        /** @type {string[]} */
        const suggestedLines = [];

        while (
          idx < hunk.lines.length &&
          (hunk.lines[idx].startsWith('-') ||
            hunk.lines[idx].startsWith('+') ||
            hunk.lines[idx].startsWith('\\'))
        ) {
          const cur = hunk.lines[idx];
          if (cur.startsWith('-')) {
            origEnd = curRight;
            curRight += 1;
          } else if (cur.startsWith('+')) {
            suggestedLines.push(cur.slice(1));
          }
          idx += 1;
        }

        // Pure insertion (origEnd < origStart) anchors at origStart in GitHub suggestion if in hunk
        const checkStart = origStart;
        const checkEnd = Math.max(origStart, origEnd);
        for (let ln = checkStart; ln <= checkEnd; ln += 1) {
          if (!allowedLines.has(ln)) {
            return { allInHunks: false, comments: [] };
          }
        }

        const suggestionFence = ['```suggestion', ...suggestedLines, '```'].join('\n');
        const payload = {
          path: file.newPath,
          line: checkEnd,
          ...(checkEnd > checkStart
            ? { start_line: checkStart, start_side: /** @type {'RIGHT'} */ ('RIGHT') }
            : {}),
          side: /** @type {'RIGHT'} */ ('RIGHT'),
          body: `**QAForge Verified Fix Suggestion**\n\n${suggestionFence}`,
        };
        comments.push(payload);
      }
    }
  }

  return { allInHunks: comments.length > 0, comments };
}

/**
 * Checks required GitHub App / token permissions (`contents: write` + `pull_requests: write`)
 * before attempting branch/PR creation.
 *
 * @param {Record<string, string> | undefined} permissions
 * @returns {{ allowed: boolean; missing: string[]; reason?: string }}
 */
export function checkFixPrPermissions(permissions) {
  if (!permissions) {
    return { allowed: true, missing: [] };
  }
  /** @type {string[]} */
  const missing = [];
  if (permissions.contents !== 'write' && permissions.contents !== 'admin') {
    missing.push('contents:write');
  }
  if (permissions.pull_requests !== 'write' && permissions.pull_requests !== 'admin') {
    missing.push('pull_requests:write');
  }
  if (missing.length > 0) {
    return {
      allowed: false,
      missing,
      reason: `GitHub App installation lacks ${missing.join(' + ')} permission(s). Copy the verified diff manually or update app permissions.`,
    };
  }
  return { allowed: true, missing: [] };
}

/**
 * Builds the deterministic Fix PR branch name and Markdown body containing defect evidence,
 * optional replay share link, and current re-verification status.
 *
 * @param {{
 *   proposal: { defectId: string; strategy: string; templateId?: string; files: string[]; linesChanged: number; reverifyStatus: string };
 *   defectSummary?: string;
 *   shareUrl?: string;
 * }} opts
 */
export function buildFixPrMetadata(opts) {
  const safeId = String(opts.proposal.defectId || 'defect')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 48);
  const branchName = `qaforge/fix-${safeId}`;
  const reverifyLabel =
    opts.proposal.reverifyStatus === 'passed'
      ? 'Verified fix (defects absent on replay)'
      : opts.proposal.reverifyStatus === 'skipped'
        ? 'Skipped (no preview deployment_status within 15m)'
        : opts.proposal.reverifyStatus;

  const lines = [
    '## QAForge Automated Fix Proposal',
    '',
    opts.defectSummary ? `- **Defect:** ${opts.defectSummary}` : null,
    `- **Strategy:** \`${opts.proposal.strategy}\`${opts.proposal.templateId ? ` (\`${opts.proposal.templateId}\`)` : ''}`,
    `- **Scope:** ${opts.proposal.files.map((f) => `\`${f}\``).join(', ')} (${opts.proposal.linesChanged} line(s) changed)`,
    `- **Re-verification:** ${reverifyLabel}`,
    opts.shareUrl ? `- **Interactive Replay:** ${opts.shareUrl}` : null,
  ].filter(Boolean);

  return {
    branchName,
    title: `fix(qaforge): resolve ${safeId}`,
    body: lines.join('\n'),
  };
}

/**
 * Delivers a verified `FixProposal` to GitHub:
 * 1. When all modified lines sit inside the PR's diff hunks -> posts PR review ```` ```suggestion ```` comments.
 * 2. Otherwise -> creates/updates `qaforge/fix-<defectId>` from PR head SHA and opens a Fix PR into
 *    the PR's head branch (NEVER directly into defaultBranch).
 * Handles stale SHAs and missing `contents:write`/`pull_requests:write` gracefully.
 *
 * @param {{
 *   repo: string;
 *   prNumber?: number;
 *   prHeadBranch: string;
 *   defaultBranch?: string;
 *   expectedHeadSha: string;
 *   token?: string;
 *   proposal: {
 *     id: string;
 *     defectId: string;
 *     strategy: string;
 *     templateId?: string;
 *     diff: string;
 *     files: string[];
 *     linesChanged: number;
 *     reverifyStatus: string;
 *   };
 *   parsedDiff: { files: Array<any> };
 *   updatedFileContents: Record<string, string>;
 *   prFiles?: PrFileEntry[];
 *   permissions?: Record<string, string>;
 *   shareUrl?: string;
 *   defectSummary?: string;
 *   preferFixPrOverSuggestions?: boolean;
 *   fetchImpl?: typeof fetch;
 *   env?: Record<string, string | undefined>;
 * }} opts
 */
export async function deliverFixProposalToGitHub(opts) {
  if (!isFixPatchesEnabled(opts.env)) {
    return {
      delivered: false,
      mode: 'disabled',
      reason: 'Feature flag QAFORGE_FF_FIX_PATCHES is disabled',
      diff: opts.proposal.diff,
    };
  }

  const permCheck = checkFixPrPermissions(opts.permissions);
  if (!permCheck.allowed) {
    return {
      delivered: false,
      mode: 'missing_permissions',
      missingPermissionsReason: permCheck.reason,
      diff: opts.proposal.diff,
    };
  }

  const fetchFn = opts.fetchImpl || fetch;
  const token = String(opts.token || '').trim();
  if (!token) {
    return {
      delivered: false,
      mode: 'missing_permissions',
      missingPermissionsReason:
        'Missing GitHub App installation token (`contents:write` + `pull_requests:write`). Copy diff manually.',
      diff: opts.proposal.diff,
    };
  }

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };

  // Verify live head SHA to guard against stale patch application when PR branch advanced
  const refRes = await fetchFn(
    `https://api.github.com/repos/${opts.repo}/git/ref/heads/${encodeURIComponent(opts.prHeadBranch)}`,
    { method: 'GET', headers: ghHeaders }
  );
  if (refRes.status === 403 || refRes.status === 401) {
    return {
      delivered: false,
      mode: 'missing_permissions',
      missingPermissionsReason:
        'GitHub token lacks required repository read/write permissions (`contents:write` + `pull_requests:write`).',
      diff: opts.proposal.diff,
    };
  }
  if (refRes.ok) {
    const refData = /** @type {{ object?: { sha?: string } }} */ (
      await refRes.json().catch(() => ({}))
    );
    const liveSha = refData?.object?.sha;
    if (liveSha && opts.expectedHeadSha && liveSha !== opts.expectedHeadSha) {
      return {
        delivered: false,
        mode: 'stale_sha',
        staleSha: true,
        currentHeadSha: liveSha,
        reason: `PR branch "${opts.prHeadBranch}" moved from ${opts.expectedHeadSha.slice(0, 7)} to ${liveSha.slice(0, 7)}; patch marked stale for regeneration.`,
        diff: opts.proposal.diff,
      };
    }
  }

  // Option A: All changed lines sit inside the PR's diff hunks -> emit suggestion review comments
  if (opts.prNumber && !opts.preferFixPrOverSuggestions) {
    let prFiles = opts.prFiles;
    if (!prFiles) {
      const filesRes = await fetchFn(
        `https://api.github.com/repos/${opts.repo}/pulls/${opts.prNumber}/files?per_page=100`,
        { method: 'GET', headers: ghHeaders }
      );
      if (filesRes.ok) {
        prFiles = /** @type {PrFileEntry[]} */ (await filesRes.json().catch(() => []));
      }
    }

    if (Array.isArray(prFiles) && prFiles.length > 0) {
      const rightMap = extractPrDiffRightSideLines(prFiles);
      const suggestionCheck = buildPrSuggestionCommentsIfInHunks(opts.parsedDiff, rightMap);
      if (suggestionCheck.allInHunks && suggestionCheck.comments.length > 0) {
        const reviewRes = await fetchFn(
          `https://api.github.com/repos/${opts.repo}/pulls/${opts.prNumber}/reviews`,
          {
            method: 'POST',
            headers: ghHeaders,
            body: JSON.stringify({
              commit_id: opts.expectedHeadSha,
              event: 'COMMENT',
              body: `QAForge synthesized ${suggestionCheck.comments.length} verified suggestion(s).`,
              comments: suggestionCheck.comments,
            }),
          }
        );

        if (reviewRes.status === 403) {
          return {
            delivered: false,
            mode: 'missing_permissions',
            missingPermissionsReason:
              'GitHub App requires `pull_requests:write` permission to post inline suggestions.',
            diff: opts.proposal.diff,
          };
        }
        if (reviewRes.ok) {
          const reviewData = /** @type {{ id?: number; html_url?: string }} */ (
            await reviewRes.json().catch(() => ({}))
          );
          return {
            delivered: true,
            mode: 'pr_suggestions',
            suggestionCommentsPosted: suggestionCheck.comments.length,
            prCommentId: reviewData.id,
            prUrl: reviewData.html_url,
          };
        }
      }
    }
  }

  // Option B: Open Fix PR targeting PR head branch (NEVER default branch directly)
  if (opts.defaultBranch && opts.prHeadBranch === opts.defaultBranch) {
    return {
      delivered: false,
      mode: 'rejected_base_branch',
      reason: `Refusing to open automated Fix PR directly against default branch "${opts.defaultBranch}".`,
      diff: opts.proposal.diff,
    };
  }

  const meta = buildFixPrMetadata({
    proposal: opts.proposal,
    defectSummary: opts.defectSummary,
    shareUrl: opts.shareUrl,
  });

  // 1. Create branch qaforge/fix-<defectId> at expectedHeadSha
  const createRefRes = await fetchFn(`https://api.github.com/repos/${opts.repo}/git/refs`, {
    method: 'POST',
    headers: ghHeaders,
    body: JSON.stringify({
      ref: `refs/heads/${meta.branchName}`,
      sha: opts.expectedHeadSha,
    }),
  });
  if (createRefRes.status === 403 || createRefRes.status === 404) {
    return {
      delivered: false,
      mode: 'missing_permissions',
      missingPermissionsReason:
        'Missing `contents:write` permission to create branch `qaforge/fix-*`. Copy the verified diff manually.',
      diff: opts.proposal.diff,
    };
  }
  if (!createRefRes.ok && createRefRes.status !== 422) {
    throw new Error(`Failed to create Fix PR branch (HTTP ${createRefRes.status})`);
  }

  // 2. Commit each patched file onto meta.branchName
  for (const filePath of opts.proposal.files) {
    const newContent = opts.updatedFileContents[filePath];
    if (typeof newContent !== 'string') continue;

    const getContentRes = await fetchFn(
      `https://api.github.com/repos/${opts.repo}/contents/${filePath
        .split('/')
        .map(encodeURIComponent)
        .join('/')}?ref=${encodeURIComponent(meta.branchName)}`,
      { method: 'GET', headers: ghHeaders }
    );
    const existingBlob = getContentRes.ok
      ? /** @type {{ sha?: string }} */ (await getContentRes.json().catch(() => ({})))
      : {};

    const putRes = await fetchFn(
      `https://api.github.com/repos/${opts.repo}/contents/${filePath
        .split('/')
        .map(encodeURIComponent)
        .join('/')}`,
      {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify({
          message: meta.title,
          content: Buffer.from(newContent, 'utf8').toString('base64'),
          branch: meta.branchName,
          ...(existingBlob?.sha ? { sha: existingBlob.sha } : {}),
        }),
      }
    );
    if (putRes.status === 403) {
      return {
        delivered: false,
        mode: 'missing_permissions',
        missingPermissionsReason:
          'Missing `contents:write` permission while committing fix patch. Copy diff manually.',
        diff: opts.proposal.diff,
      };
    }
    if (!putRes.ok) {
      throw new Error(`Failed committing fixed file ${filePath} (HTTP ${putRes.status})`);
    }
  }

  // 3. Create Fix PR targeting opts.prHeadBranch
  const prRes = await fetchFn(`https://api.github.com/repos/${opts.repo}/pulls`, {
    method: 'POST',
    headers: ghHeaders,
    body: JSON.stringify({
      title: meta.title,
      head: meta.branchName,
      base: opts.prHeadBranch,
      body: meta.body,
    }),
  });
  if (prRes.status === 403) {
    return {
      delivered: false,
      mode: 'missing_permissions',
      missingPermissionsReason:
        'Missing `pull_requests:write` permission while opening Fix PR. Copy diff manually.',
      diff: opts.proposal.diff,
    };
  }
  if (!prRes.ok) {
    const errText = await prRes.text().catch(() => '');
    throw new Error(`Failed creating Fix PR (HTTP ${prRes.status}): ${errText}`);
  }
  const prData = /** @type {{ html_url?: string; number?: number }} */ (
    await prRes.json().catch(() => ({}))
  );

  return {
    delivered: true,
    mode: 'fix_pr',
    branchName: meta.branchName,
    baseBranch: opts.prHeadBranch,
    prUrl: prData.html_url,
    prNumber: prData.number,
  };
}
