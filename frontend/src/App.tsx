import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { SmoothScroll } from './components/SmoothScroll';
import { AuthProvider } from './context/AuthContext';
import { SiteDataProvider } from './context/SiteDataContext';
import { HomePage } from './pages/HomePage';

const TrackBookingPage = lazy(() => import('./pages/TrackBookingPage'));
const BookingHistoryPage = lazy(() => import('./pages/BookingHistoryPage'));
const CustomerDashboard = lazy(() => import('./pages/CustomerDashboard'));
const AdminGate = lazy(() => import('./pages/AdminGate'));
const LoginPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.RegisterPage })));
const VerifyEmailPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.ResetPasswordPage })));

function PageTransition({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
    >
      {children}
    </motion.div>
  );
}

function AppRoutes() {
  const location = useLocation();
  // The admin console renders its own full-screen layout, so the public
  // marketing chrome (smooth-scroll + navbar) is suppressed on /admin.
  const isAdminArea = location.pathname.startsWith('/admin');

  return (
    <>
      {!isAdminArea && <SmoothScroll />}
      {!isAdminArea && <Navbar />}
      <AnimatePresence mode="wait">
        <Suspense
          fallback={
            <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm font-semibold text-blue-700">
              Loading KGR Travels...
            </div>
          }
        >
          <Routes location={location} key={location.pathname}>
            <Route path="/" element={<PageTransition><HomePage /></PageTransition>} />
            <Route path="/track" element={<PageTransition><TrackBookingPage /></PageTransition>} />
            <Route path="/booking-history" element={<PageTransition><BookingHistoryPage /></PageTransition>} />
            <Route path="/login" element={<PageTransition><LoginPage /></PageTransition>} />
            <Route path="/register" element={<PageTransition><RegisterPage /></PageTransition>} />
            <Route path="/verify-email" element={<PageTransition><VerifyEmailPage /></PageTransition>} />
            <Route path="/forgot-password" element={<PageTransition><ForgotPasswordPage /></PageTransition>} />
            <Route path="/reset-password" element={<PageTransition><ResetPasswordPage /></PageTransition>} />
            <Route path="/dashboard" element={<PageTransition><CustomerDashboard /></PageTransition>} />
            <Route path="/admin" element={<AdminGate />} />
            <Route path="/admin/login" element={<AdminGate />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AnimatePresence>
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <SiteDataProvider>
            <AppRoutes />
          </SiteDataProvider>
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}
