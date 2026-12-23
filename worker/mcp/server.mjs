/**
 * QAForge Model Context Protocol (MCP) Server
 *
 * Implements JSON-RPC 2.0 over stdio (or testable handleJsonRpcMessage) so coding
 * agents (Antigravity, Cursor, Claude Code) can run Playwright audits, isolate/replay
 * single defects, synthesize deterministic fix diffs, inspect scrubbed share reports,
 * and submit triage dispositions without pulling heavy MCP runtime dependencies.
 *
 * stdout is strictly reserved for newline-delimited JSON-RPC responses.
 */

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_VERSION = '2.0.0';

/**
 * @typedef {{
 *   code: number;
 *   message: string;
 *   data?: unknown;
 * }} JsonRpcError
 */

/**
 * @typedef {{
 *   jsonrpc: '2.0';
 *   id?: string | number | null;
 *   method?: string;
 *   params?: Record<string, unknown>;
 * }} JsonRpcRequest
 */

/**
 * @typedef {{
 *   id: string;
 *   name: string;
 *   baseUrl: string;
 *   allowedDomains: string[];
 *   destructiveActionsBlocked: boolean;
 *   createdAt: string;
 * }} AuditProjectInput
 */

/**
 * @typedef {{
 *   validateCrawlTargetUrl: (rawUrl: string, options?: { allowLocalhost?: boolean }) => { valid: true; url: URL } | { valid: false; reason: string };
 *   scrubSecrets: <T>(val: T) => T;
 *   runPlaywrightAudit: (project: AuditProjectInput, opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
 *   replaySingleDefect: (project: AuditProjectInput, defect: Record<string, unknown>, opts: Record<string, unknown>) => Promise<unknown>;
 *   synthesizeFixPatch: (input: Record<string, unknown>) => Promise<unknown>;
 * }} McpEngine
 */

/**
 * @typedef {{
 *   engine?: McpEngine;
 *   fetchImpl?: typeof fetch;
 *   workerUrl?: string;
 *   apiKey?: string;
 *   brandName?: string;
 *   defaultAllowPrivateTargets?: boolean;
 * }} McpServerOptions
 */

/**
 * Tool catalog exposed by MCP `tools/list`.
 * @param {string} brandName
 */
export function getMcpToolDefinitions(brandName = 'ShipGage') {
  return [
    {
      name: 'qaforge_verify_url',
      description: `Run an autonomous Chromium verification audit with ${brandName} against a target URL. Checks SSRF boundaries, executes 2/2 deterministic replay confirmation, detects runtime/layout/a11y/protocol defects, records coverage gaps, and synthesizes Playwright tests.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['url'],
        properties: {
          url: {
            type: 'string',
            description: 'Target http(s) URL to verify (local dev server or preview URL).',
          },
          maxPages: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            default: 5,
            description: 'Maximum same-origin routes to crawl (1 to 10).',
          },
          allowPrivateTargets: {
            type: 'boolean',
            default: false,
            description:
              'Set true only when intentionally verifying localhost/private dev servers.',
          },
          allowDestructiveActions: {
            type: 'boolean',
            default: false,
            description: 'Whether non-read-only UI actions are permitted.',
          },
          includeSpecs: {
            type: 'boolean',
            default: true,
            description: 'Include synthesized .spec.ts Playwright tests in the response.',
          },
          projectName: {
            type: 'string',
            description: 'Optional display label for this verification run.',
          },
        },
      },
    },
    {
      name: 'qaforge_replay_defect',
      description: `Quickly re-verify a single previously detected defect against a live URL to confirm whether a local fix resolved it.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['url', 'selector', 'title'],
        properties: {
          url: {
            type: 'string',
            description: 'Page URL where the defect occurred.',
          },
          selector: {
            type: 'string',
            description: 'CSS/ARIA selector of the target element.',
          },
          title: {
            type: 'string',
            description: 'Short title or failure message of the defect.',
          },
          vector: {
            type: 'string',
            enum: [
              'ConsoleException',
              'FailedNetwork',
              'BrokenImage',
              'LayoutCollision',
              'Accessibility',
              'DeadEndFlow',
              'VisualRegression',
              'ProtocolError',
            ],
            default: 'Accessibility',
          },
          allowPrivateTargets: {
            type: 'boolean',
            default: false,
          },
          reproductionSteps: {
            type: 'array',
            description: 'Optional serialized reproductionSteps from an earlier audit run.',
          },
        },
      },
    },
    {
      name: 'qaforge_synthesize_fix',
      description:
        'Generate a minimal, guardrail-checked unified diff patch for a verified defect using deterministic patch templates without modifying files on disk.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['defect', 'sourceFiles'],
        properties: {
          defect: {
            type: 'object',
            description: 'Verified defect object containing id, vector, title, and selector.',
          },
          sourceFiles: {
            type: 'object',
            additionalProperties: { type: 'string' },
            description: 'Map of repo-relative file paths to UTF-8 file contents.',
          },
          resolvedFrames: {
            type: 'array',
            description: 'Optional source-map resolved stack frames [{ file, line, column }].',
          },
        },
      },
    },
    {
      name: 'qaforge_get_share_report',
      description: `Fetch a read-only, secret-scrubbed ${brandName} defect share snapshot from the control plane.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['token'],
        properties: {
          token: {
            type: 'string',
            minLength: 16,
            description: 'Opaque share token from /share/:token.',
          },
          workerUrl: {
            type: 'string',
            description: 'Optional control-plane base URL overriding QAFORGE_WORKER_URL.',
          },
        },
      },
    },
    {
      name: 'qaforge_triage_disposition',
      description: `Record a triage disposition (false_positive, third_party_noise, accepted_risk, or open) on a defect signature in the ${brandName} control plane.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['projectId', 'signature', 'disposition'],
        properties: {
          projectId: { type: 'string', minLength: 1 },
          signature: { type: 'string', minLength: 8 },
          disposition: {
            type: 'string',
            enum: ['open', 'false_positive', 'third_party_noise', 'accepted_risk'],
          },
          note: { type: 'string', maxLength: 500 },
          suppressedDays: { type: 'integer', minimum: 1, maximum: 90 },
          workerUrl: { type: 'string' },
        },
      },
    },
  ];
}

