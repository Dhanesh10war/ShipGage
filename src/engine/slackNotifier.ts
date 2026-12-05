import type { DetectedDefect, Project } from '../types';

export interface SlackAlertPayload {
  text: string;
  blocks: Array<{
    type: string;
    text?: { type: string; text: string };
    elements?: Array<{ type: string; text: string }>;
  }>;
}

export function formatSlackAlertText(defect: DetectedDefect, projectName: string): string {
  return `*[QAForge Alert]* \`${defect.verificationStatus}\` (${defect.severity}) on *${projectName}*\n• Error: \`${defect.errorMessage}\`\n• Locator: \`${defect.failingLocator}\`\n• URL: ${defect.pageUrl}`;
}

export function buildSlackWebhookPayload(
  defect: DetectedDefect,
  projectName: string
): SlackAlertPayload {
  const summary = formatSlackAlertText(defect, projectName);
  return {
    text: summary,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: summary,
        },
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Vector: *${defect.type}* · Reproduced ${defect.reproductionCount}/2 times`,
          },
        ],
      },
    ],
  };
}

export interface SlackDispatchResult {
  dispatched: boolean;
  via: 'dev-relay' | 'remote-worker-relay' | 'direct-webhook' | 'none';
  message: string;
}

/**
 * Dispatches a formatted Slack/Discord webhook notification via local dev relay,
 * configured remote worker relay, or direct browser POST.
 */
export async function dispatchSlackAlert(params: {
  defect: DetectedDefect;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  fetchFn?: typeof fetch;
}): Promise<SlackDispatchResult> {
  const webhookUrl = params.project?.slackWebhookUrl?.trim();
  if (!webhookUrl) {
    return {
      dispatched: false,
      via: 'none',
      message: 'No Slack/Discord webhook URL configured for this project.',
    };
  }

  let parsedWebhook: URL;
  try {
    parsedWebhook = new URL(webhookUrl);
  } catch {
    throw new Error(`Invalid Slack webhook URL: ${webhookUrl}`);
  }
  if (parsedWebhook.protocol !== 'https:' && parsedWebhook.protocol !== 'http:') {
    throw new Error('Webhook URL must use http(s).');
  }

  const payload = buildSlackWebhookPayload(
    params.defect,
    params.project?.name ?? 'Target Application'
  );
  const fetchImpl = params.fetchFn ?? globalThis.fetch;

  if (params.playwrightBridgeAvailable) {
    const res = await fetchImpl('/api/slack-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookUrl, payload }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `Slack relay returned HTTP ${res.status}`);
    }
    return {
      dispatched: true,
      via: 'dev-relay',
      message: 'Slack alert dispatched via local relay.',
    };
  }

  if (params.project?.remoteWorkerUrl?.trim()) {
    const base = params.project.remoteWorkerUrl.trim().replace(/\/+$/, '');
    const res = await fetchImpl(`${base}/slack-notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookUrl, payload }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `Worker Slack relay returned HTTP ${res.status}`);
    }
    return {
      dispatched: true,
      via: 'remote-worker-relay',
      message: 'Slack alert dispatched via remote worker relay.',
    };
  }

  const res = await fetchImpl(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Webhook returned HTTP ${res.status}`);
  }
  return {
    dispatched: true,
    via: 'direct-webhook',
    message: 'Slack alert dispatched directly to webhook.',
  };
}
