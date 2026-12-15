import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, Crosshair, MapPin, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, apiRequest } from '../lib/api';
import { rememberBooking } from '../lib/bookingHistory';
import { formatMoney } from '../lib/format';
import type { Destination, Vehicle } from '../types';
import { PickupTimeField } from './PickupTimeField';

const STEPS = ['Trip Details', 'Car and Fare', 'Request a Cab'];
const TRIP_TYPES = [
  { value: 'one-way', label: 'One-Way', detail: 'Outstation' },
  { value: 'round-trip', label: 'Round-Trip', detail: 'Outstation' },
  { value: 'local', label: 'Local Hourly', detail: '' },
] as const;
const PICKUPS = [
  'Chathiram Bus Stand, Trichy',
  'Central Bus Stand, Trichy',
  'Trichy Junction',
  'Srirangam, Trichy',
  'Thillai Nagar, Trichy',
  'Woraiyur, Trichy',
  'Cantonment, Trichy',
];

const fieldClass = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15';
const primaryClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-orange-700 px-5 py-2 text-sm font-semibold text-white transition hover:bg-orange-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 disabled:opacity-60';
const backClass = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100';
const requestClass = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-700 px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-60';
const indiaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' });
const displayDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});

type TripType = (typeof TRIP_TYPES)[number]['value'];
type Step = 0 | 1 | 2;
type Fare = { quoted_price: string; currency: string };

export interface BookingPrefill {
  vehicleId?: string;
  destination?: Destination;
  destinationName?: string;
}

interface BookingSectionProps {
  vehicles: Vehicle[];
  destinations: Destination[];
  currency: string;
  bookingPhone?: string;
  localMinimumHours?: number;
  loading: boolean;
  prefill: BookingPrefill | null;
}

function openInputPicker(event: MouseEvent<HTMLInputElement>) {
  try {
    event.currentTarget.showPicker?.();
  } catch {
    // Keep the browser's built-in input controls available if opening the picker is blocked.
  }
}

