import { motion } from 'framer-motion';
import { KeyRound, ShieldCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import { bookingHistoryRegisterPath, bookingHistorySignInPath } from '../lib/bookingHistory';
import type { User } from '../types';

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromBookingHistory = params.get('from') === 'booking-history';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User | null; mfa_required: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (res.mfa_required) {
        navigate('/admin/login?mfa=1');
        return;
      }
      if (res.user) {
        setUser(res.user);
        if (res.user.role === 'admin' || res.user.role === 'super_admin') {
          navigate('/admin', { replace: true });
          return;
        }
        navigate(fromBookingHistory ? '/booking-history' : '/dashboard', { replace: fromBookingHistory });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 sm:p-8 shadow-card space-y-5"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Customer Portal</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Sign In to Your Account</h1>
          {fromBookingHistory && (
            <p className="mt-2 text-sm text-slate-600">Use the email you booked with to find your booking references.</p>
          )}
        </div>

        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold text-slate-700">Email</label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold text-slate-700">Password</label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="flex items-center justify-between text-xs text-slate-600 border-t border-slate-200 pt-4">
          <Link to="/forgot-password" className="hover:text-blue-700">Forgot password?</Link>
          <Link to={fromBookingHistory ? bookingHistoryRegisterPath : '/register'} className="font-semibold text-blue-700 hover:underline">Create account</Link>
        </div>
      </motion.div>
    </div>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromBookingHistory = params.get('from') === 'booking-history';
  const signInPath = fromBookingHistory ? bookingHistorySignInPath : '/login';
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify({ full_name: fullName, phone, email, password }),
      });
      setSuccess(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.errors?.[0]?.message || err.detail);
      } else {
        setError('Registration failed.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 sm:p-8 shadow-card space-y-5"
      >
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Create Customer Account</h1>
          {fromBookingHistory && (
            <p className="mt-2 text-sm text-slate-600">Use the same email you booked with. Verify it to see your previous bookings.</p>
          )}
        </div>

        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
        {success ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
              {success}
            </div>
            <button
              type="button"
              onClick={() => navigate(signInPath)}
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white"
            >
              Go to Login
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Mobile Number</label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="registration-password" className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
              <input
                id="registration-password"
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                aria-describedby="registration-password-hint"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <p id="registration-password-hint" className="mt-1 text-xs text-slate-600">At least 8 characters, one uppercase letter, and one special character.</p>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {loading ? 'Creating Account...' : 'Register'}
            </button>
          </form>
        )}

        <div className="text-center text-xs text-slate-600 border-t border-slate-200 pt-4">
          Already have an account?{' '}
          <Link to={signInPath} className="font-semibold text-blue-700 hover:underline">Sign in</Link>
        </div>
      </motion.div>
    </div>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [statusMsg, setStatusMsg] = useState('Verifying your email address...');
  const [ok, setOk] = useState(false);

  useEffect(() => {
    const token = params.get('token');
    if (!token) {
      setStatusMsg('Verification token is missing.');
      return;
    }
    apiRequest<{ message: string }>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then((res) => {
        setOk(true);
        setStatusMsg(res.message);
      })
      .catch((err) => {
        setStatusMsg(err instanceof ApiError ? err.detail : 'Verification failed.');
      });
  }, [params]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-card text-center space-y-5">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Email Verification</p>
        <p className={`text-sm ${ok ? 'text-emerald-700 font-medium' : 'text-slate-700'}`}>{statusMsg}</p>
        <Link
          to="/login"
          className="inline-flex h-11 items-center justify-center rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white"
        >
          Sign In
        </Link>
        {ok && (
          <Link to={bookingHistorySignInPath} className="block text-sm font-semibold text-blue-700 hover:underline">
            Sign in to view booking history
          </Link>
        )}
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setSent(res.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-card space-y-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Account Recovery</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Reset Password</h1>
        </div>
        {sent ? (
          <p className="text-sm text-emerald-700">{sent}</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Enter your registered email"
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const token = params.get('token') || '';
    try {
      const res = await apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, new_password: password }),
      });
      setMsg(res.message);
      setTimeout(() => navigate('/login'), 1600);
    } catch (err) {
      setError(err instanceof ApiError ? err.errors?.[0]?.message || err.detail : 'Reset failed.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-card space-y-5">
        <h1 className="text-2xl font-bold text-slate-900">Set New Password</h1>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        {msg ? (
          <p className="text-sm text-emerald-700">{msg}</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label htmlFor="reset-password" className="sr-only">New password</label>
            <input
              id="reset-password"
              type="password"
              required
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              aria-describedby="reset-password-hint"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="New password"
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
            <p id="reset-password-hint" className="text-xs text-slate-600">At least 8 characters, one uppercase letter, and one special character.</p>
            <button
              type="submit"
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white"
            >
              Update Password
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function AdminLoginPage() {
  const { setUser, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [step, setStep] = useState<'credentials' | 'mfa'>(params.get('mfa') === '1' ? 'mfa' : 'credentials');
  const [useRecovery, setUseRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const verifyServerSessionAndEnter = async () => {
    const verified = await refreshUser();
    if (!verified || (verified.role !== 'admin' && verified.role !== 'super_admin')) {
      setUser(null);
      setError('Server session verification failed. Please sign in with valid credentials.');
      return;
    }
    await apiRequest('/admin/analytics', {}, false);
    navigate('/admin', { replace: true });
  };

  const handleCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail) || !password) {
      setError('Enter a valid administrator email and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ user: User | null; mfa_required: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: trimmedEmail, password }),
      });
      if (res.mfa_required) {
        setStep('mfa');
      } else {
        await verifyServerSessionAndEnter();
      }
    } catch (err) {
      setUser(null);
      setError(err instanceof ApiError ? err.detail : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (useRecovery) {
      const cleaned = recoveryCode.trim();
      if (!/^[A-Za-z0-9-]{8,24}$/.test(cleaned)) {
        setError('Enter a valid backup recovery code.');
        return;
      }
      setLoading(true);
      try {
        await apiRequest<{ user: User | null }>('/auth/mfa-recover', {
          method: 'POST',
          body: JSON.stringify({ recovery_code: cleaned }),
        });
        await verifyServerSessionAndEnter();
      } catch (err) {
        setUser(null);
        setError(err instanceof ApiError ? err.detail : 'Invalid MFA recovery code.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!/^\d{6}$/.test(totpCode.trim())) {
      setError('Enter a valid 6-digit verification code.');
      return;
    }
    setLoading(true);
    try {
      await apiRequest<{ user: User | null }>('/auth/mfa-verify', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      await verifyServerSessionAndEnter();
    } catch (err) {
      setUser(null);
      setError(err instanceof ApiError ? err.detail : 'Invalid MFA code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center pt-24 pb-12 safe-px">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-card space-y-5"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200">
            {step === 'credentials' ? <ShieldCheck className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Protected Console</p>
            <h1 className="text-xl font-bold text-slate-900">
              {step === 'credentials' ? 'Admin Login' : 'Two-Factor Verification'}
            </h1>
          </div>
        </div>

        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

        {step === 'credentials' ? (
          <form onSubmit={handleCredentials} className="space-y-4">
            <div>
              <label htmlFor="admin-email" className="mb-1 block text-xs font-semibold text-slate-700">Admin Email</label>
              <input
                id="admin-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {loading ? 'Verifying...' : 'Sign in'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleMfa} className="space-y-4">
            <p className="text-xs text-slate-600">
              {useRecovery
                ? 'Enter one of your single-use administrator backup recovery codes.'
                : 'Enter the 6-digit TOTP verification code from your authenticator app.'}
            </p>
            {useRecovery ? (
              <input
                type="text"
                maxLength={24}
                aria-label="Backup recovery code"
                required
                autoFocus
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX"
                className="h-12 w-full rounded-xl border border-slate-300 bg-slate-50 text-center font-mono text-lg font-bold tracking-widest text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            ) : (
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                aria-label="Authenticator code"
                autoComplete="one-time-code"
                required
                autoFocus
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="h-14 w-full rounded-xl border border-slate-300 bg-slate-50 text-center text-2xl font-bold tracking-[0.4em] text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            )}
            <button
              type="submit"
              disabled={loading}
              className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
            >
              {loading ? 'Authorizing...' : 'Verify & Open Admin'}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setUseRecovery((prev) => !prev);
              }}
              className="w-full text-center text-xs font-semibold text-blue-700 hover:underline"
            >
              {useRecovery ? 'Use authenticator app code instead' : 'Lost authenticator? Use backup recovery code'}
            </button>
          </form>
        )}
      </motion.div>
    </div>
  );
}
