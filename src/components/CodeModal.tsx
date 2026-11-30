import { useState } from 'react';
import { Check, Copy, Download, FileCode2, X } from 'lucide-react';
import type { PlaywrightScript } from '../types';

interface CodeModalProps {
  script: PlaywrightScript | null;
  onClose: () => void;
}

function highlightLine(line: string): JSX.Element {
  const trimmed = line.trim();
  if (trimmed.startsWith('//')) {
    return <span className="text-slate-500 italic">{line}</span>;
  }

  const keywordRegex = /\b(import|from|export|const|let|async|await|return|if|new|true|false)\b/g;
  const parts: Array<string | JSX.Element> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = keywordRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    parts.push(
      <span key={`${match.index}-${match[0]}`} className="text-violet-400 font-medium">
        {match[0]}
      </span>
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return <>{parts}</>;
}

export function CodeModal({ script, onClose }: CodeModalProps) {
  const [copied, setCopied] = useState(false);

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
