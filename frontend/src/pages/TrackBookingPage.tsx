import { motion } from 'framer-motion';
import { Phone, Search } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BookingReferenceCard } from '../components/BookingReferenceCard';
import { Footer } from '../components/Footer';
import { StatusBadge } from '../components/StatusBadge';
import { useSiteData } from '../context/SiteDataContext';
import { ApiError, apiRequest } from '../lib/api';
import { rememberBooking } from '../lib/bookingHistory';
import { formatMoney, getBookingPhone } from '../lib/format';
import type { Booking } from '../types';

export default function TrackBookingPage() {
  const { data } = useSiteData();
  const phone = getBookingPhone(data?.contact?.phone);
  const [params] = useSearchParams();
  const [refCode, setRefCode] = useState(params.get('ref') || '');
  const [email, setEmail] = useState(params.get('email') || '');
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [recoveryFeedback, setRecoveryFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const recoveryMode = params.get('recover') === '1';
  const emailRecoveryAvailable = data?.booking_reference_email_available !== false;

  const performLookup = async (reference: string, custEmail: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<Booking>('/bookings/lookup', {
        method: 'POST',
        body: JSON.stringify({ booking_reference: reference, customer_email: custEmail }),
      });
      rememberBooking({ reference: res.booking_reference, travelDate: res.travel_date });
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
    if (r && e && !recoveryMode) performLookup(r, e);
  }, [params, recoveryMode]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performLookup(refCode.trim(), email.trim());
  };

  const handleRecovery = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!emailRecoveryAvailable || recovering) return;
    setRecoveryFeedback(null);
    setRecovering(true);
    try {
      const result = await apiRequest<{ message: string }>('/bookings/recover-reference', {
        method: 'POST',
        body: JSON.stringify({ customer_email: email.trim() }),
      });
      setRecoveryFeedback({ text: result.message, error: false });
    } catch (err) {
      setRecoveryFeedback({
        text: err instanceof ApiError ? err.errors?.[0]?.message || err.detail : 'Could not request your reference. Try again or call KGR Travels for help.',
        error: true,
      });
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 pt-24 flex flex-col justify-between">
      <div className="mx-auto w-full max-w-3xl safe-px pb-16 space-y-6">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Booking Status</span>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold text-slate-900">Track Your Cab Booking</h1>
          <Link to="/booking-history" className="mt-2 inline-block text-sm font-semibold text-blue-800 hover:underline">Booking history</Link>
        </div>

        {recoveryMode ? (
          <section aria-labelledby="reference-recovery" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
            <div>
              <h2 id="reference-recovery" className="text-xl font-bold text-slate-900">Recover your booking reference</h2>
              <p className="mt-1 text-sm text-slate-600">{emailRecoveryAvailable ? 'Enter the email address you booked with.' : 'Email recovery is unavailable right now. Call KGR Travels for help finding your booking.'}</p>
            </div>
            {emailRecoveryAvailable ? <form onSubmit={handleRecovery} className="space-y-4">
              <label className="block text-sm font-semibold text-slate-700">
                Booking email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:max-w-sm" />
              </label>
              {recoveryFeedback && (
                <p role={recoveryFeedback.error ? 'alert' : 'status'} className={`text-sm ${recoveryFeedback.error ? 'text-rose-700' : 'text-emerald-800'}`}>
                  {recoveryFeedback.text}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <button type="submit" disabled={recovering} className="min-h-11 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60">
                  {recovering ? 'Requesting…' : 'Email my reference'}
                </button>
                <Link to="/track" className="text-sm font-semibold text-blue-800 hover:underline" onClick={() => setRecoveryFeedback(null)}>Back to tracking</Link>
              </div>
            </form> : <Link to="/track" className="inline-block text-sm font-semibold text-blue-800 hover:underline">Back to tracking</Link>}
            <div className="space-y-2 border-t border-slate-200 pt-4 text-sm text-slate-700">
              <p>Have your booking mobile number and pickup date ready if you need help.</p>
              <a href={phone.href} className="inline-flex items-center gap-2 font-semibold text-blue-800 hover:underline">
                <Phone className="h-4 w-4" aria-hidden="true" /> Call for booking help · {phone.display}
              </a>
            </div>
          </section>
        ) : (
          <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="track-booking-reference" className="mb-1.5 block text-xs font-semibold text-slate-700">Booking Reference</label>
                <input
                  id="track-booking-reference"
                  required
                  value={refCode}
                  onChange={(e) => setRefCode(e.target.value)}
                  placeholder="AUR-20261204-XXXXXX"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="track-booking-email" className="mb-1.5 block text-xs font-semibold text-slate-700">Email Address</label>
                <input
                  id="track-booking-email"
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

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="submit"
                disabled={loading}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
              >
                <Search className="h-4 w-4" />
                {loading ? 'Checking...' : 'Check Status'}
              </button>
              <Link to="/track?recover=1" className="text-sm font-semibold text-blue-800 hover:underline">Forgot your reference?</Link>
            </div>
          </form>
        )}

        {booking && !recoveryMode && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-semibold uppercase text-blue-700">{booking.trip_type} Trip</p>
                <h2 className="text-2xl font-bold text-slate-900">Booking details</h2>
              </div>
              <StatusBadge status={booking.status} />
            </div>

            <BookingReferenceCard key={booking.booking_reference} reference={booking.booking_reference} />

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
            <a href={phone.href} className="inline-flex items-center gap-2 text-sm font-semibold text-blue-800 hover:underline">
              <Phone className="h-4 w-4" aria-hidden="true" /> Call for booking enquiries · {phone.display}
            </a>
          </motion.div>
        )}
      </div>
      <Footer />
    </div>
  );
}
