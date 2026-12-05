import { describe, expect, it, vi } from 'vitest';
import {
  buildSlackWebhookPayload,
  dispatchSlackAlert,
  formatSlackAlertText,
} from '../../src/engine/slackNotifier';
import type { DetectedDefect, Project } from '../../src/types';

const sampleDefect: DetectedDefect = {
  id: 'def-slack-1',
  testRunId: 'run-slack-1',
  type: 'Network500',
  prdType: 'NETWORK_FAILURE',
  severity: 'CRITICAL',
  verificationStatus: 'VERIFIED_DEFECT',
  reproductionCount: 2,
  reproducedSuccessfully: true,
  errorMessage: 'HTTP 500 on POST /api/pay',
  pageUrl: 'https://checkout-demo.qaforge.local',
  failingLocator: "page.getByRole('button', { name: 'Complete Checkout' })",
  reproductionSteps: [],
  snapshots: [],
  createdAt: '2026-12-05T10:00:00.000Z',
};

const sampleProject: Project = {
  id: 'proj-slack',
  name: 'CloudPay Staging',
  baseUrl: 'https://checkout-demo.qaforge.local',
  allowedDomains: ['checkout-demo.qaforge.local'],
  destructiveActionsBlocked: true,
  slackWebhookUrl: 'https://hooks.slack.com/services/T000/B000/XXXX',
  createdAt: '2026-12-05T10:00:00.000Z',
};

describe('Slack Webhook Notifier & Relay Dispatch (Day 6)', () => {
  it('formats Slack markdown and Block Kit payload', () => {
    const text = formatSlackAlertText(sampleDefect, sampleProject.name);
    expect(text).toContain('VERIFIED_DEFECT');
    expect(text).toContain('CloudPay Staging');

    const payload = buildSlackWebhookPayload(sampleDefect, sampleProject.name);
    expect(payload.blocks).toHaveLength(2);
    expect(payload.blocks[1].elements?.[0].text).toContain('Reproduced 2/2 times');
  });

  it('dispatches via local dev relay, remote worker relay, or direct webhook', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));

    const devRes = await dispatchSlackAlert({
      defect: sampleDefect,
      project: sampleProject,
      playwrightBridgeAvailable: true,
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(devRes.dispatched).toBe(true);
    expect(devRes.via).toBe('dev-relay');
    expect(mockFetch).toHaveBeenCalledWith(
      '/api/slack-notify',
      expect.objectContaining({ method: 'POST' })
    );

    const workerRes = await dispatchSlackAlert({
      defect: sampleDefect,
      project: { ...sampleProject, remoteWorkerUrl: 'https://worker.qaforge.dev' },
      playwrightBridgeAvailable: false,
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(workerRes.via).toBe('remote-worker-relay');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://worker.qaforge.dev/slack-notify',
      expect.objectContaining({ method: 'POST' })
    );

    const directRes = await dispatchSlackAlert({
      defect: sampleDefect,
      project: sampleProject,
      playwrightBridgeAvailable: false,
      fetchFn: mockFetch as unknown as typeof fetch,
    });
    expect(directRes.via).toBe('direct-webhook');
  });
});