/**
 * Loads the compiled worker engine bundle lazily.
 * @returns {Promise<McpEngine>}
 */
async function loadDefaultEngine() {
  const engineUrl = new URL('../../dist-worker/engine.mjs', import.meta.url).href;
  const mod = await import(engineUrl);
  return /** @type {McpEngine} */ (mod);
}

/**
 * Formats an MCP tool success payload.
 * @param {unknown} payload
 * @param {boolean} [isError]
 */
function formatToolResult(payload, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

/**
 * Builds a JSON-RPC 2.0 response envelope.
 * @param {string | number | null} id
 * @param {unknown} result
 * @param {JsonRpcError} [error]
 */
function jsonRpcResponse(id, result, error) {
  if (error) {
    return {
      jsonrpc: '2.0',
      id,
      error,
    };
  }
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

/**
 * Creates a stateless MCP request handler bound to injected or default engine/HTTP clients.
 *
 * @param {McpServerOptions} [options]
 */
export function createMcpHandler(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const defaultWorkerUrl =
    options.workerUrl ?? process.env.QAFORGE_WORKER_URL ?? process.env.VITE_WORKER_URL ?? '';
  const defaultApiKey = options.apiKey ?? process.env.QAFORGE_API_KEY ?? '';
  const brandName = options.brandName ?? process.env.QAFORGE_BRAND_NAME ?? 'ShipGage';
  const defaultAllowPrivate = options.defaultAllowPrivateTargets === true;

  /** @type {McpEngine | null} */
  let cachedEngine = options.engine ?? null;

  /** @returns {Promise<McpEngine>} */
  async function getEngine() {
    if (!cachedEngine) {
      cachedEngine = await loadDefaultEngine();
    }
    return cachedEngine;
  }

  /**
   * @param {string} rawUrl
   * @param {boolean} allowLocalhost
   */
  async function resolveSafeHttpUrl(rawUrl, allowLocalhost) {
    const engine = await getEngine();
    const check = engine.validateCrawlTargetUrl(rawUrl, {
      allowLocalhost,
    });
    if (!check.valid) {
      throw new Error(check.reason || 'URL failed SSRF security validation.');
    }
    return { engine, normalizedUrl: check.url.toString() };
  }

  /**
   * Executes one MCP tool call with validation and secret scrubbing.
   * @param {string} name
   * @param {Record<string, unknown>} rawArgs
   */
  async function executeTool(name, rawArgs) {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    const engine = await getEngine();

    try {
      switch (name) {
        case 'qaforge_verify_url': {
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          if (!rawUrl) {
            return formatToolResult({ error: 'Missing required "url" parameter.' }, true);
          }
          const allowPrivate =
            typeof args.allowPrivateTargets === 'boolean'
              ? args.allowPrivateTargets
              : defaultAllowPrivate;
          const { normalizedUrl } = await resolveSafeHttpUrl(rawUrl, allowPrivate);
          const parsedUrl = new URL(normalizedUrl);
          const maxPages =
            typeof args.maxPages === 'number' && Number.isFinite(args.maxPages)
              ? Math.max(1, Math.min(10, Math.floor(args.maxPages)))
              : 5;
          const project = {
            id: `mcp-${Date.now()}`,
            name:
              typeof args.projectName === 'string' && args.projectName.trim()
                ? args.projectName.trim()
                : parsedUrl.hostname,
            baseUrl: normalizedUrl,
            allowedDomains: [parsedUrl.hostname],
            destructiveActionsBlocked: args.allowDestructiveActions !== true,
            createdAt: new Date().toISOString(),
          };
          const run = await engine.runPlaywrightAudit(project, {
            triggerType: 'MANUAL',
            maxPages,
            allowPrivateTargets: allowPrivate,
            recordVideo: false,
            geminiApiKey: process.env.GEMINI_API_KEY,
          });
          const includeSpecs = args.includeSpecs !== false;
          const scrubbed = engine.scrubSecrets({
            runId: run.id,
            status: run.status,
            targetUrl: run.targetUrl,
            pagesCrawledCount: run.pagesCrawledCount ?? 0,
            defectsCount: run.defectsCount ?? 0,
            intermittentWarningsCount: run.intermittentWarningsCount ?? 0,
            coverageIncompleteReason: run.coverageIncompleteReason ?? null,
            coverageGaps: Array.isArray(run.coverageGaps) ? run.coverageGaps : [],
            durationMs: run.durationMs ?? 0,
            defects: Array.isArray(run.defects) ? run.defects : [],
            scripts: includeSpecs && Array.isArray(run.scripts) ? run.scripts : [],
          });
          return formatToolResult(scrubbed, false);
        }

        case 'qaforge_replay_defect': {
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          const selector = typeof args.selector === 'string' ? args.selector.trim() : '';
          const title = typeof args.title === 'string' ? args.title.trim() : '';
          if (!rawUrl || !selector || !title) {
            return formatToolResult(
              { error: 'Missing required parameters: url, selector, title.' },
              true
            );
          }
          const allowPrivate =
            typeof args.allowPrivateTargets === 'boolean'
              ? args.allowPrivateTargets
              : defaultAllowPrivate;
          const { normalizedUrl } = await resolveSafeHttpUrl(rawUrl, allowPrivate);
          const parsedUrl = new URL(normalizedUrl);
          const project = {
            id: `mcp-replay-${Date.now()}`,
            name: parsedUrl.hostname,
            baseUrl: normalizedUrl,
            allowedDomains: [parsedUrl.hostname],
            destructiveActionsBlocked: true,
            createdAt: new Date().toISOString(),
          };
          const reproductionSteps =
            Array.isArray(args.reproductionSteps) && args.reproductionSteps.length > 0
              ? args.reproductionSteps
              : [
                  {
                    id: 'mcp-goto-1',
                    stepNumber: 1,
                    actionType: 'goto',
                    urlBefore: normalizedUrl,
                    urlAfter: normalizedUrl,
                    targetLocator: selector,
                    targetLabel: title,
                    durationMs: 0,
                    success: true,
                  },
                ];
          const defect = {
            id: `mcp-def-${Date.now()}`,
            testRunId: `mcp-run-${Date.now()}`,
            type: typeof args.vector === 'string' ? args.vector : 'Accessibility',
            severity: 'HIGH',
            errorMessage: title,
            failingLocator: selector,
            pageUrl: normalizedUrl,
            replayVerified: true,
            reproductionSteps,
            consoleLogs: [],
            networkEvents: [],
            detectedAt: new Date().toISOString(),
          };
          const replay = await engine.replaySingleDefect(project, defect, {
            allowPrivateTargets: allowPrivate,
          });
          return formatToolResult(engine.scrubSecrets(replay), false);
        }

        case 'qaforge_synthesize_fix': {
          const rawDefect =
            args.defect && typeof args.defect === 'object'
              ? /** @type {Record<string, unknown>} */ (args.defect)
              : null;
          const sourceFiles =
            args.sourceFiles && typeof args.sourceFiles === 'object'
              ? /** @type {Record<string, string>} */ (args.sourceFiles)
              : null;
          if (!rawDefect || !sourceFiles) {
            return formatToolResult(
              { error: 'Missing required defect object or sourceFiles map.' },
              true
            );
          }
          const defect = {
            id: typeof rawDefect.id === 'string' ? rawDefect.id : `mcp-fix-${Date.now()}`,
            type:
              typeof rawDefect.type === 'string'
                ? rawDefect.type
                : typeof rawDefect.vector === 'string'
                  ? rawDefect.vector
                  : 'Accessibility',
            severity: typeof rawDefect.severity === 'string' ? rawDefect.severity : 'MEDIUM',
            errorMessage:
              typeof rawDefect.errorMessage === 'string'
                ? rawDefect.errorMessage
                : typeof rawDefect.title === 'string'
                  ? rawDefect.title
                  : '',
            failingLocator:
              typeof rawDefect.failingLocator === 'string'
                ? rawDefect.failingLocator
                : typeof rawDefect.selector === 'string'
                  ? rawDefect.selector
                  : '',
            pageUrl:
              typeof rawDefect.pageUrl === 'string'
                ? rawDefect.pageUrl
                : typeof rawDefect.url === 'string'
                  ? rawDefect.url
                  : 'https://example.com/',
            ...(rawDefect.visualEvidence ? { visualEvidence: rawDefect.visualEvidence } : {}),
            ...(rawDefect.stackTrace ? { stackTrace: rawDefect.stackTrace } : {}),
            ...(rawDefect.rootCause ? { rootCause: rawDefect.rootCause } : {}),
          };
          const resolvedFrames = Array.isArray(args.resolvedFrames)
            ? args.resolvedFrames
            : undefined;
          const result = await engine.synthesizeFixPatch({
            defect,
            sourceFiles,
            resolvedFrames,
          });
          return formatToolResult(engine.scrubSecrets(result), false);
        }

        case 'qaforge_get_share_report': {
          const token = typeof args.token === 'string' ? args.token.trim() : '';
          const base =
            typeof args.workerUrl === 'string' && args.workerUrl.trim()
              ? args.workerUrl.trim()
              : defaultWorkerUrl;
          if (!token || !base) {
            return formatToolResult(
              { error: 'Both token and workerUrl (or QAFORGE_WORKER_URL) are required.' },
              true
            );
          }
          const { normalizedUrl: safeWorkerBase } = await resolveSafeHttpUrl(
            base,
            defaultAllowPrivate
          );
          const target = `${safeWorkerBase.replace(/\/$/, '')}/api/share/${encodeURIComponent(token)}`;
          const res = await fetchImpl(target, {
            method: 'GET',
            headers: { Accept: 'application/json' },
          });
          const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          if (!res.ok) {
            return formatToolResult(engine.scrubSecrets({ status: res.status, ...data }), true);
          }
          return formatToolResult(engine.scrubSecrets(data), false);
        }

        case 'qaforge_triage_disposition': {
          const projectId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
          const signature = typeof args.signature === 'string' ? args.signature.trim() : '';
          const disposition = typeof args.disposition === 'string' ? args.disposition.trim() : '';
          const base =
            typeof args.workerUrl === 'string' && args.workerUrl.trim()
              ? args.workerUrl.trim()
              : defaultWorkerUrl;
          if (!projectId || !signature || !disposition || !base) {
            return formatToolResult(
              {
                error:
                  'projectId, signature, disposition, and workerUrl (or QAFORGE_WORKER_URL) are required.',
              },
              true
            );
          }
          const { normalizedUrl: safeWorkerBase } = await resolveSafeHttpUrl(
            base,
            defaultAllowPrivate
          );
          const headers = /** @type {Record<string, string>} */ ({
            'Content-Type': 'application/json',
          });
          if (defaultApiKey) {
            headers.Authorization = `Bearer ${defaultApiKey}`;
          }
          const res = await fetchImpl(
            `${safeWorkerBase.replace(/\/$/, '')}/api/defects/disposition`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                projectId,
                signature,
                disposition,
                ...(typeof args.note === 'string' ? { note: args.note } : {}),
                ...(typeof args.suppressedDays === 'number'
                  ? { suppressedDays: args.suppressedDays }
                  : {}),
              }),
            }
          );
          const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          return formatToolResult(engine.scrubSecrets({ status: res.status, ...data }), !res.ok);
        }

        default:
          return formatToolResult({ error: `Unknown tool: ${name}` }, true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return formatToolResult(engine.scrubSecrets({ error: msg }), true);
    }
  }

  /**
   * Processes one parsed JSON-RPC message.
   * Returns `null` for notifications (requests without `id`).
   *
   * @param {unknown} message
   * @returns {Promise<Record<string, unknown> | null>}
   */
  async function handleJsonRpcMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return jsonRpcResponse(null, undefined, {
        code: -32600,
        message: 'Invalid JSON-RPC request object.',
      });
    }

    const req = /** @type {JsonRpcRequest} */ (message);
    const hasId = req.id !== undefined;
    const id = hasId ? (req.id ?? null) : null;

    if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
      return jsonRpcResponse(id, undefined, {
        code: -32600,
        message: 'Request must specify jsonrpc "2.0" and string method.',
      });
    }

    // Notifications produce no response payload per JSON-RPC 2.0 / MCP spec
    if (!hasId) {
      return null;
    }

    switch (req.method) {
      case 'initialize': {
        const clientProto =
          req.params && typeof req.params.protocolVersion === 'string'
            ? req.params.protocolVersion
            : PROTOCOL_VERSION;
        const serverSlug = brandName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        return jsonRpcResponse(id, {
          protocolVersion: clientProto || PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: `${serverSlug}-mcp`,
            version: SERVER_VERSION,
          },
        });
      }

      case 'ping':
        return jsonRpcResponse(id, {});

      case 'tools/list':
        return jsonRpcResponse(id, {
          tools: getMcpToolDefinitions(brandName),
        });

      case 'tools/call': {
        const params = req.params && typeof req.params === 'object' ? req.params : {};
        const toolName = typeof params.name === 'string' ? params.name : '';
        if (!toolName) {
          return jsonRpcResponse(id, undefined, {
            code: -32602,
            message: 'Missing params.name in tools/call.',
          });
        }
        const toolArgs =
          params.arguments && typeof params.arguments === 'object'
            ? /** @type {Record<string, unknown>} */ (params.arguments)
            : {};
        const result = await executeTool(toolName, toolArgs);
        return jsonRpcResponse(id, result);
      }

      default:
        return jsonRpcResponse(id, undefined, {
          code: -32601,
          message: `Method not found: ${req.method}`,
        });
    }
  }

  return {
    handleJsonRpcMessage,
    executeTool,
  };
}

