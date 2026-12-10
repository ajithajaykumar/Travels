import { Suspense, lazy, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import type { User } from '../types';

const AdminDashboard = lazy(() => import('./AdminDashboard'));

function isAdminUser(u: User | null): boolean {
  return !!u && (u.role === 'admin' || u.role === 'super_admin');
}

function Spinner({ label }: { label: string }) {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-3 text-sm font-semibold text-slate-300">
      <Loader2 className="h-7 w-7 animate-spin text-blue-500" />
      {label}
    </div>
  );
}

function AdminLogin() {
  const { refreshUser, logout } = useAuth();
  const [params] = useSearchParams();
  const [step, setStep] = useState<'credentials' | 'mfa'>(params.get('mfa') === '1' ? 'mfa' : 'credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (err: unknown, fallback: string) =>
    setError(err instanceof ApiError ? err.detail : fallback);

  const submitCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiRequest<{ user: User | null; mfa_required: boolean }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      if (res.mfa_required) {
        setStep('mfa');
      } else if (isAdminUser(res.user)) {
        await refreshUser();
      } else {
        setError('This account is not an administrator.');
        await logout();
      }
    } catch (err) {
      fail(err, 'Sign in failed.');
    } finally {
      setBusy(false);
    }
  };

  const submitMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiRequest('/auth/mfa-verify', { method: 'POST', body: JSON.stringify({ code: code.trim() }) });
      const me = await refreshUser();
      if (!isAdminUser(me)) {
        setError('This account is not an administrator.');
        await logout();
      }
    } catch (err) {
      fail(err, 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <h1 className="text-lg font-bold text-white">KGR Travels — Operations</h1>
          <p className="text-xs text-slate-400">
            {step === 'credentials' ? 'Sign in to the admin console' : 'Enter your 6-digit authenticator code'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 shadow-2xl">
          {error && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300">
              {error}
            </div>
          )}

          {step === 'credentials' ? (
            <form onSubmit={submitCredentials} className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400">Email</label>
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400">Password</label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                Continue
              </button>
            </form>
          ) : (
            <form onSubmit={submitMfa} className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400">Authenticator code</label>
                <input
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  autoFocus
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-center text-lg font-bold tracking-[0.4em] text-white placeholder:tracking-normal placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Verify & sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep('credentials');
                  setCode('');
                  setError(null);
                }}
                className="w-full text-center text-[11px] font-medium text-slate-500 hover:text-slate-300"
              >
                ← Back to sign in
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminGate() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner label="Loading..." />;
  if (!isAdminUser(user)) return <AdminLogin />;
  return (
    <Suspense fallback={<Spinner label="Loading Operations Suite..." />}>
      <AdminDashboard />
    </Suspense>
  );
}
