import { motion } from 'framer-motion';
import { Search } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { StatusBadge } from '../components/StatusBadge';
import { ApiError, apiRequest } from '../lib/api';
import { formatMoney } from '../lib/format';
import type { Booking } from '../types';

export default function TrackBookingPage() {
  const [params] = useSearchParams();
  const [refCode, setRefCode] = useState(params.get('ref') || '');
  const [email, setEmail] = useState(params.get('email') || '');
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const performLookup = async (reference: string, custEmail: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<Booking>('/bookings/lookup', {
        method: 'POST',
        body: JSON.stringify({ booking_reference: reference, customer_email: custEmail }),
      });
      setBooking(res);
    } catch (err) {
      setBooking(null);
      setError(err instanceof ApiError ? err.detail : 'Booking not found.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const r = params.get('ref');
    const e = params.get('email');
    if (r && e) performLookup(r, e);
  }, [params]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performLookup(refCode, email);
  };

  return (
    <div className="min-h-screen bg-slate-50 pt-24 flex flex-col justify-between">
      <div className="mx-auto w-full max-w-3xl safe-px pb-16 space-y-6">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Booking Status</span>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold text-slate-900">Track Your Cab Booking</h1>
        </div>

        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">Booking Reference</label>
              <input
                required
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
                placeholder="AUR-20261204-XXXXXX"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {error && <p className="text-sm text-rose-600">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Search className="h-4 w-4" />
            {loading ? 'Checking...' : 'Check Status'}
          </button>
        </form>

        {booking && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-semibold uppercase text-blue-700">{booking.trip_type} Trip</p>
                <h2 className="text-2xl font-bold text-slate-900">{booking.booking_reference}</h2>
              </div>
              <StatusBadge status={booking.status} />
            </div>

            <div className="grid gap-4 sm:grid-cols-2 text-sm">
              <div>
                <span className="block text-xs text-slate-500">Route</span>
                <span className="font-semibold text-slate-900">{booking.pickup_location} → {booking.destination_text}</span>
              </div>
              <div>
                <span className="block text-xs text-slate-500">Pickup Date &amp; Time</span>
                <span className="font-semibold text-slate-900">{booking.travel_date} at {booking.pickup_time.slice(0, 5)}</span>
              </div>
              <div>
                <span className="block text-xs text-slate-500">Vehicle &amp; Fare</span>
                <span className="font-semibold text-slate-900">
                  {booking.vehicle?.name} · {formatMoney(booking.quoted_price, booking.currency)}
                </span>
              </div>
              <div>
                <span className="block text-xs text-slate-500">Assigned Driver</span>
                <span className="font-semibold text-slate-900">
                  {booking.driver ? `${booking.driver.full_name} (${booking.driver.languages})` : 'Will be assigned shortly'}
                </span>
              </div>
            </div>

            {booking.status_history.length > 0 && (
              <div className="border-t border-slate-200 pt-4 space-y-2.5">
                <p className="text-xs font-semibold uppercase text-slate-500">Trip Timeline</p>
                {booking.status_history.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-4 text-xs">
                    <div>
                      <span className="font-semibold uppercase text-blue-700">{item.to_status.replace('_', ' ')}</span>
                      {item.note && <p className="text-slate-600">{item.note}</p>}
                    </div>
                    <span className="text-slate-400 shrink-0">{new Date(item.created_at).toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        )}
      </div>
      <Footer />
    </div>
  );
}
