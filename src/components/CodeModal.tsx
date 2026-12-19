import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileCode2,
  Play,
  RotateCcw,
  Sliders,
  Undo2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { verifyPlaywrightSpecRemotely } from '../engine/remoteWorkerClient';
import { synthesizePlaywrightScript, type SynthesizeOptions } from '../engine/scriptSynthesizer';
import { trackProductEvent } from '../engine/telemetryEvents';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import type { DetectedDefect, PlaywrightScript, Project } from '../types';

interface CodeModalProps {
  script: PlaywrightScript | null;
  defect?: DetectedDefect | null;
  project?: Project;
  playwrightBridgeAvailable?: boolean;
  onSaveEditedScript?: (updated: PlaywrightScript) => void;
  onVerifiedSpec?: (scriptId: string, passed: boolean) => void;
  onClose: () => void;
}

const TOKEN_REGEX =
  /(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:import|from|export|const|let|async|await|return|if|new|true|false|test|expect)\b|\.(?:goto|getByRole|getByLabel|getByPlaceholder|locator|fill|selectOption|click|waitForTimeout|on|toEqual|toHaveURL|toBeVisible|toBeGreaterThan)\b)/gm;

function highlightLine(line: string): JSX.Element {
  const parts: Array<string | JSX.Element> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_REGEX.lastIndex = 0;

  while ((match = TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls: string;
    if (token.startsWith('//')) {
      cls = 'text-slate-500 italic';
    } else if (token.startsWith('"') || token.startsWith("'")) {
      cls = 'text-emerald-300';
    } else if (token.startsWith('.')) {
      cls = 'text-sky-300';
    } else if (token === 'test' || token === 'expect') {
      cls = 'text-amber-300 font-semibold';
    } else {
      cls = 'text-cyan-200 font-medium';
    }
    parts.push(
      <span key={`${match.index}-${token}`} className={cls}>
        {token}
      </span>
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return <>{parts}</>;
}

export function CodeModal({
  script,
  defect,
  project,
  playwrightBridgeAvailable = false,
  onSaveEditedScript,
  onVerifiedSpec,
  onClose,
}: CodeModalProps) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draftCode, setDraftCode] = useState(script?.codeContent ?? '');
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [showControls, setShowControls] = useState(false);
  const [synthOpts, setSynthOpts] = useState<SynthesizeOptions>({
    includeInputSteps: true,
    includeConsoleAssertion: defect?.type === 'Console',
    includeNetworkAssertion: defect?.type === 'Network500',
    includeLayoutAssertion: defect?.type === 'VisualOverlap',
    includeLocatorComments: false,
  });
  const [verifying, setVerifying] = useState(false);
  const [verifyOutcome, setVerifyOutcome] = useState<{
    passed: boolean;
    summary: string;
    output?: string;
    durationMs?: number;
  } | null>(null);
  const dialogRef = useModalAccessibility(Boolean(script), onClose);

  if (!script) return null;

  const activeCode = draftCode;
  const lines = activeCode.split('\n');
  const canVerifyRemotely = Boolean(playwrightBridgeAvailable || project?.remoteWorkerUrl?.trim());

  const commitDraftChange = (nextCode: string, saveToRun = false) => {
    setUndoStack((prev) => [...prev.slice(-15), activeCode]);
    setDraftCode(nextCode);
    if (saveToRun && onSaveEditedScript) {
      onSaveEditedScript({ ...script, codeContent: nextCode });
      trackProductEvent('spec_edited', { fileName: script.fileName });
    }
  };

  const handleRegenerate = (nextOpts: SynthesizeOptions) => {
    setSynthOpts(nextOpts);
    if (!defect || !project) return;
    const regenerated = synthesizePlaywrightScript(defect, project, nextOpts);
    commitDraftChange(regenerated.codeContent, true);
    trackProductEvent('spec_regenerated', { fileName: regenerated.fileName });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevCode = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setDraftCode(prevCode);
    onSaveEditedScript?.({ ...script, codeContent: prevCode });
  };

  const handleResetOriginal = () => {
    if (!defect || !project) return;
    const base = synthesizePlaywrightScript(defect, project);
    setSynthOpts({
      includeInputSteps: true,
      includeConsoleAssertion: defect.type === 'Console',
      includeNetworkAssertion: defect.type === 'Network500',
      includeLayoutAssertion: defect.type === 'VisualOverlap',
      includeLocatorComments: false,
    });
    commitDraftChange(base.codeContent, true);
  };

  const handleVerifyLive = async () => {
    setVerifying(true);
    setVerifyOutcome(null);
    try {
      const res = await verifyPlaywrightSpecRemotely({
        fileName: script.fileName,
        codeContent: activeCode,
        playwrightBridgeAvailable,
        remoteWorkerUrl: project?.remoteWorkerUrl,
      });
      setVerifyOutcome(res);
      onVerifiedSpec?.(script.id, res.passed);
      trackProductEvent('spec_verified', {
        fileName: script.fileName,
        passed: res.passed,
      });
    } catch (err) {
      setVerifyOutcome({
        passed: false,
        summary: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeCode);
      setCopied(true);
      trackProductEvent('spec_exported', { method: 'copy', fileName: script.fileName });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleDownload = () => {
    const blob = new Blob([activeCode], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = script.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    trackProductEvent('spec_exported', { method: 'download', fileName: script.fileName });
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="code-modal-title"
    >
      <div className="modal-panel-enter panel-surface flex w-full max-w-4xl flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-4 w-4 text-forge-accent" />
            <div>
              <h2 id="code-modal-title" className="text-sm font-semibold text-forge-ink">
                {script.fileName}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-forge-muted">{script.scriptTitle}</p>
                {(script.healedToLocator || defect?.healedToLocator) && (
                  <span className="inline-flex items-center gap-1 rounded-[3px] border border-amber-700/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                    <Wrench className="h-3 w-3" />
                    Selector Healed
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsEditing((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            >
              {isEditing ? <Eye className="h-3.5 w-3.5" /> : <Edit3 className="h-3.5 w-3.5" />}
              <span>{isEditing ? 'Preview' : 'Edit Script'}</span>
            </button>

            {defect && project && (
              <button
                type="button"
                onClick={() => setShowControls((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
              >
                <Sliders className="h-3.5 w-3.5" />
                <span>Controls</span>
              </button>
            )}

            {undoStack.length > 0 && (
              <button
                type="button"
                onClick={handleUndo}
                className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>Undo</span>
              </button>
            )}

            {canVerifyRemotely && (
              <button
                type="button"
                onClick={handleVerifyLive}
                disabled={verifying}
                className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-emerald-700/40 bg-emerald-500/15 px-2.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/25 disabled:opacity-50 dark:text-emerald-300"
              >
                <Play className="h-3 w-3 fill-current" />
                <span>{verifying ? 'Verifying...' : 'Verify Live'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-forge-border bg-forge-elevated px-2.5 text-xs font-medium text-forge-ink transition hover:border-forge-accent"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copied!' : 'Copy Code'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="btn-press inline-flex h-8 items-center gap-1.5 rounded-[4px] bg-forge-accent px-3 text-xs font-semibold text-white hover:brightness-110"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download .spec.ts</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close code modal"
              className="rounded-[3px] p-1.5 text-forge-muted transition hover:bg-forge-elevated hover:text-forge-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {showControls && defect && project && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border bg-forge-bg px-5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.includeInputSteps ?? true}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, includeInputSteps: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>Include form inputs</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.includeConsoleAssertion ?? false}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, includeConsoleAssertion: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>Assert 0 console errors</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.includeNetworkAssertion ?? false}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, includeNetworkAssertion: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>Assert 0 HTTP 4xx/5xx</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.includeLocatorComments ?? false}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, includeLocatorComments: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>Semantic rationale comments</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.includeSelfHealingHelper ?? false}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, includeSelfHealingHelper: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>Self-healing fallback helper</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-forge-ink">
                <input
                  type="checkbox"
                  checked={synthOpts.useTestSteps ?? false}
                  onChange={(e) =>
                    handleRegenerate({ ...synthOpts, useTestSteps: e.target.checked })
                  }
                  className="rounded border-forge-border accent-sky-600"
                />
                <span>test.step() structure</span>
              </label>
            </div>
            <button
              type="button"
              onClick={handleResetOriginal}
              className="inline-flex items-center gap-1 text-forge-muted hover:text-forge-ink"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
        )}

        {verifyOutcome && (
          <div
            className={`border-b px-5 py-2.5 text-xs ${
              verifyOutcome.passed
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2 font-medium">
              <span className="inline-flex items-center gap-1.5">
                {verifyOutcome.passed ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <XCircle className="h-4 w-4" />
                )}
                {verifyOutcome.summary}
              </span>
              {typeof verifyOutcome.durationMs === 'number' && (
                <span className="tabular-metrics font-mono">
                  {(verifyOutcome.durationMs / 1000).toFixed(2)}s
                </span>
              )}
            </div>
            {verifyOutcome.output && (
              <pre className="mt-2 max-h-24 overflow-auto rounded bg-black/40 p-2 font-mono text-[11px] text-slate-200">
                {verifyOutcome.output}
              </pre>
            )}
          </div>
        )}

        <div className="code-surface max-h-[65vh] overflow-auto">
          {isEditing ? (
            <textarea
              aria-label="Editable Playwright script source"
              value={activeCode}
              onChange={(e) => commitDraftChange(e.target.value, true)}
              spellCheck={false}
              className="h-[55vh] w-full resize-none bg-transparent p-4 font-mono text-xs leading-6 text-slate-100 outline-none"
            />
          ) : (
            <pre className="p-4 font-mono text-xs leading-6 text-slate-200">
              {lines.map((line, i) => (
                <div key={i} className="table-row">
                  <span className="table-cell select-none pr-4 text-right text-slate-500">
                    {i + 1}
                  </span>
                  <span className="table-cell whitespace-pre">{highlightLine(line)}</span>
                </div>
              ))}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