export function BookingSection({
  vehicles, destinations, currency, localMinimumHours, loading, prefill,
}: BookingSectionProps) {
  const today = indiaDate.format(new Date());
  const heading = useRef<HTMLHeadingElement>(null);
  const focusStep = useRef(false);
  const requestInFlight = useRef(false);
  const requestAttempt = useRef<{ details: string; id: string } | null>(null);
  const appliedPrefill = useRef<BookingPrefill | null>(null);
  const successOk = useRef<HTMLButtonElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [tripType, setTripType] = useState<TripType>('one-way');
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [travelDate, setTravelDate] = useState('');
  const [pickupTime, setPickupTime] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [hours, setHours] = useState('');
  const [passengers, setPassengers] = useState(2);
  const [vehicleId, setVehicleId] = useState('');
  const [cabin, setCabin] = useState('AC');
  const [error, setError] = useState('');
  const [locatingField, setLocatingField] = useState<'pickup' | 'destination' | null>(null);
  const [fareResult, setFareResult] = useState<{ request: string; fare: Fare | null } | null>(null);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [bookingSuccessOpen, setBookingSuccessOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');

  useEffect(() => {
    // Run once per "Book" click (each click makes a new prefill object), not on every step change.
    if (!prefill || prefill === appliedPrefill.current || requestInFlight.current) return;
    appliedPrefill.current = prefill;
    if (prefill.vehicleId) setVehicleId(prefill.vehicleId);
    const routeName = prefill.destination?.name || prefill.destinationName;
    if (routeName) {
      setDestination(routeName);
      setTripType((current) => current === 'local' ? 'one-way' : current);
    }
    setError('');
    setBookingSuccessOpen(false);
    setRequestError('');
    setSearchParams((prev) => {
      if (!prev.has('step')) return prev;
      const next = new URLSearchParams(prev);
      next.delete('step');
      return next;
    }, { replace: true });
  }, [prefill, setSearchParams]);

  useEffect(() => {
    if (!bookingSuccessOpen) return;
    successOk.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBookingSuccessOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bookingSuccessOpen]);

  const eligibleVehicles = vehicles.filter((vehicle) => vehicle.is_available && vehicle.passenger_capacity >= passengers);
  const car = eligibleVehicles.find((vehicle) => vehicle.id === vehicleId);
  const rawStep = Number(searchParams.get('step'));
  const hasTripInputs =
    pickup.trim().length >= 3 &&
    Boolean(travelDate) &&
    Boolean(pickupTime) &&
    (tripType !== 'round-trip' || Boolean(returnDate)) &&
    (tripType === 'local' ? Number(hours) >= 1 : destination.trim().length >= 2);
  const step: Step =
    rawStep === 2 && hasTripInputs && Boolean(car)
      ? 2
      : rawStep >= 1 && hasTripInputs
        ? 1
        : 0;

  useEffect(() => {
    if (focusStep.current) {
      focusStep.current = false;
      heading.current?.focus();
    }
  }, [step]);
  const knownRoute = destinations.find((route) => route.name.toLowerCase() === destination.trim().toLowerCase());
  const local = tripType === 'local';
  const roundTrip = tripType === 'round-trip';
  const canEstimate = local ? Number(hours) === localMinimumHours : !roundTrip && Boolean(knownRoute);
  const quoteRequest = step > 0 && car && canEstimate ? JSON.stringify({
    trip_type: local ? 'local' : 'outstation',
    vehicle_id: car.id,
    destination_id: local ? null : knownRoute?.id,
    travel_date: travelDate,
    pickup_time: pickupTime,
  }) : null;

  useEffect(() => {
    if (!quoteRequest) return;
    const controller = new AbortController();
    apiRequest<Fare>('/bookings/quote', { method: 'POST', body: quoteRequest, signal: controller.signal })
      .then((fare) => {
        if (!controller.signal.aborted) setFareResult({ request: quoteRequest, fare });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFareResult({ request: quoteRequest, fare: null });
      });
    return () => controller.abort();
  }, [quoteRequest]);

  const currentFare = fareResult?.request === quoteRequest ? fareResult.fare : null;
  const farePending = Boolean(quoteRequest && fareResult?.request !== quoteRequest);
  const positiveFare = currentFare && Number(currentFare.quoted_price) > 0;
  const fareLabel = positiveFare ? formatMoney(currentFare.quoted_price, currentFare.currency || currency) : 'Fare to be confirmed';

  function goTo(next: Step) {
    setError('');
    setRequestError('');
    focusStep.current = true;
    setSearchParams((prev) => {
      const updated = new URLSearchParams(prev);
      if (next === 0) {
        updated.delete('step');
      } else {
        updated.set('step', String(next));
      }
      return updated;
    });
  }

  function continueFromTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pickup.trim().length < 3 || (!local && destination.trim().length < 2)) {
      setError(local ? 'Enter a pickup address or landmark.' : 'Enter a pickup and destination.');
      return;
    }
    const pickupAt = Date.parse(`${travelDate}T${pickupTime}:00+05:30`);
    if (!Number.isFinite(pickupAt) || pickupAt <= Date.now()) {
      setError('Choose a pickup time in the future (India time).');
      return;
    }
    if (roundTrip && returnDate < travelDate) {
      setError('The return date must be on or after the pickup date.');
      return;
    }
    goTo(1);
  }

  function continueFromCar(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (car) goTo(2);
  }

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!car || requestInFlight.current) return;
    setRequestError('');
    const name = customerName.trim();
    const mobile = customerPhone.trim();
    const digits = mobile.replace(/\D/g, '');
    if (name.length < 2) {
      setRequestError('Enter your name.');
      return;
    }
    if (!/^[+\d\s\-()]+$/.test(mobile) || digits.length < 10 || digits.length > 15) {
      setRequestError('Enter a valid 10-digit mobile number (you can add +91).');
      return;
    }

    const details = {
      trip_type: local ? 'local' : 'outstation',
      pickup_location: pickup.trim(),
      destination: local ? 'Local hourly hire' : destination.trim(),
      destination_id: local ? null : knownRoute?.id ?? null,
      travel_date: travelDate,
      pickup_time: pickupTime,
      return_date: roundTrip ? returnDate : null,
      local_hours: local ? Number(hours) : null,
      passengers,
      vehicle_id: car.id,
      customer_name: name,
      customer_phone: mobile,
      customer_email: customerEmail.trim().toLowerCase(),
      requirements: local ? `Cabin: ${cabin} | Hours needed: ${hours}` : `Cabin: ${cabin}`,
    };
    const serialized = JSON.stringify(details);
    requestInFlight.current = true;
    setSendingRequest(true);
    try {
      if (requestAttempt.current?.details !== serialized) {
        requestAttempt.current = { details: serialized, id: crypto.randomUUID() };
      }
      const receipt = await apiRequest<{ booking_reference: string }>('/bookings/request', {
        method: 'POST',
        body: JSON.stringify({ ...details, request_id: requestAttempt.current.id }),
      });
      rememberBooking({ reference: receipt.booking_reference, travelDate });
      requestAttempt.current = null;
      setPickup('');
      setDestination('');
      setTravelDate('');
      setPickupTime('');
      setReturnDate('');
      setHours('');
      setVehicleId('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerEmail('');
      setBookingSuccessOpen(true);
      setSearchParams((prev) => {
        if (!prev.has('step')) return prev;
        const next = new URLSearchParams(prev);
        next.delete('step');
        return next;
      }, { replace: true });
    } catch (err) {
      const message = err instanceof ApiError ? err.errors?.[0]?.message || err.detail : '';
      setRequestError(message.replace(/^Value error, /, '') || 'The request could not be sent. Please try again.');
    } finally {
      requestInFlight.current = false;
      setSendingRequest(false);
    }
  }

  function fillCurrentLocation(target: 'pickup' | 'destination') {
    const fieldLabel = target === 'pickup' ? 'pickup' : 'destination';
    if (!navigator.geolocation) {
      setError(`Enter your ${fieldLabel} address or landmark.`);
      return;
    }
    const initialValue = target === 'pickup' ? pickup : destination;
    const updateField = target === 'pickup' ? setPickup : setDestination;
    setLocatingField(target);
    setError('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const { latitude, longitude } = coords;
      const coordinates = `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
      let address = coordinates;
      try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}`);
        if (response.ok) {
          const data = await response.json();
          address = data.display_name?.split(',').slice(0, 3).join(', ') || coordinates;
        }
      } catch {
        // Coordinates still describe the location when reverse lookup is unavailable.
      }
      updateField((current) => (current === initialValue ? address : current));
      setLocatingField(null);
    }, () => {
      setError(`Location is unavailable. Enter your ${fieldLabel} address or landmark.`);
      setLocatingField(null);
    }, { timeout: 8000 });
  }

  return (
    <section id="reserve" aria-labelledby="cab-booking-title" className="home-booking scroll-mt-24">
      <div className="home-booking-panel">
        <header className="home-booking-header">
          <CalendarDays className="home-booking-calendar" aria-hidden="true" />
          <div>
            <h2 id="cab-booking-title">Book a Cab</h2>
            <p>Get an instant fare estimate and request your ride</p>
          </div>
          <span className="home-booking-quick"><Zap aria-hidden="true" /> Quick • Easy • Hassle Free</span>
        </header>
        <ol aria-label="Booking steps" className="home-booking-steps">
          {STEPS.map((label, index) => (
            <li key={label} aria-current={step === index ? 'step' : undefined}>
              <span aria-hidden="true" className="home-step-number">{index + 1}</span>
              <span>{label}</span>
            </li>
          ))}
        </ol>
        <h3 ref={heading} tabIndex={-1} className={step === 0 ? 'sr-only' : 'mb-4 scroll-mt-24 text-lg font-bold text-slate-900 focus:outline-none'}>{STEPS[step]}</h3>

        {step === 0 && (
          <form className="home-trip-form" onSubmit={continueFromTrip}>
            <fieldset className="home-trip-type min-w-0">
              <legend className="sr-only">Trip Type</legend>
              <div className="home-trip-type-row">
                <span className="home-trip-type-label" aria-hidden="true">Trip Type</span>
                <div className="home-trip-options">
                  {TRIP_TYPES.map(({ value, label, detail }) => (
                    <label key={value} className="min-w-0 cursor-pointer">
                      <input type="radio" name="cab-trip-type" value={value} checked={tripType === value} onChange={() => setTripType(value)} className="peer sr-only" />
                      <span className="home-trip-option peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2">
                        <span>{label}</span>
                        {detail && <span>{detail}</span>}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>

            <div className="home-trip-field">
              <label htmlFor="cab-pickup">From</label>
              <div className="home-input-wrap">
                <button
                  type="button"
                  aria-label="Use current location"
                  title="Use current location"
                  disabled={locatingField !== null}
                  onClick={() => fillCurrentLocation('pickup')}
                  className="home-pickup-location"
                >
                  {locatingField === 'pickup' ? <Crosshair className="animate-spin" aria-hidden="true" /> : <MapPin aria-hidden="true" />}
                </button>
                <input id="cab-pickup" aria-label="Pickup location" list="cab-pickup-presets" value={pickup} onChange={(event) => setPickup(event.target.value)} required maxLength={255} placeholder="Pickup Location" className="home-field home-field-leading" />
              </div>
              <datalist id="cab-pickup-presets">{PICKUPS.map((place) => <option key={place} value={place} />)}</datalist>
            </div>

            {local ? (
              <label className="home-trip-field">
                Hours needed
                <input type="number" min={1} max={24} value={hours} onChange={(event) => setHours(event.target.value)} placeholder={localMinimumHours ? `e.g. ${localMinimumHours}` : 'e.g. 4'} required className="home-field" />
              </label>
            ) : (
              <div className="home-trip-field">
                <label htmlFor="cab-destination">To</label>
                <div className="home-input-wrap">
                  <button
                    type="button"
                    aria-label="Use current drop-off location"
                    title="Use current drop-off location"
                    disabled={locatingField !== null}
                    onClick={() => fillCurrentLocation('destination')}
                    className="home-pickup-location"
                  >
                    {locatingField === 'destination' ? <Crosshair className="animate-spin" aria-hidden="true" /> : <MapPin aria-hidden="true" />}
                  </button>
                  <input id="cab-destination" aria-label="Destination" list="cab-destination-presets" value={destination} onChange={(event) => setDestination(event.target.value)} required maxLength={255} placeholder="Destination" className="home-field home-field-leading" />
                </div>
                <datalist id="cab-destination-presets">{destinations.map((route) => <option key={route.id} value={route.name} />)}</datalist>
              </div>
            )}

            <label className="home-trip-field">
              Date
              <span className="home-input-wrap">
                <CalendarDays className="home-field-icon" aria-hidden="true" />
                <input aria-label="Pickup date" type="date" min={today} value={travelDate} onClick={openInputPicker} onChange={(event) => setTravelDate(event.target.value)} required className={`home-field home-field-leading home-date-field ${travelDate ? '' : 'home-date-empty'}`} />
                {!travelDate && <span className="home-date-placeholder" aria-hidden="true">Select Date</span>}
              </span>
            </label>

            <PickupTimeField travelDate={travelDate} value={pickupTime} onChange={setPickupTime} />
            {roundTrip && (
              <label className="home-trip-field home-return-date">
                Return date
                <input type="date" min={travelDate || today} value={returnDate} onClick={openInputPicker} onChange={(event) => setReturnDate(event.target.value)} required className="home-field" />
              </label>
            )}
            <button type="submit" className="home-check-fare">Check Fare <ArrowRight aria-hidden="true" /></button>
            {error && <p role="alert" className="home-trip-error text-sm font-medium text-rose-700">{error}</p>}
          </form>
        )}

        {step === 1 && (
          <form className="space-y-4" onSubmit={continueFromCar}>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm font-semibold text-slate-700">
                Passengers
                <input type="number" min={1} max={16} value={passengers || ''} onChange={(event) => setPassengers(Number(event.target.value))} required className={fieldClass} />
              </label>
              {eligibleVehicles.length > 0 ? (
                <label className="text-sm font-semibold text-slate-700">
                  Car
                  <select value={car?.id || ''} onChange={(event) => setVehicleId(event.target.value)} required className={fieldClass}>
                    <option value="" disabled>Choose a car</option>
                    {eligibleVehicles.map((vehicle) => (
                      <option key={vehicle.id} value={vehicle.id}>{vehicle.name} · {vehicle.passenger_capacity} seats</option>
                    ))}
                  </select>
                </label>
              ) : (
                <p className="self-center text-sm text-slate-600">{loading ? 'Loading cars…' : `No cars are listed for ${passengers} ${passengers === 1 ? 'passenger' : 'passengers'}. Change your trip details to try again.`}</p>
              )}
              <label className="text-sm font-semibold text-slate-700">
                AC preference
                <select value={cabin} onChange={(event) => setCabin(event.target.value)} className={fieldClass}>
                  <option>AC</option>
                  <option>Non-AC</option>
                </select>
              </label>
            </div>

            {car && (
              <div aria-live="polite" className="rounded-xl border border-blue-100 bg-blue-50 p-3.5">
                <p className="text-sm font-semibold text-blue-900">{farePending ? 'Checking estimate…' : positiveFare ? `Estimated fare ${fareLabel}` : fareLabel}</p>
                <p className="mt-1 text-sm text-blue-900">KGR Travels will confirm the final fare and availability.</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" onClick={() => goTo(0)} className={backClass}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
              <button type="submit" disabled={!car} className={primaryClass}>Review trip <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              Review your trip and enter your contact details. KGR Travels will confirm availability and the final fare.
            </p>
            <dl className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="font-semibold text-slate-600">{TRIP_TYPES.find(({ value }) => value === tripType)?.label}</dt>
                <dd className="break-words text-slate-900">{pickup.trim()}{local ? ` · ${hours} ${hours === '1' ? 'hour' : 'hours'}` : ` to ${destination.trim()}`}</dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-600">Pickup time</dt>
                <dd className="text-slate-900">{displayDate.format(new Date(`${travelDate}T00:00:00+05:30`))} at {pickupTime} IST</dd>
                {roundTrip && <dd className="text-slate-900">Return {displayDate.format(new Date(`${returnDate}T00:00:00+05:30`))}</dd>}
              </div>
              <div>
                <dt className="font-semibold text-slate-600">Car preference</dt>
                <dd className="text-slate-900">{car?.name || 'Car unavailable'} · {cabin} · {passengers} {passengers === 1 ? 'passenger' : 'passengers'}</dd>
              </div>
              <div aria-live="polite">
                <dt className="font-semibold text-slate-600">Estimated fare</dt>
                <dd className="text-slate-900">{farePending ? 'Checking estimate…' : fareLabel}</dd>
              </div>
            </dl>
            <form onSubmit={submitRequest} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-sm font-semibold text-slate-700">
                  Name
                  <input autoComplete="name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} minLength={2} maxLength={120} required className={fieldClass} />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Mobile number
                  <input type="tel" inputMode="tel" autoComplete="tel" placeholder="10-digit mobile" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={32} required className={fieldClass} />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Email
                  <input type="email" autoComplete="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} maxLength={254} required className={fieldClass} />
                </label>
              </div>
              {!car && <p role="alert" className="text-sm font-medium text-rose-700">Go back to choose an available car.</p>}
              {requestError && <p role="alert" className="text-sm font-medium text-rose-700">{requestError}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button type="button" disabled={sendingRequest} onClick={() => goTo(1)} className={backClass}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
                <button type="submit" disabled={!car || sendingRequest} className={primaryClass}>{sendingRequest ? 'Sending request…' : 'Send cab request'}</button>
              </div>
            </form>
          </div>
        )}
      </div>

      {bookingSuccessOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="booking-success-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
        >
          <div className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4 text-center">
            <button
              type="button"
              onClick={() => setBookingSuccessOpen(false)}
              aria-label="Close popup"
              className="absolute right-3.5 top-3.5 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h3 id="booking-success-title" className="text-xl font-bold text-slate-900">
              Booking sent to KGR Travels successfully
            </h3>
            <p className="text-sm text-slate-600">
              KGR Travels will contact you to confirm the cab and fare. Your booking is saved on this device: open
              My Bookings to see your reference ID, booking details and live status.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link to="/booking-history" className={requestClass}>My Bookings</Link>
              <button
                ref={successOk}
                type="button"
                onClick={() => setBookingSuccessOpen(false)}
                className={primaryClass}
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
