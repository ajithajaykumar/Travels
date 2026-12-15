import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

const RootApp =
  import.meta.env.VITE_PORTAL === 'admin'
    ? lazy(() => import('./AdminApp.tsx'))
    : lazy(() => import('./App.tsx'));

/** Prevent clickjacking by refusing to render inside frames even if response headers are stripped. */
function enforceTopLevelWindow(): boolean {
  try {
    if (window.self === window.top) {
      return true;
    }
  } catch {
    // Cross-origin parent access threw; treat as framed.
  }
  document.documentElement.style.display = 'none';
  try {
    window.top?.location.replace(window.self.location.href);
  } catch {
    // Sandboxed or cross-origin frame blocked top navigation; keep document hidden and unmounted.
  }
  return false;
}

if (enforceTopLevelWindow()) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm font-semibold text-blue-700">
              Loading KGR Travels...
            </div>
          }
        >
          <RootApp />
        </Suspense>
      </ErrorBoundary>
    </StrictMode>
  );
}
