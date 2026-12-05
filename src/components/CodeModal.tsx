import { useState } from 'react';
import { Check, Copy, Download, FileCode2, X } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';
import type { PlaywrightScript } from '../types';

interface CodeModalProps {
  script: PlaywrightScript | null;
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
      cls = 'text-violet-400 font-medium';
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

export function CodeModal({ script, onClose }: CodeModalProps) {
  const [copied, setCopied] = useState(false);
  const dialogRef = useModalAccessibility(Boolean(script), onClose);

  if (!script) return null;

  const lines = script.codeContent.split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(script.codeContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleDownload = () => {
    const blob = new Blob([script.codeContent], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = script.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="code-modal-title"
    >
      <div className="panel-surface flex w-full max-w-3xl flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-forge-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="h-4 w-4 text-violet-400" />
            <div>
              <h2 id="code-modal-title" className="text-sm font-semibold text-white">
                {script.fileName}
              </h2>
              <p className="text-xs text-slate-400">{script.scriptTitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-forge-border bg-forge-elevated px-3 text-xs font-medium text-slate-200 transition hover:text-white"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copied!' : 'Copy Code'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download .spec.ts</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close code exporter"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-forge-elevated hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[70vh] overflow-auto bg-[#060910] p-4 font-mono text-xs leading-6">
          {lines.map((line, idx) => (
            <div key={idx} className="flex gap-4">
              <span className="w-7 select-none text-right text-slate-600">{idx + 1}</span>
              <pre className="whitespace-pre text-slate-200">{highlightLine(line)}</pre>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
