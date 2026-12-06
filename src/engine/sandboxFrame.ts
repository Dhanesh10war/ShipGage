import type { A11yNode, ConsoleEvent, NetworkEvent, SnapshotFrame, StorageState } from '../types';
import { buildStorageInjectionScript } from './authInjector';

export interface TelemetryBridge {
  consoleEvents: ConsoleEvent[];
  networkEvents: NetworkEvent[];
  lastMutationAt: number;
  mutationCount: number;
}

export interface FrameHandle {
  iframe: HTMLIFrameElement;
  doc: Document;
  win: Window;
  telemetry: TelemetryBridge;
  cleanup: () => void;
}

export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function hashDomText(doc: Document): string {
  const html = doc.body?.innerHTML ?? '';
  const url = doc.location?.href ?? '';
  const combined = `${url}::${html}`;
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    h ^= combined.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function summarizeDom(doc: Document): string {
  const title = doc.title || 'Untitled';
  const textLen = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim().length;
  const interactiveCount = doc.querySelectorAll('button, a[href], input, select, textarea').length;
  return `${title} | ${interactiveCount} interactive nodes | ${textLen} chars`;
}

export function buildInjectedHtml(rawHtml: string, storageState: StorageState): string {
  const storageScript = buildStorageInjectionScript(storageState);
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self';" />`;
  const hookScript = `
    ${cspMeta}
    <script>
      (function () {
        ${storageScript}
        window.__qaforge = {
          consoleEvents: [],
          networkEvents: [],
          lastMutationAt: Date.now(),
          mutationCount: 0
        };
        if (typeof MutationObserver !== 'undefined') {
          var qaObserver = new MutationObserver(function () {
            window.__qaforge.lastMutationAt = Date.now();
            window.__qaforge.mutationCount += 1;
          });
          document.addEventListener('DOMContentLoaded', function () {
            if (document.body) {
              qaObserver.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                characterData: true
              });
            }
          });
        }
        var origErr = console.error;
        console.error = function () {
          var msg = Array.prototype.slice.call(arguments).map(String).join(' ');
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: msg,
            stack: new Error(msg).stack,
            source: location.href,
            timestamp: new Date().toISOString()
          });
          return origErr.apply(console, arguments);
        };
        window.addEventListener('error', function (e) {
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: e.message || String(e.error || 'Uncaught Error'),
            stack: (e.error && e.error.stack) || (e.filename + ':' + e.lineno + ':' + e.colno),
            source: e.filename || location.href,
            timestamp: new Date().toISOString()
          });
        });
        window.addEventListener('unhandledrejection', function (e) {
          var reason = e.reason;
          window.__qaforge.consoleEvents.push({
            level: 'error',
            message: (reason && reason.message) || String(reason || 'Unhandled Promise Rejection'),
            stack: reason && reason.stack,
            source: location.href,
            timestamp: new Date().toISOString()
          });
        });
        var nativeFetch = window.fetch;
        if (typeof nativeFetch === 'function') {
          window.fetch = function (input, init) {
            var started = Date.now();
            var url = typeof input === 'string' ? input : (input && input.url) || '';
            var method = (init && init.method) || 'GET';
            var payload = init && init.body ? String(init.body) : undefined;
            return nativeFetch.apply(window, arguments).then(function (res) {
              var clone = res.clone();
              return clone.text().catch(function () { return ''; }).then(function (bodyText) {
                window.__qaforge.networkEvents.push({
                  url: url,
                  method: method,
                  status: res.status,
                  requestPayload: payload,
                  responseBody: bodyText.slice(0, 600),
                  durationMs: Date.now() - started,
                  timestamp: new Date().toISOString()
                });
                return res;
              });
            });
          };
        }
      })();
    </script>
  `;

  if (rawHtml.includes('<head>')) {
    return rawHtml.replace('<head>', `<head>\n${hookScript}`);
  }
  return `${hookScript}\n${rawHtml}`;
}

export async function mountIsolatedFrame(
  html: string,
  storageState: StorageState
): Promise<FrameHandle> {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '390px';
  iframe.style.height = '844px';
  iframe.style.visibility = 'hidden';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');

  const loaded = new Promise<void>((resolve) => {
    iframe.onload = () => resolve();
  });

  iframe.srcdoc = buildInjectedHtml(html, storageState);
  document.body.appendChild(iframe);
  await loaded;
  await waitMs(30);

  const doc = iframe.contentDocument!;
  const win = iframe.contentWindow!;
  const bridge = (win as unknown as { __qaforge?: TelemetryBridge }).__qaforge ?? {
    consoleEvents: [],
    networkEvents: [],
    lastMutationAt: Date.now(),
    mutationCount: 0,
  };

  const appFetch = win.fetch?.bind(win);
  if (typeof appFetch === 'function') {
    win.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const started = Date.now();
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      const method = init?.method || 'GET';
      const payload = init?.body ? String(init.body) : undefined;
      return appFetch(input, init).then(async (res) => {
        let bodyText: string;
        try {
          bodyText = await res.clone().text();
        } catch {
          bodyText = '';
        }
        bridge.networkEvents.push({
          url,
          method,
          status: res.status,
          requestPayload: payload,
          responseBody: bodyText.slice(0, 600),
          durationMs: Date.now() - started,
          timestamp: new Date().toISOString(),
        });
        return res;
      });
    };
  }

  return {
    iframe,
    doc,
    win,
    telemetry: bridge,
    cleanup: () => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    },
  };
}

export function captureSandboxSnapshot(
  frame: FrameHandle,
  stepIndex: number,
  displayUrl: string,
  highlightedNode?: A11yNode,
  secondaryBox?: A11yNode['boundingBox']
): SnapshotFrame {
  return {
    stepIndex,
    title: frame.doc.title || 'Target Page',
    url: displayUrl,
    viewport: { width: 390, height: 844 },
    domSignature: hashDomText(frame.doc),
    domSummary: summarizeDom(frame.doc),
    htmlPreview: frame.doc.body?.innerHTML?.slice(0, 2400) || '',
    highlightedBox: highlightedNode?.boundingBox,
    secondaryBox,
    consoleEvents: [...frame.telemetry.consoleEvents],
    networkEvents: [...frame.telemetry.networkEvents],
    capturedAt: new Date().toISOString(),
  };
}

export function findElementForNode(doc: Document, node: A11yNode): Element | null {
  if (node.id && !node.id.startsWith('a11y-')) {
    const byId = doc.getElementById(node.id);
    if (byId) return byId;
  }
  const candidates = Array.from(doc.querySelectorAll(node.tagName));
  return (
    candidates.find((el) => {
      const txt = el.textContent?.replace(/\s+/g, ' ').trim();
      const label = el.getAttribute('aria-label')?.trim() || el.getAttribute('placeholder')?.trim();
      return txt === node.name || label === node.name;
    }) ??
    candidates[0] ??
    null
  );
}
