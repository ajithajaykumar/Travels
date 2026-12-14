import React, { useState } from 'react';
import { ApiError, apiRequest } from '../../lib/api';

interface ReauthModalProps {
  open: boolean;
  onClose: () => void;
  onVerified: () => void;
}

export function ReauthModal({ open, onClose, onVerified }: ReauthModalProps) {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiRequest('/auth/admin-reauth', {
        method: 'POST',
        body: JSON.stringify({
          password,
          ...(totpCode.trim() ? { totp_code: totpCode.trim() } : {}),
        }),
      });
      setPassword('');
      setTotpCode('');
      onVerified();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Re-authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-elevated space-y-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Security Check</p>
        <h3 className="text-xl font-bold text-slate-900">Confirm Administrator Identity</h3>
        <p className="text-xs text-slate-600">
          Enter your admin password to authorize this sensitive change.
        </p>
        {error && <p className="text-xs text-rose-600">{error}</p>}
        <form onSubmit={submit} className="space-y-3">
          <input
            type="password"
            required
            placeholder="Admin Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
          />
          <input
            type="text"
            inputMode="numeric"
            pattern="\d{6}"
            maxLength={6}
            placeholder="6-Digit MFA Code (only if MFA enabled)"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
            className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
          />
          <div className="flex gap-2 justify-end pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-blue-700 px-5 py-2 text-xs font-semibold text-white"
            >
              {loading ? 'Verifying...' : 'Authorize'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
