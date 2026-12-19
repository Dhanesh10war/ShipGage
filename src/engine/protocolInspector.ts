import type { ActionStep, CoverageGap, ProtocolDefectDetails, SnapshotFrame } from '../types';
import type { CandidateDefect } from './defectDetector';
import { scrubSecrets } from './urlSecurity';

export const MAX_PROTOCOL_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB hard guard against OOM

export interface ProtocolInspectionInput {
  url: string;
  method: string;
  status: number;
  contentType?: string;
  requestPayload?: string;
  responseBodyText?: string;
  responseBodyBytes?: number;
  pageUrl: string;
  failingLocator?: string;
  reproductionSteps?: ActionStep[];
  snapshots?: SnapshotFrame[];
}

export interface ProtocolInspectionResult {
  candidates: CandidateDefect[];
  skippedGap?: CoverageGap;
}

function isGraphQlRequest(input: ProtocolInspectionInput): {
  isGraphQl: boolean;
  operationName?: string;
} {
  const ct = (input.contentType || '').toLowerCase();
  const isGraphQlCt =
    ct.includes('application/graphql-response+json') || ct.includes('application/graphql+json');
  let operationName: string | undefined;
  let hasGraphQlBodyShape = false;

  if (input.requestPayload) {
    try {
      const parsed = JSON.parse(input.requestPayload) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (typeof parsed.operationName === 'string') {
          operationName = parsed.operationName;
        }
        if (
          typeof parsed.query === 'string' ||
          typeof parsed.operationName === 'string' ||
          (parsed.extensions &&
            typeof parsed.extensions === 'object' &&
            'persistedQuery' in (parsed.extensions as Record<string, unknown>))
        ) {
          hasGraphQlBodyShape = true;
        }
      }
    } catch {
      // ignore non-JSON request body
    }
  }

  return {
    isGraphQl: isGraphQlCt || hasGraphQlBodyShape || /\/graphql(?:\b|[?/])/i.test(input.url),
    operationName,
  };
}

