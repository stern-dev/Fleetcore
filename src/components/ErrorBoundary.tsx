import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button, GlassCard } from './ui/primitives.tsx';
import { attemptModuleReloadOnce, isDynamicImportError } from '../lib/lazyRetry.ts';

interface ErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  message: string;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, isChunkError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const isChunkError = isDynamicImportError(error);
    return {
      hasError: true,
      isChunkError,
      message: isChunkError
        ? 'The app was updated or the connection briefly dropped while loading this view. Reload the page to fetch the latest version.'
        : error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Workspace ErrorBoundary caught:', error);
    if (isDynamicImportError(error)) {
      attemptModuleReloadOnce('boundary');
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen kenya-ambient-bg flex items-center justify-center p-6 text-slate-100">
          <GlassCard className="max-w-md w-full space-y-4 text-center">
            <div className="mx-auto w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-400/25 flex items-center justify-center text-rose-300">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-bold text-white font-display">Workspace View Interrupted</h1>
              <p className="text-xs text-slate-300">{this.state.message}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                variant="emerald"
                size="sm"
                onClick={() => {
                  if (this.state.isChunkError) {
                    window.location.reload();
                  } else {
                    this.setState({ hasError: false, isChunkError: false, message: '' });
                  }
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{this.state.isChunkError ? 'Reload Page' : 'Retry View'}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  window.location.href = '/app/dashboard';
                }}
              >
                Return to Dashboard
              </Button>
            </div>
          </GlassCard>
        </div>
      );
    }

    return this.props.children;
  }
}

export function QueryErrorBanner({
  title = 'Unable to refresh workspace data',
  error,
  onRetry,
}: {
  title?: string;
  error: unknown;
  onRetry?: () => void;
}) {
  if (!error) return null;
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
        <div className="min-w-0">
          <span className="font-semibold text-rose-200">{title}: </span>
          <span className="text-slate-300">{message}</span>
        </div>
      </div>
      {onRetry && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Retry</span>
        </Button>
      )}
    </div>
  );
}
