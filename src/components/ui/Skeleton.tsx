import type { ReactNode } from 'react';

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-[2px] bg-forge-elevated motion-reduce:animate-none ${className}`}
    />
  );
}

interface EmptyStateProps {
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="panel-inset flex flex-col items-center justify-center border-dashed px-6 py-10 text-center">
      <p className="text-sm font-semibold text-forge-ink">{title}</p>
      <p className="mt-1.5 max-w-md text-xs leading-relaxed text-forge-muted">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