function extractTrpcProcedures(urlStr: string): string[] {
  try {
    const parsed = new URL(urlStr, 'http://localhost');
    const match = parsed.pathname.match(/\/trpc\/(.+)$/);
    if (!match) return [];
    return match[1]
      .split(',')
      .map((p) => decodeURIComponent(p.trim()))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readTrpcErrorInfo(errObj: Record<string, unknown>): {
  message: string;
  code?: string;
} {
  // v11 superjson envelope: { json: { message, data: { code } } }
  const jsonWrap =
    errObj.json && typeof errObj.json === 'object'
      ? (errObj.json as Record<string, unknown>)
      : errObj;
  const dataObj =
    jsonWrap.data && typeof jsonWrap.data === 'object'
      ? (jsonWrap.data as Record<string, unknown>)
      : undefined;
  const msg =
    typeof jsonWrap.message === 'string'
      ? jsonWrap.message
      : typeof errObj.message === 'string'
        ? errObj.message
        : 'tRPC procedure failed inside 2xx response';
  const code = typeof dataObj?.code === 'string' ? dataObj.code : undefined;
  return { message: msg, code };
}

/**
 * Inspects HTTP 2xx JSON responses for soft failures masked inside GraphQL `errors[]` or
 * tRPC (v10/v11) single/batched error envelopes. Never parses bodies above 2 MiB and scrubs
 * sensitive fields before persistence.
 */
export function inspectProtocolResponse(input: ProtocolInspectionInput): ProtocolInspectionResult {
  if (input.status < 200 || input.status >= 300) {
    return { candidates: [] };
  }

  const ct = (input.contentType || '').toLowerCase();
  const declaredBytes =
    input.responseBodyBytes ??
    (input.responseBodyText ? Buffer.byteLength(input.responseBodyText, 'utf8') : 0);

  if (declaredBytes > MAX_PROTOCOL_BODY_BYTES) {
    return {
      candidates: [],
      skippedGap: {
        type: 'protocol_body_skipped',
        frameUrl: input.url,
        reason: `Skipped protocol body (${declaredBytes} bytes > ${MAX_PROTOCOL_BODY_BYTES} byte limit) to prevent OOM.`,
        ts: new Date().toISOString(),
      },
    };
  }

  const text = input.responseBodyText?.trim();
  if (!text) return { candidates: [] };

  const gqlMeta = isGraphQlRequest(input);
  const trpcProcs = extractTrpcProcedures(input.url);
  const looksJson = ct.includes('json') || text.startsWith('{') || text.startsWith('[');
  if (!looksJson && !gqlMeta.isGraphQl && trpcProcs.length === 0) {
    return { candidates: [] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { candidates: [] };
  }

  const scrubbedReq = input.requestPayload
    ? String(scrubSecrets(input.requestPayload)).slice(0, 600)
    : undefined;
  const scrubbedUrl = String(scrubSecrets(input.url));
  const locator = input.failingLocator || 'page.goto';
  const steps = [...(input.reproductionSteps ?? [])];
  const snaps = [...(input.snapshots ?? [])];
  const candidates: CandidateDefect[] = [];

  // 1. tRPC batched array or single error item detection (v10 + v11)
  if (
    trpcProcs.length > 0 ||
    (Array.isArray(parsed) &&
      parsed.some((x) => x && typeof x === 'object' && ('error' in x || 'result' in x)))
  ) {
    const items = Array.isArray(parsed) ? parsed : [parsed];
    items.forEach((item, index) => {
      if (!item || typeof item !== 'object' || !('error' in item)) return;
      const errRaw = (item as { error?: unknown }).error;
      if (!errRaw || typeof errRaw !== 'object') return;
      const { message, code } = readTrpcErrorInfo(errRaw as Record<string, unknown>);
      const procName = trpcProcs[index] || trpcProcs[0] || `trpc.procedure[${index}]`;
      const details: ProtocolDefectDetails = {
        protocol: 'trpc',
        classification: 'trpc_procedure_error',
        procedurePath: procName,
        errorCode: code,
      };
      const scrubbedBody = JSON.stringify(scrubSecrets(item)).slice(0, 600);
      candidates.push({
        signature: `ProtocolError:trpc:${procName}:${code || 'ERR'}:${message}`,
        type: 'ProtocolError',
        severity: code === 'INTERNAL_SERVER_ERROR' ? 'CRITICAL' : 'HIGH',
        errorMessage: `tRPC ${procName} error${code ? ` (${code})` : ''}: ${String(scrubSecrets(message))}`,
        pageUrl: input.pageUrl,
        failingLocator: locator,
        httpStatus: input.status,
        endpointUrl: scrubbedUrl,
        requestPayload: scrubbedReq,
        responseBody: scrubbedBody,
        protocolDetails: details,
        stackTrace: `tRPC batch item #${index} (${procName}) failed inside HTTP ${input.status}: ${scrubbedBody}`,
        reproductionSteps: steps,
        snapshots: snaps,
      });
    });
    return { candidates };
  }

  // 2. GraphQL 2xx errors[] detection: distinguish data === null vs partial data
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as { errors?: unknown[] }).errors) &&
    (parsed as { errors: unknown[] }).errors.length > 0 &&
    (gqlMeta.isGraphQl || 'data' in (parsed as Record<string, unknown>))
  ) {
    const obj = parsed as { data?: unknown; errors: Array<Record<string, unknown>> };
    const isTotalFailure = obj.data === null || obj.data === undefined;
    const classification: ProtocolDefectDetails['classification'] = isTotalFailure
      ? 'graphql_total_failure'
      : 'graphql_partial_data';

    const firstErr = obj.errors[0] || {};
    const firstMsg = String(
      scrubSecrets(typeof firstErr.message === 'string' ? firstErr.message : 'GraphQL error')
    );
    const paths = obj.errors
      .map((e) => (Array.isArray(e.path) ? (e.path as Array<string | number>) : null))
      .filter((p): p is Array<string | number> => p !== null);
    const firstCode =
      firstErr.extensions &&
      typeof firstErr.extensions === 'object' &&
      typeof (firstErr.extensions as Record<string, unknown>).code === 'string'
        ? ((firstErr.extensions as Record<string, unknown>).code as string)
        : undefined;

    const details: ProtocolDefectDetails = {
      protocol: 'graphql',
      classification,
      operationName: gqlMeta.operationName,
      errorCode: firstCode,
      paths,
    };
    const scrubbedBody = JSON.stringify(scrubSecrets(parsed)).slice(0, 600);
    const opLabel = gqlMeta.operationName || scrubbedUrl;

    candidates.push({
      signature: `ProtocolError:graphql:${opLabel}:${classification}:${firstCode || firstMsg}`,
      type: 'ProtocolError',
      severity: isTotalFailure ? 'CRITICAL' : 'HIGH',
      errorMessage: `GraphQL ${isTotalFailure ? 'total failure' : 'partial error'} in ${opLabel}${firstCode ? ` [${firstCode}]` : ''}: ${firstMsg}`,
      pageUrl: input.pageUrl,
      failingLocator: locator,
      httpStatus: input.status,
      endpointUrl: scrubbedUrl,
      requestPayload: scrubbedReq,
      responseBody: scrubbedBody,
      protocolDetails: details,
      stackTrace: `GraphQL ${classification} (${obj.errors.length} error(s)) paths=${JSON.stringify(paths)}`,
      reproductionSteps: steps,
      snapshots: snaps,
    });
  }

  return { candidates };
}
