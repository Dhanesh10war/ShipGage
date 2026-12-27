import { CopyPill } from './CopyPill';

interface CodeBlockProps {
  code: string;
  language?: string;
  title?: string;
  showLineNumbers?: boolean;
  className?: string;
}

function classifyLineTone(line: string, language: string): string {
  const trimmed = line.trim();
  if (!trimmed) return 'text-slate-300';
  if (language === 'diff') {
    if (line.startsWith('+') && !line.startsWith('+++'))
      return 'bg-emerald-500/10 text-emerald-300';
    if (line.startsWith('-') && !line.startsWith('---')) return 'bg-rose-500/10 text-rose-300';
    if (line.startsWith('@@')) return 'text-sky-300';
  }
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return 'text-slate-400';
  }
  if (
    /^(import|export|async|const|return|name:|on:|jobs:|runs-on:|steps:|uses:|run:)\b/.test(trimmed)
  ) {
    return 'text-sky-300';
  }
  return 'text-slate-200';
}

export function CodeBlock({
  code,
  language = 'bash',
  title,
  showLineNumbers = true,
  className = '',
}: CodeBlockProps) {
  const lines = code.replace(/\n$/, '').split('\n');

  return (
    <div className={`overflow-hidden rounded-[3px] border border-forge-border ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-forge-border bg-forge-elevated px-3 py-2">
        <div className="flex items-center gap-2 font-mono text-[11px] text-forge-muted">
          <span className="rounded-[2px] border border-forge-border bg-forge-bg px-1.5 py-0.5 text-[10px] uppercase text-forge-accent">
            {language}
          </span>
          {title && <span className="truncate text-forge-ink">{title}</span>}
        </div>
        <CopyPill text={code} ariaLabel={`Copy ${title || language} snippet`} />
      </div>

      <pre className="code-surface overflow-x-auto p-3 font-mono text-[12px] leading-relaxed">
        <code className="block min-w-full">
          {lines.map((line, idx) => (
            <div
              key={`${idx}-${line.slice(0, 12)}`}
              className={`flex px-1 ${classifyLineTone(line, language)}`}
            >
              {showLineNumbers && (
                <span
                  aria-hidden="true"
                  className="tabular-metrics mr-4 inline-block w-6 shrink-0 select-none text-right text-slate-500"
                >
                  {idx + 1}
                </span>
              )}
              <span className="whitespace-pre">{line || ' '}</span>
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}
