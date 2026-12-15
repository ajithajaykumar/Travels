import { ArrowRight, CalendarDays, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/Footer';
import { StatusBadge } from '../components/StatusBadge';
import { apiErrorMessage, apiRequest } from '../lib/api';
import { getSavedBookings, rememberBooking, trackingPath } from '../lib/bookingHistory';
import type { BookingStatus } from '../types';

interface PhoneBookingSummary {
  booking_reference: string;
  travel_date: string;
  pickup_time: string;
  trip_type: string;
  status: BookingStatus;
  created_at: string;
}

const actionClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-slate-100 disabled:opacity-50';
const dateFormatter = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

function dateLabel(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

export default function BookingHistoryPage() {
  const [savedBookings, setSavedBookings] = useState(getSavedBookings);
  const [mobile, setMobile] = useState('');
  const [matches, setMatches] = useState<PhoneBookingSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setSavedBookings(getSavedBookings());
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  const handlePhoneSearch = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (searching) return;
    setSearchError(null);
    setMatches(null);
    setSearching(true);
    try {
      const res = await apiRequest<PhoneBookingSummary[]>('/bookings/history-by-phone', {
        method: 'POST',
        body: JSON.stringify({
          customer_phone: mobile.trim(),
          saved_references: getSavedBookings().map(({ reference }) => reference),
        }),
      });
      setMatches(res);
      [...res].reverse().forEach((item) => rememberBooking({ reference: item.booking_reference, travelDate: item.travel_date }));
      setSavedBookings(getSavedBookings());
    } catch (err) {
      setSearchError(apiErrorMessage(err, 'Unable to find bookings. Please try again.'));
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 pt-24">
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 safe-px pb-16">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Booking History</h1>
            <p className="mt-2 text-sm text-slate-600">Find your reference ID with your mobile number or check a recent request.</p>
          </div>
          <Link to="/track" className={actionClass}><Search className="h-4 w-4" aria-hidden="true" /> Track by reference</Link>
        </header>

        <form onSubmit={handlePhoneSearch} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Find bookings by mobile number</h2>
            <p className="mt-1 text-sm text-slate-600">Enter the mobile number you used when booking.</p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="history-mobile" className="mb-1.5 block text-xs font-semibold text-slate-700">Mobile Number</label>
              <input
                id="history-mobile"
                type="tel"
                autoComplete="tel"
                required
                minLength={8}
                maxLength={32}
                disabled={searching}
                value={mobile}
                onChange={(event) => {
                  setMobile(event.target.value);
                  setMatches(null);
                  setSearchError(null);
                }}
                placeholder="Enter 10-digit mobile number"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {searching ? 'Finding bookings…' : 'Find bookings'}
            </button>
          </div>
          {searchError && <p role="alert" className="text-sm text-rose-700">{searchError}</p>}
          {matches?.length === 0 && (
            <p role="status" className="text-sm text-slate-600">No matching bookings found. If you need help finding your reference, contact KGR Travels.</p>
          )}
          {matches && matches.length > 0 && (
            <ul aria-label="Matching bookings" className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50">
              {matches.map((item) => (
                <li key={item.booking_reference} className="flex flex-wrap items-center justify-between gap-4 p-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-blue-800">{item.booking_reference}</span>
                      <StatusBadge status={item.status} />
                    </div>
                    <p className="text-xs text-slate-600">
                      {item.trip_type.toUpperCase()} · Pickup {dateLabel(item.travel_date)} at {item.pickup_time.slice(0, 5)}
                    </p>
                  </div>
                  <Link
                    to={trackingPath(item.booking_reference)}
                    state={{ phone: mobile.trim() }}
                    className={actionClass}
                  >
                    Track booking <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </form>

        <section aria-labelledby="saved-bookings" className="space-y-3">
          <div>
            <h2 id="saved-bookings" className="text-xl font-bold text-slate-900">Saved on this browser</h2>
            <p className="mt-1 text-sm text-slate-600">Open a reference and enter the mobile number you booked with to see the latest status.</p>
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
