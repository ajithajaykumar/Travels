import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';

const RootApp =
  import.meta.env.VITE_PORTAL === 'admin'
    ? lazy(() => import('./AdminApp.tsx'))
    : lazy(() => import('./App.tsx'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm font-semibold text-blue-700">
          Loading KGR Travels...
        </div>
      }
    >
      <RootApp />
    </Suspense>
  </StrictMode>
);
