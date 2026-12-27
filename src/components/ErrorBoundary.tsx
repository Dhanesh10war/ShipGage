import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { BRAND } from '../config/brand';
import { scrubStringSecrets } from '../engine/urlSecurity';
import { createErrorReferenceId, reportClientError } from '../lib/vitals';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  refId: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '', refId: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: scrubStringSecrets(error?.message || 'Unexpected rendering error.'),
      refId: createErrorReferenceId(),
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    reportClientError(error, 'react-boundary', this.state.refId || createErrorReferenceId());
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: '', refId: '' });
  };

  handleResetLocalCache = () => {
    try {
      window.localStorage.removeItem('qaforge_runs_v1');
      window.localStorage.removeItem('qaforge_projects_v1');
      window.localStorage.removeItem('qaforge_analytics_v1');
    } catch {
      // Ignore storage failures
    }
    this.setState({ hasError: false, message: '', refId: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-forge-bg p-6 text-forge-ink">
        <div className="panel-surface max-w-lg p-6">
          <div className="flex items-center gap-2.5 text-rose-500">
            <AlertTriangle className="h-5 w-5" />
            <h1 className="text-base font-semibold text-forge-ink">
              {BRAND.name} Workspace Encountered an Error
            </h1>
          </div>
          <p className="mt-2 text-xs text-forge-muted">
            Your saved target configurations and scripts are safe. You can retry rendering or clear
            cached run data if a corrupted artifact triggered the crash.
          </p>
          <pre
            data-testid="error-boundary-detail"
            className="mt-3 max-h-32 overflow-auto rounded-[3px] border border-forge-border bg-forge-bg p-2.5 font-mono text-[11px] text-rose-400"
          >
            {import.meta.env.PROD
              ? `Reference ID: ${this.state.refId || 'ERR-RUNTIME'}. Retry rendering or clear cached run data.`
              : `[${this.state.refId || 'ERR-RUNTIME'}] ${this.state.message}`}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[3px] bg-forge-accent px-3.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Retry Workspace</span>
            </button>
            <button
              type="button"
              onClick={this.handleResetLocalCache}
              className="btn-press inline-flex h-9 items-center gap-1.5 rounded-[3px] border border-forge-border bg-forge-elevated px-3.5 text-xs font-medium text-forge-ink hover:border-rose-500/50"
            >
              <Trash2 className="h-3.5 w-3.5 text-rose-400" />
              <span>Reset Cached Runs</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
