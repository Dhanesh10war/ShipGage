import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createMcpHandler, formatCliError, startMcpStdioServer } from '../../worker/mcp/server.mjs';
import { validateCrawlTargetUrl, scrubSecrets } from '../../src/engine/urlSecurity';
import { synthesizeFixPatch } from '../../src/engine/patchSynthesizer';

function createMockEngine(overrides: Record<string, unknown> = {}) {
  return {
    validateCrawlTargetUrl,
    scrubSecrets,
    synthesizeFixPatch: (input: Record<string, unknown>) =>
      synthesizeFixPatch(input as unknown as Parameters<typeof synthesizeFixPatch>[0]),
    runPlaywrightAudit: vi.fn(async (project: { baseUrl: string }) => ({
      id: 'run-mcp-1',
      status: 'PASSED',
      targetUrl: project.baseUrl,
      pagesCrawledCount: 2,
      defectsCount: 0,
      intermittentWarningsCount: 0,
      coverageGaps: [],
      durationMs: 420,
      defects: [],
      scripts: [],
    })),
    replaySingleDefect: vi.fn(
      async (_project: Record<string, unknown>, defect: Record<string, unknown>) => ({
        reproduced: false,
        verified: true,
        url: String(defect.pageUrl ?? defect.url ?? ''),
        selector: String(defect.failingLocator ?? defect.selector ?? ''),
        durationMs: 180,
      })
    ),
    ...overrides,
  };
}

