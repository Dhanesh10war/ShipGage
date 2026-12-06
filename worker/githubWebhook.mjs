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

/** @param {unknown} text */
function extractFirstHttpsUrl(text) {
  if (typeof text !== 'string') return null;
  const match = text.match(/https?:\/\/[^\s)>\]]+/i);
  return match ? match[0] : null;
}
