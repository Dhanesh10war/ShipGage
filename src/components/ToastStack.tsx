import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastNotice {
  id: string;
  tone: 'success' | 'info' | 'error';
  title: string;
  detail?: string;
}

interface ToastStackProps {
  toasts: ToastNotice[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed bottom-4 left-4 z-50 flex w-full max-w-xs flex-col gap-2 lg:bottom-16 lg:w-[200px]"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'success' ? CheckCircle2 : toast.tone === 'error' ? AlertCircle : Info;
        const toneBorder =
          toast.tone === 'success'
            ? 'border-emerald-500/35'
            : toast.tone === 'error'
              ? 'border-rose-500/40'
              : 'border-sky-500/35';
        const iconColor =
          toast.tone === 'success'
            ? 'text-emerald-500'
            : toast.tone === 'error'
              ? 'text-rose-500'
              : 'text-sky-500';

        return (
          <div
            key={toast.id}
            role="status"
            className={`modal-panel-enter panel-surface pointer-events-auto flex items-start gap-2.5 border p-3 ${toneBorder}`}
          >
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-forge-ink">{toast.title}</p>
              {toast.detail && (
                <p className="mt-0.5 truncate text-[11px] text-forge-muted">{toast.detail}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="btn-press rounded p-0.5 text-forge-muted hover:bg-forge-elevated hover:text-forge-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
