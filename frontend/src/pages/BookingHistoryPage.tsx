import { ArrowRight, CalendarDays, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { bookingHistoryRegisterPath, bookingHistorySignInPath, getSavedBookings, trackingPath } from '../lib/bookingHistory';
import { formatMoney } from '../lib/format';
import type { Booking } from '../types';

const pageSize = 12;
const actionClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-slate-100 disabled:opacity-50';
const dateFormatter = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

function dateLabel(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

function AccountBookings({ email }: { email: string }) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ items: Booking[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ items: Booking[]; total: number }>(`/bookings/my?page=${page}&page_size=${pageSize}`, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [page, retry]);

  function turnPage(next: number) {
    setResult(null);
    setPage(next);
  }

  return (
    <section aria-labelledby="account-bookings" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="account-bookings" className="text-xl font-bold text-slate-900">Account bookings</h2>
          <p className="mt-1 break-all text-sm text-slate-600">Signed in as {email}. Newest requests first.</p>
        </div>
        <Link to="/dashboard" className="text-sm font-semibold text-blue-800 hover:underline">Manage bookings in dashboard</Link>
      </div>
      {failed ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
          <p role="alert">Account bookings are temporarily unavailable.</p>
          <button type="button" className={`${actionClass} mt-3`} onClick={() => { setFailed(false); setRetry(retry + 1); }}>Try again</button>
        </div>
      ) : !result ? (
        <p role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading your account bookings…</p>
      ) : result.items.length === 0 ? (
        <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No bookings found for this account. Check that you used this email when you booked.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
          {result.items.map((booking) => (
            <li key={booking.id} className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
              <div className="min-w-0 space-y-1">
                <p className="break-all font-semibold text-slate-900">{booking.booking_reference}</p>
                <p className="break-words text-sm text-slate-700">{booking.pickup_location} → {booking.destination_text}</p>
                <p className="text-sm text-slate-600">{dateLabel(booking.travel_date)} at {booking.pickup_time.slice(0, 5)} IST · {formatMoney(booking.quoted_price, booking.currency)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge status={booking.status} />
                <Link to={trackingPath(booking.booking_reference)} className={actionClass}>Track booking</Link>
              </div>
            </li>
          ))}
        </ul>
      )}
      {result && (page > 1 || page * pageSize < result.total) && (
        <nav aria-label="Account booking pages" className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" disabled={page === 1} className={actionClass} onClick={() => turnPage(page - 1)}>Newer</button>
          <span className="text-sm text-slate-600">Page {page}</span>
          <button type="button" disabled={page * pageSize >= result.total} className={actionClass} onClick={() => turnPage(page + 1)}>Older</button>
        </nav>
      )}
    </section>
  );
}

export default function BookingHistoryPage() {
  const { user, loading } = useAuth();
  const [savedBookings, setSavedBookings] = useState(getSavedBookings);

  useEffect(() => {
    const sync = () => setSavedBookings(getSavedBookings());
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 pt-24">
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 safe-px pb-16">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Booking History</h1>
            <p className="mt-2 text-sm text-slate-600">Find a previous request or check its latest status.</p>
          </div>
          <Link to="/track" className={actionClass}><Search className="h-4 w-4" aria-hidden="true" /> Track by reference</Link>
        </header>

        {user ? <AccountBookings key={user.id} email={user.email} /> : !loading && (
          <section aria-labelledby="find-booking-reference" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div>
              <h2 id="find-booking-reference" className="text-xl font-bold text-slate-900">Missing a booking reference?</h2>
              <p className="mt-1 text-sm text-slate-600">Sign in with the same email you used to book. Your latest and past references will appear here, newest first.</p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <Link to={bookingHistorySignInPath} className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800">Sign in to find references</Link>
              <Link to={bookingHistoryRegisterPath} className="text-sm font-semibold text-blue-800 hover:underline">Create an account</Link>
            </div>
          </section>
        )}

        <section aria-labelledby="saved-bookings" className="space-y-3">
          <div>
            <h2 id="saved-bookings" className="text-xl font-bold text-slate-900">Saved on this browser</h2>
            <p className="mt-1 text-sm text-slate-600">Open a reference and enter the email you booked with to see the latest status.</p>
          </div>
          {savedBookings.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
              <p>Recent cab requests you book or track in this browser will appear here.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
              {savedBookings.map(({ reference, travelDate }) => (
                <li key={reference} className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-slate-900">{reference}</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-600"><CalendarDays className="h-4 w-4" aria-hidden="true" /> Pickup {dateLabel(travelDate)}</p>
                  </div>
                  <Link to={trackingPath(reference)} className={actionClass}>Track booking <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
