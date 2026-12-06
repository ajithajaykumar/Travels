import { MotionConfig } from 'framer-motion';
import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SiteDataProvider } from './context/SiteDataContext';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));

export default function AdminApp() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <SiteDataProvider>
            <Suspense
              fallback={
                <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-3 text-sm font-semibold text-slate-200">
                  <span className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
                  Loading KGR Travels Operations Suite...
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<AdminDashboard />} />
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </SiteDataProvider>
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}