describe('Track 2 — MCP server & pre-push agent tools', () => {
  it('handles MCP handshake, ping, notifications, and lists all 5 tools', async () => {
    const handler = createMcpHandler({
      engine: createMockEngine(),
      brandName: 'TestBrand',
    });

    const init = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    });
    expect(init).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'testbrand-mcp', version: '2.0.0' },
      },
    });

    const notif = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notif).toBeNull();

    const ping = await handler.handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'ping' });
    expect(ping).toEqual({ jsonrpc: '2.0', id: 2, result: {} });

    const list = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      'qaforge_verify_url',
      'qaforge_replay_defect',
      'qaforge_synthesize_fix',
      'qaforge_get_share_report',
      'qaforge_triage_disposition',
    ]);

    const unknown = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'unknown/method',
    });
    expect(unknown).toMatchObject({
      jsonrpc: '2.0',
      id: 4,
      error: { code: -32601 },
    });
  });

  it('blocks SSRF private targets and scrubs secrets on qaforge_verify_url', async () => {
    const engine = createMockEngine({
      runPlaywrightAudit: vi.fn(async () => ({
        id: 'run-leak-test',
        status: 'FAILED',
        targetUrl: 'https://example.com?token=secret123',
        pagesCrawledCount: 1,
        defectsCount: 1,
        defects: [
          {
            id: 'd1',
            title: 'Leaked Authorization: Bearer topsecret-jwt-value',
            url: 'https://example.com/?apiKey=mysecret',
          },
        ],
        scripts: [],
      })),
    });
    const handler = createMcpHandler({ engine });

    const ssrfBlocked = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'qaforge_verify_url',
        arguments: {
          url: 'http://169.254.169.254/latest/meta-data/',
          allowPrivateTargets: false,
        },
      },
    });
    expect(ssrfBlocked?.result).toMatchObject({ isError: true });
    expect(engine.runPlaywrightAudit).not.toHaveBeenCalled();

    const okCall = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'qaforge_verify_url',
        arguments: {
          url: 'http://127.0.0.1:4173/dashboard',
          allowPrivateTargets: true,
        },
      },
    });
    const structured = (okCall?.result as { structuredContent: Record<string, unknown> })
      .structuredContent;
    const serialized = JSON.stringify(structured);
    expect(serialized).not.toContain('topsecret-jwt-value');
    expect(serialized).not.toContain('secret123');
    expect(serialized).toContain('[redacted]');

    const replayCall = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'qaforge_replay_defect',
        arguments: {
          url: 'http://127.0.0.1:4173/checkout',
          selector: 'button#pay',
          title: 'Checkout pay button throws TypeError',
          vector: 'ConsoleException',
          allowPrivateTargets: true,
        },
      },
    });
    expect(replayCall?.result).toMatchObject({
      structuredContent: {
        reproduced: false,
        verified: true,
        url: 'http://127.0.0.1:4173/checkout',
        selector: 'button#pay',
      },
    });
    expect(engine.replaySingleDefect).toHaveBeenCalledTimes(1);
  });

  it('synthesizes deterministic patch diffs via qaforge_synthesize_fix without mutating disk', async () => {
    const prevFlag = process.env.QAFORGE_FF_FIX_PATCHES;
    process.env.QAFORGE_FF_FIX_PATCHES = 'true';
    try {
      const handler = createMcpHandler({ engine: createMockEngine() });
      const res = await handler.handleJsonRpcMessage({
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'qaforge_synthesize_fix',
          arguments: {
            defect: {
              id: 'def-alt-1',
              vector: 'Accessibility',
              title: 'Image missing alt text on hero banner',
              selector: 'img[src="/hero.png"]',
              url: 'http://127.0.0.1:4173/',
            },
            sourceFiles: {
              'src/Hero.tsx': '<section>\n  <img src="/hero.png" />\n</section>\n',
            },
            resolvedFrames: [{ file: 'src/Hero.tsx', line: 2, column: 3 }],
          },
        },
      });
      const structured = (
        res?.result as {
          structuredContent: { ok: boolean; proposal?: { templateId?: string; diff?: string } };
        }
      ).structuredContent;
      expect(structured.ok).toBe(true);
      expect(structured.proposal?.templateId).toBe('missingAltText');
      expect(structured.proposal?.diff).toContain('+  <img alt="hero" src="/hero.png" />');
    } finally {
      if (prevFlag === undefined) {
        delete process.env.QAFORGE_FF_FIX_PATCHES;
      } else {
        process.env.QAFORGE_FF_FIX_PATCHES = prevFlag;
      }
    }
  });

  it('forwards authenticated triage dispositions and share lookups safely', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/share/')) {
        return new Response(
          JSON.stringify({
            defect: { title: 'Checkout button unclickable' },
            authorization: 'Bearer should-be-redacted',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true, disposition: 'false_positive' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const handler = createMcpHandler({
      engine: createMockEngine(),
      fetchImpl: fetchMock as unknown as typeof fetch,
      workerUrl: 'http://127.0.0.1:8787',
      apiKey: 'qf_test_key',
      defaultAllowPrivateTargets: true,
    });

    const shareRes = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: {
        name: 'qaforge_get_share_report',
        arguments: { token: 'abcdefghijklmnopqrstuvwxyz123456' },
      },
    });
    const shareText = JSON.stringify(shareRes?.result);
    expect(shareText).not.toContain('should-be-redacted');

    const triageRes = await handler.handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: {
        name: 'qaforge_triage_disposition',
        arguments: {
          projectId: 'proj-1',
          signature: 'sig-12345678',
          disposition: 'false_positive',
          note: 'Third-party chat widget timeout',
          suppressedDays: 14,
        },
      },
    });
    expect(triageRes?.result).toMatchObject({
      structuredContent: { ok: true, disposition: 'false_positive' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('streams newline-delimited JSON-RPC over stdio transport', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    stdout.on('data', (chunk) => {
      outText += String(chunk);
    });

    let errText = '';
    stderr.on('data', (chunk) => {
      errText += String(chunk);
    });

    const server = startMcpStdioServer({
      stdin,
      stdout,
      stderr,
      engine: createMockEngine(),
    });

    stdin.write(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) +
        '\n' +
        JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) +
        '\n'
    );
    stdin.end();
    await server.flush();

    expect(errText).toContain('[shipgage-mcp] stdio server ready');
    const lines = outText
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0].id).toBe(1);
    expect(lines[1].id).toBe(2);
    expect(lines[1].result.tools).toHaveLength(5);
  });

  it('formats common CLI network, DNS, timeout, and missing-browser errors cleanly', () => {
    expect(
      formatCliError(new Error("browserType.launch: Executable doesn't exist at /root/.cache"))
    ).toContain('npx playwright install chromium');
    expect(
      formatCliError(new Error('page.goto: net::ERR_NAME_NOT_RESOLVED at https://bad.invalid'))
    ).toContain('ERR_NAME_NOT_RESOLVED');
    expect(
      formatCliError(new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9999'))
    ).toContain('Connection refused');
    const timeoutErr = new Error('Timeout 35000ms exceeded.');
    timeoutErr.name = 'TimeoutError';
    expect(formatCliError(timeoutErr)).toContain('Timed out');
  });
});
