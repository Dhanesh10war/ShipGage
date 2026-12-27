import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyPillProps {
  text: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
}

export function CopyPill({ text, label = 'Copy', ariaLabel, className = '' }: CopyPillProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel || `${label} to clipboard`}
      className={`btn-press inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[3px] border border-forge-border bg-forge-elevated px-2.5 font-mono text-[11px] font-medium text-forge-ink hover:border-forge-accent/70 ${className}`}
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3 text-forge-muted" aria-hidden="true" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}
