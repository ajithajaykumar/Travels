import { motion } from 'framer-motion';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Crosshair,
  MapPin,
  Share2,
  ShieldCheck,
  Snowflake,
  Users,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ApiError, apiRequest } from '../lib/api';
import { formatMoney } from '../lib/format';
import type { Booking, Destination, Vehicle } from '../types';
import { StatusBadge } from './StatusBadge';

const TRICHY_PICKUP_PRESETS = [
  'Chathiram Bus Stand, Trichy',
  'Central Bus Stand, Trichy',
  'Srirangam, Trichy',
  'Thillai Nagar, Trichy',
  'Woraiyur, Trichy',
  'Cantonment, Trichy',
];

interface BookingSectionProps {
  vehicles: Vehicle[];
  destinations: Destination[];
  currency: string;
  selectedVehicleId: string;
  selectedDestinationText?: string;
  selectedDestinationId?: string;
  onSelectVehicleId: (id: string) => void;
}

export function BookingSection({
  vehicles,
  destinations,
  currency,
  selectedVehicleId,
  selectedDestinationText,
  selectedDestinationId,
  onSelectVehicleId,
}: BookingSectionProps) {
  const { user, refreshUser } = useAuth();
  const todayStr = new Date().toISOString().split('T')[0];

  const [tripType, setTripType] = useState<'local' | 'outstation'>('outstation');
  const [acType, setAcType] = useState<'AC' | 'Non-AC'>('AC');
  const [pickupLocation, setPickupLocation] = useState('');
  const [destination, setDestination] = useState('');
  const [destinationId, setDestinationId] = useState<string>('');
  const [travelDate, setTravelDate] = useState(todayStr);
  const [returnDate, setReturnDate] = useState('');
  const [pickupTime, setPickupTime] = useState('09:00');
  const [passengers, setPassengers] = useState(3);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [requirements, setRequirements] = useState('');
  const [showExtras, setShowExtras] = useState(false);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPhone, setAuthPhone] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [locating, setLocating] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [quote, setQuote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<Booking | null>(null);

  useEffect(() => {
    if (!selectedVehicleId && vehicles.length > 0) {
      onSelectVehicleId(vehicles[0].id);
    }
  }, [vehicles, selectedVehicleId, onSelectVehicleId]);

  useEffect(() => {
    if (selectedDestinationText) {
      setDestination(selectedDestinationText);
      setTripType('outstation');
    }
    if (selectedDestinationId) {
      setDestinationId(selectedDestinationId);
    }
  }, [selectedDestinationText, selectedDestinationId]);

  useEffect(() => {
    if (user) {
      setCustomerName((prev) => prev || user.full_name);
      setCustomerPhone((prev) => prev || user.phone || '');
      setCustomerEmail((prev) => prev || user.email);
    }
  }, [user]);

  useEffect(() => {
    if (!selectedVehicleId || !travelDate || !pickupTime) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiRequest<{ quoted_price: string; currency: string }>('/bookings/quote', {
          method: 'POST',
          body: JSON.stringify({
            trip_type: tripType,
            vehicle_id: selectedVehicleId,
            destination_id: destinationId || null,
            travel_date: travelDate,
            return_date: returnDate || null,
            pickup_time: pickupTime,
          }),
        });
        if (!cancelled) setQuote(res.quoted_price);
      } catch {
        if (!cancelled) setQuote(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tripType, selectedVehicleId, destinationId, travelDate, returnDate, pickupTime]);

  const activeVehicle = vehicles.find((v) => v.id === selectedVehicleId);

  const handleUseCurrentLocation = () => {
    if (!('geolocation' in navigator)) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`
          );
          if (res.ok) {
            const data = await res.json();
            const label = data.display_name?.split(',').slice(0, 3).join(', ');
            setPickupLocation(label || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
          } else {
            setPickupLocation(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
          }
        } catch {
          setPickupLocation(`${latitude.toFixed(4)}, ${longitude.toFixed(4)}`);
        } finally {
          setLocating(false);
        }
      },
      () => {
        setError('Unable to access GPS location. Please type your pickup address.');
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const submitBookingRequest = async (overrideUser?: { full_name: string; phone: string | null; email: string }) => {
    setSubmitting(true);
    setError(null);
    try {
      const combinedRequirements = [`Cabin: ${acType}`, requirements.trim()]
        .filter(Boolean)
        .join(' | ');

      const finalName = customerName || overrideUser?.full_name || user?.full_name || '';
      const finalPhone = customerPhone || overrideUser?.phone || user?.phone || '';
      const finalEmail = customerEmail || overrideUser?.email || user?.email || '';

      const booking = await apiRequest<Booking>('/bookings', {
        method: 'POST',
        body: JSON.stringify({
          trip_type: tripType,
          pickup_location: pickupLocation,
          destination,
          destination_id: destinationId || null,
          travel_date: travelDate,
          return_date: returnDate || null,
          pickup_time: pickupTime,
          passengers,
          vehicle_id: selectedVehicleId,
          customer_name: finalName,
          customer_phone: finalPhone,
          customer_email: finalEmail,
          requirements: combinedRequirements || null,
        }),
      });
      setConfirmedBooking(booking);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setAuthEmail(customerEmail);
          setAuthName(customerName);
          setAuthPhone(customerPhone);
          setAuthTab('login');
          setAuthModalOpen(true);
        } else {
          setError(err.errors?.[0]?.message || err.detail);
        }
      } else {
        setError('Unable to complete booking. Please verify all details.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (activeVehicle && passengers > activeVehicle.passenger_capacity) {
      setError(`${activeVehicle.name} accommodates up to ${activeVehicle.passenger_capacity} passengers.`);
      return;
    }

    if (!user) {
      setAuthEmail(customerEmail);
      setAuthName(customerName);
      setAuthPhone(customerPhone);
      setAuthError(null);
      setAuthInfo(null);
      setAuthTab('login');
      setAuthModalOpen(true);
      return;
    }

    await submitBookingRequest();
  };

  const handleInlineAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    setAuthLoading(true);
    try {
      if (authTab === 'login') {
        const res = await apiRequest<{ user: { full_name: string; phone: string | null; email: string } | null }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: authEmail, password: authPassword }),
        });
        const me = await refreshUser();
        const activeUser = me || res.user || undefined;
        setAuthModalOpen(false);
        await submitBookingRequest(activeUser);
      } else {
        await apiRequest('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email: authEmail,
            full_name: authName,
            phone: authPhone,
            password: authPassword,
          }),
        });
        setAuthInfo('Account created! Please verify your email link, then log in below to confirm your booking.');
        setAuthTab('login');
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setAuthTab('login');
          setAuthError('An account with this email already exists. Please log in to continue.');
        } else {
          setAuthError(err.errors?.[0]?.message || err.detail);
        }
      } else {
        setAuthError('Authentication failed. Please try again.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCopyRef = async () => {
    if (!confirmedBooking || !navigator.clipboard) return;
    await navigator.clipboard.writeText(confirmedBooking.booking_reference);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 2000);
  };

  const handleShareBooking = async () => {
    if (!confirmedBooking || !navigator.share) return;
    try {
      await navigator.share({
        title: `KGR Travels Booking ${confirmedBooking.booking_reference}`,
        text: `${confirmedBooking.vehicle?.name || 'Cab'}: ${confirmedBooking.pickup_location} → ${confirmedBooking.destination_text} on ${confirmedBooking.travel_date}`,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  return (
    <section id="reserve" className="relative py-8 sm:py-12 safe-px">
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Quick Cab Booking
            </h2>
          </div>
          {quote && (
            <div className="inline-flex items-center gap-2.5 self-start sm:self-auto rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2">
              <span className="text-xs font-medium text-blue-800">Est. Fare</span>
              <span className="text-lg font-bold text-blue-900">{formatMoney(quote, currency)}</span>
            </div>
          )}
        </div>

        {confirmedBooking ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-card space-y-5"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Booking Submitted</p>
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-bold text-slate-900">{confirmedBooking.booking_reference}</h3>
                    <button
                      type="button"
                      onClick={handleCopyRef}
                      aria-label="Copy booking reference"
                      className="rounded-md border border-slate-200 p-1 text-slate-500 hover:text-blue-700"
                    >
                      {copiedRef ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
              <StatusBadge status={confirmedBooking.status} />
            </div>

            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <span className="block text-xs text-slate-500">Cab</span>
                <span className="font-semibold text-slate-900">{confirmedBooking.vehicle?.name}</span>
              </div>
              <div>
                <span className="block text-xs text-slate-500">Route</span>
                <span className="font-semibold text-slate-900">
                  {confirmedBooking.pickup_location} → {confirmedBooking.destination_text}
                </span>
              </div>
              <div>
                <span className="block text-xs text-slate-500">Estimated Fare</span>
                <span className="text-base font-bold text-blue-700">
                  {formatMoney(confirmedBooking.quoted_price, confirmedBooking.currency)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <Link
                to={`/track?ref=${encodeURIComponent(confirmedBooking.booking_reference)}&email=${encodeURIComponent(confirmedBooking.customer_email)}`}
                className="rounded-xl bg-blue-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-blue-800"
              >
                Track Booking
              </Link>
              {'share' in navigator && (
                <button
                  type="button"
                  onClick={handleShareBooking}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Share2 className="h-3.5 w-3.5" /> Share
                </button>
              )}
              {user && (
                <Link
                  to="/dashboard"
                  className="rounded-xl border border-slate-300 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-50"
                >
                  My Bookings
                </Link>
              )}
              <button
                type="button"
                onClick={() => setConfirmedBooking(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs sm:text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Book Another
              </button>
            </div>
          </motion.div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-card space-y-4"
          >
            {/* Compact Trip Type & AC / Non-AC Segmented Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div role="radiogroup" aria-label="Trip type" className="inline-flex rounded-xl bg-slate-100 p-1">
                {(
                  [
                    { id: 'outstation', label: 'Outstation', icon: MapPin },
                    { id: 'local', label: 'Local Hourly', icon: Clock },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={tripType === id}
                    onClick={() => setTripType(id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition ${
                      tripType === id
                        ? 'bg-blue-700 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              <div role="radiogroup" aria-label="Cabin type" className="inline-flex rounded-xl bg-slate-100 p-1">
                {(['AC', 'Non-AC'] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={acType === option}
                    onClick={() => setAcType(option)}
                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      acType === option
                        ? 'bg-orange-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Snowflake className="h-3.5 w-3.5" />
                    {option}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-700">
                {error}
              </div>
            )}

            {/* Compact 2-Row Grid */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Pickup *</label>
                <div className="relative">
                  <input
                    required
                    value={pickupLocation}
                    onChange={(e) => setPickupLocation(e.target.value)}
                    list="trichy-pickups"
                    autoComplete="street-address"
                    enterKeyHint="next"
                    placeholder="Pickup landmark"
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white pl-3 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                  <button
                    type="button"
                    onClick={handleUseCurrentLocation}
                    disabled={locating}
                    title="Use current GPS location"
                    aria-label="Use current GPS location"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                  >
                    <Crosshair className={`h-4 w-4 ${locating ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                <datalist id="trichy-pickups">
                  {TRICHY_PICKUP_PRESETS.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Destination *</label>
                <input
                  required
                  value={destination}
                  onChange={(e) => {
                    setDestination(e.target.value);
                    const matched = destinations.find(
                      (d) => d.name.toLowerCase() === e.target.value.toLowerCase()
                    );
                    setDestinationId(matched ? matched.id : '');
                  }}
                  list="india-destinations"
                  enterKeyHint="next"
                  placeholder={tripType === 'local' ? 'City area' : 'Drop city'}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
                <datalist id="india-destinations">
                  {destinations.map((d) => (
                    <option key={d.id} value={d.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Car *</label>
                <select
                  required
                  value={selectedVehicleId}
                  onChange={(e) => onSelectVehicleId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.passenger_capacity}S) · {formatMoney(v.per_km_rate, currency)}/km
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-5 gap-2">
                <div className="col-span-3">
                  <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700">
                    <Calendar className="h-3 w-3 text-blue-700" /> Date *
                  </label>
                  <input
                    type="date"
                    required
                    min={todayStr}
                    value={travelDate}
                    onChange={(e) => setTravelDate(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2.5 text-xs sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="col-span-2">
                  <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700">
                    <Clock className="h-3 w-3 text-blue-700" /> Time *
                  </label>
                  <input
                    type="time"
                    required
                    value={pickupTime}
                    onChange={(e) => setPickupTime(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-2 text-xs sm:text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Name *</label>
                <input
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  autoComplete="name"
                  enterKeyHint="next"
                  placeholder="Full name"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Mobile *</label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  pattern="[+\d\s\-()]{10,20}"
                  required
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  enterKeyHint="next"
                  placeholder="10-digit mobile"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email *</label>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  required
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  enterKeyHint="send"
                  placeholder="you@example.com"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-slate-700">
                  <Users className="h-3 w-3 text-blue-700" /> Seats *
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={activeVehicle?.passenger_capacity || 6}
                  required
                  value={passengers}
                  onChange={(e) => setPassengers(Number(e.target.value))}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {showExtras && (
              <div className="grid gap-3 sm:grid-cols-3 pt-1">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Return Date</label>
                  <input
                    type="date"
                    min={travelDate || todayStr}
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Trip Notes</label>
                  <input
                    type="text"
                    maxLength={1000}
                    value={requirements}
                    onChange={(e) => setRequirements(e.target.value)}
                    placeholder="Optional luggage carrier or pickup landmark..."
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowExtras((s) => !s)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                >
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showExtras ? 'rotate-180' : ''}`} />
                  {showExtras ? 'Hide optional fields' : 'Return date / notes'}
                </button>
                <span className="hidden sm:inline-flex items-center gap-1 text-xs text-slate-500">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  AC &amp; Non-AC · Server ₹ quote
                </span>
              </div>

              <button
                type="submit"
                disabled={submitting || !selectedVehicleId}
                className="h-10 w-full sm:w-auto rounded-xl bg-orange-600 px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-700 disabled:opacity-50"
              >
                {submitting ? 'Booking...' : user ? 'Confirm Cab Booking' : 'Sign In & Book Cab'}
              </button>
            </div>
          </form>
        )}

        {authModalOpen && !user && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-elevated space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {authTab === 'login' ? 'Log In to Book Your Cab' : 'Create Account to Book'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {authTab === 'login'
                      ? 'Already have an account? Log in to confirm your trip.'
                      : 'New to KGR Travels? Sign up first — existing users can log in.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-2 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => { setAuthTab('login'); setAuthError(null); }}
                  className={`rounded-lg py-2 transition ${authTab === 'login' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600'}`}
                >
                  Existing User · Log In
                </button>
                <button
                  type="button"
                  onClick={() => { setAuthTab('register'); setAuthError(null); }}
                  className={`rounded-lg py-2 transition ${authTab === 'register' ? 'bg-blue-700 text-white shadow-sm' : 'text-slate-600'}`}
                >
                  New User · Sign Up
                </button>
              </div>

              {authError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {authError}
                </div>
              )}
              {authInfo && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {authInfo}
                </div>
              )}

              <form onSubmit={handleInlineAuth} className="space-y-3">
                {authTab === 'register' && (
                  <>
                    <input
                      required
                      value={authName}
                      onChange={(e) => setAuthName(e.target.value)}
                      autoComplete="name"
                      placeholder="Full Name"
                      className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      value={authPhone}
                      onChange={(e) => setAuthPhone(e.target.value)}
                      placeholder="Mobile Number"
                      className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </>
                )}

                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="Email Address"
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <input
                  type="password"
                  autoComplete={authTab === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={authTab === 'login' ? undefined : 8}
                  maxLength={128}
                  aria-describedby={authTab === 'login' ? undefined : 'booking-password-hint'}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="Password"
                  className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                {authTab !== 'login' && (
                  <p id="booking-password-hint" className="text-xs text-slate-600">At least 8 characters, one uppercase letter, and one special character.</p>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="h-10 w-full rounded-xl bg-orange-600 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
                >
                  {authLoading
                    ? 'Please wait...'
                    : authTab === 'login'
                      ? 'Log In & Confirm Booking'
                      : 'Create Account'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
