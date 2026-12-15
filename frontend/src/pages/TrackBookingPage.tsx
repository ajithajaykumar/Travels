import { motion } from 'framer-motion';
import { Phone, Search } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { BookingReferenceCard } from '../components/BookingReferenceCard';
import { Footer } from '../components/Footer';
import { StatusBadge } from '../components/StatusBadge';
import { useSiteData } from '../context/SiteDataContext';
import { apiErrorMessage, apiRequest } from '../lib/api';
import { rememberBooking } from '../lib/bookingHistory';
import { formatMoney, getBookingPhone } from '../lib/format';
import type { Booking, BookingStatus } from '../types';

interface PhoneBookingSummary {
  booking_reference: string;
  travel_date: string;
  pickup_time: string;
  trip_type: string;
  status: BookingStatus;
  created_at: string;
}

export default function TrackBookingPage() {
  const { data } = useSiteData();
  const phone = getBookingPhone(data?.contact?.phone);
  const [params] = useSearchParams();
  // The mobile number comes in router state, not the URL, so it stays out of browser history and logs.
  const statePhone = (useLocation().state as { phone?: string } | null)?.phone || '';
  const initialPhone = statePhone || params.get('phone') || '';
  const [refCode, setRefCode] = useState(params.get('ref') || '');
  const [mobile, setMobile] = useState(initialPhone);
  const [findPhone, setFindPhone] = useState(initialPhone);
  const [otpChallengeId, setOtpChallengeId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [phoneMatches, setPhoneMatches] = useState<PhoneBookingSummary[]>([]);
  const [findingByPhone, setFindingByPhone] = useState(false);
  const [findPhoneError, setFindPhoneError] = useState<string | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recoveryMode = params.get('recover') === '1';

  const performLookup = async (reference: string, custPhone: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<Booking>('/bookings/lookup', {
        method: 'POST',
        body: JSON.stringify({ booking_reference: reference, customer_phone: custPhone }),
      });
      rememberBooking({ reference: res.booking_reference, travelDate: res.travel_date });
      setBooking(res);
    } catch (err) {
      setBooking(null);
      setError(apiErrorMessage(err, 'Booking not found.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const r = params.get('ref');
    const p = statePhone || params.get('phone');
    if (r && p && !recoveryMode) performLookup(r, p);
  }, [params, recoveryMode, statePhone]);

  const handleRequestPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFindPhoneError(null);
    setOtpNotice(null);
    setPhoneMatches([]);
    setFindingByPhone(true);
    try {
      const res = await apiRequest<{ challenge_id: string; expires_in_seconds: number; message: string }>(
        '/bookings/find-by-phone/request-otp',
        {
          method: 'POST',
          body: JSON.stringify({ customer_phone: findPhone.trim() }),
        }
      );
      setOtpChallengeId(res.challenge_id);
      setOtpCode('');
      setOtpNotice(res.message);
    } catch (err) {
      setFindPhoneError(apiErrorMessage(err, 'Unable to send verification OTP.'));
    } finally {
      setFindingByPhone(false);
    }
  };

  const handleVerifyPhoneOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpChallengeId) return;
    setFindPhoneError(null);
    setPhoneMatches([]);
    setFindingByPhone(true);
    try {
      const res = await apiRequest<PhoneBookingSummary[]>('/bookings/find-by-phone', {
        method: 'POST',
        body: JSON.stringify({
          customer_phone: findPhone.trim(),
          challenge_id: otpChallengeId,
          otp_code: otpCode.trim(),
        }),
      });
      setPhoneMatches(res);
      setOtpChallengeId(null);
      setOtpCode('');
      setOtpNotice(null);
      res.forEach((item) => rememberBooking({ reference: item.booking_reference, travelDate: item.travel_date }));
      if (res.length === 1) {
        setRefCode(res[0].booking_reference);
        setMobile(findPhone.trim());
      }
    } catch (err) {
      setFindPhoneError(apiErrorMessage(err, 'Invalid or expired verification code.'));
    } finally {
      setFindingByPhone(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    performLookup(refCode.trim(), mobile.trim());
  };

  if (recoveryMode) return <Navigate to="/booking-history" replace />;

  return (
    <div className="min-h-screen bg-slate-50 pt-24 flex flex-col justify-between">
      <div className="mx-auto w-full max-w-3xl safe-px pb-16 space-y-6">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Booking Status</span>
          <h1 className="mt-1 text-3xl sm:text-4xl font-bold text-slate-900">Track Your Cab Booking</h1>
          <Link to="/booking-history" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 hover:underline">Booking history</Link>
        </div>

        <form onSubmit={otpChallengeId ? handleVerifyPhoneOtp : handleRequestPhoneOtp} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Find Reference ID by Mobile Number (OTP Verified)</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Verify ownership of your mobile number with a one-time 6-digit OTP before viewing booking references.
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label htmlFor="find-reference-phone" className="mb-1.5 block text-xs font-semibold text-slate-700">Registered Mobile Number</label>
              <input
                id="find-reference-phone"
                type="tel"
                required
                disabled={Boolean(otpChallengeId)}
                value={findPhone}
                onChange={(e) => setFindPhone(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100"
              />
            </div>
            {otpChallengeId && (
              <div className="sm:w-44">
                <label htmlFor="find-reference-otp" className="mb-1.5 block text-xs font-semibold text-slate-700">6-Digit OTP</label>
                <input
                  id="find-reference-otp"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-center font-mono text-sm font-bold tracking-widest text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            )}
            <button
              type="submit"
              disabled={findingByPhone}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Phone className="h-4 w-4" />
              {findingByPhone
                ? 'Please wait...'
                : otpChallengeId
                  ? 'Verify OTP & Show Reference ID'
                  : 'Send Verification OTP'}
            </button>
          </div>

          {otpChallengeId && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>{otpNotice || 'Enter the 6-digit OTP sent to your mobile number.'}</span>
              <button
                type="button"
                onClick={() => {
                  setOtpChallengeId(null);
                  setOtpCode('');
                  setOtpNotice(null);
                  setFindPhoneError(null);
                }}
                className="font-semibold text-blue-700 hover:underline"
              >
                Change mobile / Reset
              </button>
            </div>
          )}

          {findPhoneError && <p role="alert" className="text-sm text-rose-700">{findPhoneError}</p>}

          {phoneMatches.length > 0 && (
            <div className="space-y-2.5 border-t border-slate-200 pt-4">
              {phoneMatches.map((item) => (
                <div
                  key={item.booking_reference}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-blue-800">{item.booking_reference}</span>
                      <StatusBadge status={item.status} />
                    </div>
                    <p className="text-xs text-slate-600">
                      {item.trip_type.toUpperCase()} · Pickup {item.travel_date} at {item.pickup_time.slice(0, 5)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRefCode(item.booking_reference);
                      setMobile(findPhone.trim());
                      void performLookup(item.booking_reference, findPhone.trim());
                    }}
                    className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    View Tracking Status
                  </button>
                </div>
              ))}
            </div>
          )}
        </form>

        <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Check Details by Reference ID &amp; Mobile</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="track-booking-reference" className="mb-1.5 block text-xs font-semibold text-slate-700">Booking Reference</label>
              <input
                id="track-booking-reference"
                required
                value={refCode}
                onChange={(e) => setRefCode(e.target.value)}
                placeholder="KGR-..."
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="track-booking-phone" className="mb-1.5 block text-xs font-semibold text-slate-700">Mobile Number</label>
              <input
                id="track-booking-phone"
                type="tel"
                required
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="Enter 10-digit mobile number"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
            >
              <Search className="h-4 w-4" />
              {loading ? 'Checking...' : 'Check Status'}
            </button>
            <Link to="/booking-history" className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 hover:underline">Forgot your reference?</Link>
          </div>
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
                <h2 className="text-2xl font-bold text-slate-900">Booking details</h2>
              </div>
              <div className="flex items-center gap-2.5">
                <StatusBadge status={booking.status} />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void performLookup(booking.booking_reference, mobile.trim() || findPhone.trim())}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Refresh
                </button>
              </div>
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
                {booking.driver ? (
                  <div className="space-y-0.5">
                    <span className="block font-semibold text-slate-900">
                      {booking.driver.full_name} ({booking.driver.languages})
                    </span>
                    {booking.driver.phone && (
                      <a
                        href={`tel:${booking.driver.phone.replace(/[^+\d]/g, '')}`}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" /> {booking.driver.phone}
                      </a>
                    )}
                  </div>
                ) : (
                  <span className="font-semibold text-slate-900">Will be assigned shortly</span>
                )}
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
