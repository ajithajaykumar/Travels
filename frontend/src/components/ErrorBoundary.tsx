import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOAD_FLAG = 'kgr-chunk-reload';

/** True when a lazily loaded page file is missing, usually because a new version was deployed. */
function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically/i.test(message);
}

interface Props {
  children: ReactNode;
}

interface State {
  failed: boolean;
}

/**
 * Keeps one broken page from blanking the whole site.
 * After a deploy, a tab left open asks for old page files that no longer exist: reload once to get the new ones.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (isChunkLoadError(error) && !sessionStorage.getItem(RELOAD_FLAG)) {
      sessionStorage.setItem(RELOAD_FLAG, '1');
      window.location.reload();
      return;
    }
    console.error('Page error', error, info.componentStack);
  }

  componentDidMount(): void {
    // The page loaded fine, so a later missing file may reload again.
    sessionStorage.removeItem(RELOAD_FLAG);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50 p-6 text-center">
        <h1 className="text-xl font-bold text-slate-900">Something went wrong on this page</h1>
        <p className="max-w-md text-sm text-slate-600">Please reload the page. If it keeps happening, call KGR Travels to book.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="min-h-11 rounded-xl bg-orange-700 px-5 text-sm font-semibold text-white hover:bg-orange-800"
        >
          Reload page
        </button>
      </div>
    );
  }
}