/**
 * Attaches newline-delimited JSON-RPC stdio transport to `stdin` / `stdout`.
 * Logs diagnostics strictly to `stderr`.
 *
 * @param {McpServerOptions & {
 *   stdin?: NodeJS.ReadableStream;
 *   stdout?: NodeJS.WritableStream;
 *   stderr?: NodeJS.WritableStream;
 * }} [options]
 */
export function startMcpStdioServer(options = {}) {
  const stdin = options.stdin ?? process.stdin;
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const handler = createMcpHandler(options);

  let buffer = '';
  /** @type {Promise<void>} */
  let queue = Promise.resolve();

  const processLine = (/** @type {string} */ rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    queue = queue.then(async () => {
      try {
        const parsed = JSON.parse(line);
        const response = await handler.handleJsonRpcMessage(parsed);
        if (response) {
          stdout.write(`${JSON.stringify(response)}\n`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Parse error';
        stdout.write(
          `${JSON.stringify(
            jsonRpcResponse(null, undefined, {
              code: -32700,
              message: `Parse error: ${msg}`,
            })
          )}\n`
        );
      }
    });
  };

  stdin.setEncoding?.('utf8');
  stdin.on('data', (chunk) => {
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      processLine(line);
      idx = buffer.indexOf('\n');
    }
  });

  stdin.on('end', () => {
    if (buffer.trim()) {
      processLine(buffer);
      buffer = '';
    }
  });

  const brandSlug = (options.brandName || 'ShipGage')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  stderr.write(`[${brandSlug || 'shipgage'}-mcp] stdio server ready\n`);

  return {
    handler,
    flush: () => queue,
  };
}

/**
 * Formats runtime/network/browser errors concisely for interactive CLI users.
 *
 * @param {unknown} err
 * @param {boolean} [verbose]
 * @returns {string}
 */
export function formatCliError(err, verbose = false) {
  const message = err instanceof Error ? err.message : String(err);
  if (
    message.includes("Executable doesn't exist") ||
    message.includes('Please run the following command to download new browsers')
  ) {
    return '[shipgage] Playwright Chromium binary is not installed. Run: npx playwright install chromium';
  }
  if (message.includes('ERR_NAME_NOT_RESOLVED')) {
    return '[shipgage] DNS lookup failed (ERR_NAME_NOT_RESOLVED). Check that the target URL domain exists and is reachable.';
  }
  if (message.includes('ERR_CONNECTION_REFUSED') || message.includes('ECONNREFUSED')) {
    return '[shipgage] Connection refused by target URL. Verify the local dev or staging server is running.';
  }
  if (
    (err instanceof Error && err.name === 'TimeoutError') ||
    /Timeout \d+ms exceeded/i.test(message)
  ) {
    return '[shipgage] Timed out waiting for target URL to load. Verify responsiveness or re-run with --verbose.';
  }
  if (verbose && err instanceof Error && err.stack) {
    return `[shipgage error] ${err.stack}`;
  }
  return `[shipgage error] ${message}`;
}
