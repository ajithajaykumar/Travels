import { MotionConfig } from 'framer-motion';
import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SiteDataProvider } from './context/SiteDataContext';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminLoginPage = lazy(() => import('./pages/AuthPages').then((module) => ({
  default: module.AdminLoginPage,
})));

export function AdminRoutes() {
  const { user, loading } = useAuth();
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin';
  const loadingView = (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center text-sm font-semibold text-slate-200">
      Loading KGR Travels Operations Suite...
    </div>
  );

  if (loading) return loadingView;

  return (
    <Suspense fallback={loadingView}>
      <Routes>
        <Route index element={isAdmin ? <AdminDashboard /> : <Navigate to="/admin/login" replace />} />
        <Route path="login" element={isAdmin ? <Navigate to="/admin" replace /> : <AdminLoginPage />} />
        <Route path=":module" element={isAdmin ? <AdminDashboard /> : <Navigate to="/admin/login" replace />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function AdminApp() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <SiteDataProvider>
            <Routes>
              <Route path="/admin/*" element={<AdminRoutes />} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
          </SiteDataProvider>
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}
