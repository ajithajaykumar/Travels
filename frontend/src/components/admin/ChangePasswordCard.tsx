import { KeyRound } from 'lucide-react';
import React, { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/api';

interface ChangePasswordCardProps {
  /** Called after the password changed. The server has already ended every session of this account. */
  onChanged: () => void;
}

const MIN_LENGTH = 8;

function policyProblem(pw: string): string | null {
  if (pw.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (!/[A-Z]/.test(pw)) return 'Add at least one uppercase letter.';
  if (!/[a-z]/.test(pw)) return 'Add at least one lowercase letter.';
  if (!/\d/.test(pw)) return 'Add at least one number.';
  if (!/[^A-Za-z0-9\s]/.test(pw)) return 'Add at least one symbol, such as ! @ # or *.';
  return null;
}

export function ChangePasswordCard({ onChanged }: ChangePasswordCardProps) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const problem = policyProblem(next);
    if (problem) {
      setError(problem);
      return;
    }
    if (next !== confirm) {
      setError('The two new passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await apiRequest('/customer/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
      window.setTimeout(onChanged, 2500);
    } catch (ex) {
      setError(ex instanceof ApiError ? ex.errors?.[0]?.message || ex.detail : 'Could not change the password. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 max-w-2xl">
      <div className="flex items-center gap-2">
        <KeyRound className="h-5 w-5 text-blue-700" />
        <h2 className="text-base font-bold text-slate-900">Change your password</h2>
      </div>

      {done ? (
        <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          Password changed. You are being signed out — sign in again with your new password.
        </p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="cp-current" className="mb-1 block text-xs font-semibold text-slate-600">Current password</label>
              <input
                id="cp-current"
                required
                type="password"
                autoComplete="current-password"
                maxLength={128}
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="cp-new" className="mb-1 block text-xs font-semibold text-slate-600">New password</label>
              <input
                id="cp-new"
                required
                type="password"
                autoComplete="new-password"
                minLength={MIN_LENGTH}
                maxLength={128}
                aria-describedby="cp-hint"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="cp-confirm" className="mb-1 block text-xs font-semibold text-slate-600">Repeat new password</label>
              <input
                id="cp-confirm"
                required
                type="password"
                autoComplete="new-password"
                maxLength={128}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
          </div>
          <p id="cp-hint" className="text-xs text-slate-500">
            At least {MIN_LENGTH} characters with an uppercase letter, a lowercase letter, a number and a symbol.
            Changing it signs this account out on every device.
          </p>
          {error && (
            <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={saving}
            className="h-11 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Change Password'}
          </button>
        </>
      )}
    </form>
  );
}
