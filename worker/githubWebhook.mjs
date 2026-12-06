import crypto from 'node:crypto';

/**
 * Verifies GitHub X-Hub-Signature-256 HMAC-SHA256 webhook signature using constant-time comparison.
 * @param {Buffer | string} rawBody
 * @param {string | string[] | undefined} signatureHeader
 * @param {string | undefined} webhookSecret
 * @returns {boolean}
 */
export function verifyGitHubWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  if (!webhookSecret || !webhookSecret.trim()) {
    return true;
  }
  const header = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!header || !header.startsWith('sha256=')) {
    return false;
  }
  const expected =
    'sha256=' + crypto.createHmac('sha256', webhookSecret.trim()).update(rawBody).digest('hex');

  const sigBuf = Buffer.from(header, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Extracts a target preview URL and QAForge Project descriptor from a GitHub
 * pull_request or deployment_status webhook payload.
 * @param {string} eventName
 * @param {Record<string, any>} payload
 */
export function extractPullRequestAuditTarget(eventName, payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const repoFullName =
    typeof payload.repository?.full_name === 'string' ? payload.repository.full_name : undefined;

  if (eventName === 'pull_request') {
    const action = payload.action;
    if (action !== 'opened' && action !== 'synchronize' && action !== 'reopened') {
      return null;
    }
    const pr = payload.pull_request;
    const explicitUrl =
      payload.preview_url ||
      extractFirstHttpsUrl(pr?.body) ||
      (typeof payload.target_url === 'string' ? payload.target_url : null);

    if (!explicitUrl) {
      return null;
    }

    const urlObj = new URL(explicitUrl);
    return {
      triggerType: /** @type {const} */ ('CI_PULL_REQUEST'),
      repoFullName,
      prNumber: typeof pr?.number === 'number' ? pr.number : undefined,
      project: {
        id: `gh-pr-${pr?.number ?? Date.now()}`,
        name: `${repoFullName || 'GitHub PR'} #${pr?.number ?? ''}`.trim(),
        baseUrl: urlObj.toString(),
        allowedDomains: [urlObj.hostname],
        destructiveActionsBlocked: true,
        githubRepo: repoFullName,
        slackWebhookUrl:
          typeof payload.slack_webhook_url === 'string' ? payload.slack_webhook_url : undefined,
        createdAt: new Date().toISOString(),
      },
    };
  }

  if (eventName === 'deployment_status') {
    const status = payload.deployment_status;
    if (status?.state !== 'success') {
      return null;
    }
    const envUrl = status.environment_url || status.target_url;
    if (!envUrl) {
      return null;
    }
    const urlObj = new URL(envUrl);
    return {
      triggerType: /** @type {const} */ ('CI_PULL_REQUEST'),
      repoFullName,
      prNumber: undefined,
      project: {
        id: `gh-deploy-${payload.deployment?.id ?? Date.now()}`,
        name: `${repoFullName || 'Deployment'} (${payload.deployment?.environment || 'preview'})`,
        baseUrl: urlObj.toString(),
        allowedDomains: [urlObj.hostname],
        destructiveActionsBlocked: true,
        githubRepo: repoFullName,
        createdAt: new Date().toISOString(),
      },
    };
  }

  return null;
}

/**
 * Formats a concise, engineer-friendly GitHub PR comment summarizing QAForge's verdict,
 * verified defects, replay video link, and ready-to-commit Playwright `.spec.ts` code.
 * @param {{ run: any; targetUrl?: string }} params
 * @returns {string}
 */
export function formatPullRequestCommentMarkdown({ run, targetUrl }) {
  const verified = (run?.defects || []).filter(
    (/** @type {any} */ d) => d.verificationStatus === 'VERIFIED_DEFECT'
  );
  const verdictIcon = run?.status === 'PASSED' ? 'PASS' : 'FAIL';
  const lines = [
    `### QAForge Verification Report — **${verdictIcon}**`,
    '',
    `- **Target URL:** ${targetUrl || run?.targetUrl}`,
    `- **States Mapped:** ${run?.pagesCrawledCount ?? 0} · **Actions:** ${run?.actionsExecutedCount ?? 0} · **Duration:** ${((run?.durationMs ?? 0) / 1000).toFixed(2)}s`,
    `- **Verified Defects:** ${verified.length} · **Flaky Alarms Blocked (2/2 Gate):** ${run?.intermittentWarningsCount ?? 0}`,
  ];

  if (run?.replayVideoUrl && /^https?:\/\//.test(run.replayVideoUrl)) {
    lines.push(`- **Replay Recording:** [Download WebM](${run.replayVideoUrl})`);
  }

  if (verified.length > 0) {
    lines.push('', '#### Verified Blockers');
    for (const def of verified.slice(0, 5)) {
      lines.push(
        `- **${def.type} (${def.severity})**: \`${def.errorMessage}\` on \`${def.failingLocator}\` (${def.reproductionCount}/2 replays)`
      );
    }
  }

  const firstScript = run?.scripts?.[0];
  if (firstScript) {
    lines.push(
      '',
      `<details><summary>Synthesized Playwright Test: <code>${firstScript.fileName}</code></summary>`,
      '',
      '```typescript',
      firstScript.codeContent.trim(),
      '```',
      '',
      '</details>'
    );
  }

  return lines.join('\n');
}

/**
 * Posts a QAForge PR verification comment via GitHub Issues/PR Comments REST API.
 * @param {{
 *   repo: string;
 *   prNumber: number;
 *   token: string;
 *   body: string;
 *   fetchFn?: typeof fetch;
 * }} params
 */
export async function postPullRequestVerdictComment({
  repo,
  prNumber,
  token,
  body,
  fetchFn = globalThis.fetch,
}) {
  if (!repo || !prNumber || !token?.trim()) {
    return { posted: false, reason: 'Missing repo, prNumber, or GITHUB_TOKEN' };
  }
  const res = await fetchFn(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return { posted: false, status: res.status, reason: errText || `HTTP ${res.status}` };
  }
  const json = await res.json();
  return { posted: true, commentUrl: json.html_url };
}

/** @param {unknown} text */
function extractFirstHttpsUrl(text) {
  if (typeof text !== 'string') return null;
  const match = text.match(/https?:\/\/[^\s)>\]]+/i);
  return match ? match[0] : null;
}
