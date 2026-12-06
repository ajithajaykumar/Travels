import { ArrowLeft, ArrowRight, Clock, Crosshair, Phone } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type Ref } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiRequest } from '../lib/api';
import { rememberBooking, trackingPath } from '../lib/bookingHistory';
import { formatMoney, getBookingPhone } from '../lib/format';
import type { Destination, Vehicle } from '../types';
import { BookingReferenceCard } from './BookingReferenceCard';

const STEPS = ['Trip details', 'Car and fare', 'Request a cab'];
const TRIP_TYPES = [
  { value: 'one-way', label: 'One-way outstation' },
  { value: 'round-trip', label: 'Round-trip outstation' },
  { value: 'local', label: 'Local hourly' },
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
const pickupTimeRequired = 'Choose a pickup time (IST).';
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

function openDatePicker(event: MouseEvent<HTMLInputElement>) {
  try {
    event.currentTarget.showPicker?.();
  } catch {
    // The date input retains its built-in interaction if the browser blocks opening the picker.
  }
}

export function BookingSection({
  vehicles, destinations, currency, bookingPhone, localMinimumHours, loading, prefill,
}: BookingSectionProps) {
  const today = indiaDate.format(new Date());
  const phone = getBookingPhone(bookingPhone);
  const heading = useRef<HTMLHeadingElement>(null);
  const pickupTimeField = useRef<HTMLButtonElement>(null);
  const focusStep = useRef(false);
  const requestInFlight = useRef(false);
  const requestAttempt = useRef<{ details: string; id: string } | null>(null);
  const [step, setStep] = useState<Step>(0);
  const [tripType, setTripType] = useState<TripType>('one-way');
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [travelDate, setTravelDate] = useState(today);
  const [pickupTime, setPickupTime] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [hours, setHours] = useState('');
  const [passengers, setPassengers] = useState(2);
  const [vehicleId, setVehicleId] = useState('');
  const [cabin, setCabin] = useState('AC');
  const [error, setError] = useState('');
  const [locating, setLocating] = useState(false);
  const [fareResult, setFareResult] = useState<{ request: string; fare: Fare | null } | null>(null);
  const [sendingRequest, setSendingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [bookingReference, setBookingReference] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');

  useEffect(() => {
    if (!prefill || requestInFlight.current) return;
    if (prefill.vehicleId) setVehicleId(prefill.vehicleId);
    if (prefill.destination) {
      setDestination(prefill.destination.name);
      setTripType((current) => current === 'local' ? 'one-way' : current);
    }
    setError('');
    setBookingReference('');
    setRequestError('');
    setStep(0);
  }, [prefill]);

  useEffect(() => {
    if (focusStep.current) {
      focusStep.current = false;
      heading.current?.focus();
    }
  }, [step, bookingReference]);

  const eligibleVehicles = vehicles.filter((vehicle) => vehicle.is_available && vehicle.passenger_capacity >= passengers);
  const car = eligibleVehicles.find((vehicle) => vehicle.id === vehicleId);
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
    setStep(next);
  }

  function continueFromTrip(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pickup.trim().length < 3 || (!local && destination.trim().length < 2)) {
      setError(local ? 'Enter a pickup address or landmark.' : 'Enter a pickup and destination.');
      return;
    }
    if (!pickupTime) {
      setError(pickupTimeRequired);
      pickupTimeField.current?.focus();
      return;
    }
    if (Date.parse(`${travelDate}T${pickupTime}:00+05:30`) <= Date.now()) {
      setError('Choose a pickup time in the future (India time).');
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
    if (name.length < 2 || digits.length < 8 || digits.length > 15) {
      setRequestError('Enter your name and a valid mobile number.');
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
      focusStep.current = true;
      setBookingReference(receipt.booking_reference);
      requestAttempt.current = null;
    } catch (err) {
      setRequestError(err instanceof ApiError ? err.errors?.[0]?.message || err.detail : 'The request could not be sent. Please try again.');
    } finally {
      requestInFlight.current = false;
      setSendingRequest(false);
    }
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setError('Enter your pickup address or landmark.');
      return;
    }
    setLocating(true);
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
        // Coordinates still describe the pickup when the address lookup is unavailable.
      }
      setPickup((current) => current === pickup ? address : current);
      setLocating(false);
    }, () => {
      setError('Location is unavailable. Enter your pickup address or landmark.');
      setLocating(false);
    }, { timeout: 8000 });
  }

  return (
    <section id="reserve" aria-labelledby="cab-booking-title" className="scroll-mt-20 py-8 sm:py-12 safe-px">
      <div className="mx-auto max-w-3xl">
        <h2 id="cab-booking-title" className="mb-5 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Book a cab</h2>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card sm:p-6">
          <ol aria-label="Booking steps" className="mb-5 grid grid-cols-3 gap-2 border-b border-slate-200 pb-4 sm:gap-4">
            {STEPS.map((label, index) => (
              <li key={label} aria-current={step === index ? 'step' : undefined} className={`flex items-center gap-2 text-xs font-semibold sm:text-sm ${step === index ? 'text-blue-800' : 'text-slate-600'}`}>
                <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${step === index ? 'bg-blue-700 text-white' : 'bg-slate-100'}`}>{index + 1}</span>
                {label}
              </li>
            ))}
          </ol>
          <h3 ref={heading} tabIndex={-1} className="mb-4 scroll-mt-24 text-lg font-bold text-slate-900 focus:outline-none">{bookingReference ? 'Request received' : STEPS[step]}</h3>

          {step === 0 && (
            <form className="space-y-4" onSubmit={continueFromTrip}>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold text-slate-700">Trip type</legend>
                <div className="flex flex-wrap gap-2">
                  {TRIP_TYPES.map(({ value, label }) => (
                    <label key={value} className="cursor-pointer">
                      <input type="radio" name="cab-trip-type" value={value} checked={tripType === value} onChange={() => setTripType(value)} className="peer sr-only" />
                      <span className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 text-sm text-slate-700 peer-checked:border-blue-700 peer-checked:bg-blue-50 peer-checked:text-blue-900 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2">{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="cab-pickup" className="text-sm font-semibold text-slate-700">Pickup</label>
                  <div className="relative">
                    <input id="cab-pickup" list="cab-pickup-presets" value={pickup} onChange={(event) => setPickup(event.target.value)} required maxLength={255} placeholder="Address or landmark" className={`${fieldClass} pr-12`} />
                    <button type="button" aria-label="Use current location" title="Use current location" disabled={locating} onClick={useCurrentLocation} className="absolute inset-y-1 right-0 flex w-11 items-center justify-center rounded-r-xl text-blue-700 hover:bg-blue-50 disabled:opacity-50">
                      <Crosshair className={`h-4 w-4 ${locating ? 'animate-spin' : ''}`} aria-hidden="true" />
                    </button>
                  </div>
                  <datalist id="cab-pickup-presets">{PICKUPS.map((place) => <option key={place} value={place} />)}</datalist>
                </div>

                {local ? (
                  <label className="text-sm font-semibold text-slate-700">
                    Hours needed
                    <input type="number" min={1} max={24} value={hours} onChange={(event) => setHours(event.target.value)} placeholder={localMinimumHours ? `e.g. ${localMinimumHours}` : 'e.g. 4'} required className={fieldClass} />
                  </label>
                ) : (
                  <label className="text-sm font-semibold text-slate-700">
                    Destination
                    <input list="cab-destination-presets" value={destination} onChange={(event) => setDestination(event.target.value)} required maxLength={255} placeholder="City or popular route" className={fieldClass} />
                    <datalist id="cab-destination-presets">{destinations.map((route) => <option key={route.id} value={route.name} />)}</datalist>
                  </label>
                )}

                <label className="min-w-0 text-sm font-semibold text-slate-700">
                  Pickup date
                  <input type="date" min={today} value={travelDate} onClick={openDatePicker} onChange={(event) => setTravelDate(event.target.value)} required className={`${fieldClass} cursor-pointer`} />
                </label>
                <PickupTimeField
                  value={pickupTime}
                  onChange={(value) => {
                    setPickupTime(value);
                    if (error === pickupTimeRequired) setError('');
                  }}
                  triggerRef={pickupTimeField}
                  invalid={error === pickupTimeRequired}
                />
                {roundTrip && (
                  <label className="min-w-0 text-sm font-semibold text-slate-700">
                    Return date
                    <input type="date" min={travelDate || today} value={returnDate} onChange={(event) => setReturnDate(event.target.value)} required className={fieldClass} />
                  </label>
                )}
                <label className="text-sm font-semibold text-slate-700">
                  Passengers
                  <input type="number" min={1} max={16} value={passengers || ''} onChange={(event) => setPassengers(Number(event.target.value))} required className={fieldClass} />
                </label>
              </div>

              {error && <p role="alert" className="text-sm font-medium text-rose-700">{error}</p>}
              <div className="flex justify-end">
                <button type="submit" className={primaryClass}>Choose a car <ArrowRight className="h-4 w-4" aria-hidden="true" /></button>
              </div>
            </form>
          )}

          {step === 1 && (
            <form className="space-y-4" onSubmit={continueFromCar}>
              <div className="grid gap-3 sm:grid-cols-2">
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
              <p className="text-sm text-slate-700">{bookingReference
                ? 'KGR Travels will call you to confirm availability and the final fare.'
                : 'Review your trip and enter your contact details. KGR Travels will confirm availability and the final fare.'}</p>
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
              {bookingReference ? (
                <div className="space-y-3">
                  <BookingReferenceCard reference={bookingReference} />
                  <div className="flex flex-wrap gap-2">
                    <Link to={trackingPath(bookingReference)} className={requestClass}>Track your request</Link>
                    <Link to="/booking-history" className={requestClass}>Booking history</Link>
                    <button type="button" onClick={() => { setBookingReference(''); goTo(0); }} className={backClass}>Plan another ride</button>
                  </div>
                  <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                    <Phone className="h-4 w-4" aria-hidden="true" />
                    <a href={phone.href} className="font-semibold text-blue-800 hover:underline" aria-label={`Call for booking enquiries at ${phone.display}`}>Call for booking enquiries · {phone.display}</a>
                  </p>
                </div>
              ) : (
                <form onSubmit={submitRequest} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="text-sm font-semibold text-slate-700">
                      Name
                      <input autoComplete="name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} minLength={2} maxLength={120} required className={fieldClass} />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">
                      Mobile number
                      <input type="tel" autoComplete="tel" value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} maxLength={32} required className={fieldClass} />
                    </label>
                    <label className="text-sm font-semibold text-slate-700">
                      Email for tracking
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
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

interface PickupTimeFieldProps {
  value: string;
  onChange: (value: string) => void;
  triggerRef: Ref<HTMLButtonElement>;
  invalid: boolean;
}

const timeOptions = Array.from({ length: 60 }, (_, number) => String(number).padStart(2, '0'));

function PickupTimeField({ value, onChange, triggerRef, invalid }: PickupTimeFieldProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [hour, setHour] = useState('');
  const [minute, setMinute] = useState('00');

  function openPicker(event: MouseEvent<HTMLButtonElement>) {
    const [selectedHour, selectedMinute = '00'] = value.split(':');
    setHour(selectedHour);
    setMinute(selectedMinute);
    event.currentTarget.focus();
    dialog.current?.showModal();
  }

  return (
    <div className="min-w-0 text-sm font-semibold text-slate-700">
      <span id="cab-pickup-time-label">Pickup time (IST)</span>
      <button
        ref={triggerRef}
        type="button"
        aria-labelledby="cab-pickup-time-label cab-pickup-time-value"
        aria-haspopup="dialog"
        aria-controls="cab-time-picker"
        aria-invalid={invalid || undefined}
        onClick={openPicker}
        className={`${fieldClass} flex items-center justify-between gap-3 text-left`}
      >
        <span id="cab-pickup-time-value" className={value ? undefined : 'text-slate-500'}>{value || 'Select time'}</span>
        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        id="cab-time-picker"
        aria-labelledby="cab-time-picker-title"
        className="m-auto w-[calc(100%-2rem)] max-w-xs rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-card backdrop:bg-slate-900/40"
      >
        <h4 id="cab-time-picker-title" className="mb-4 text-lg font-bold">Choose pickup time (IST)</h4>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-slate-700">
            Hour (24-hour)
            <select value={hour} onChange={(event) => setHour(event.target.value)} className={fieldClass}>
              <option value="" disabled>Select hour</option>
              {timeOptions.slice(0, 24).map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <label className="text-slate-700">
            Minute
            <select value={minute} onChange={(event) => setMinute(event.target.value)} className={fieldClass}>
              {timeOptions.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={backClass} onClick={() => dialog.current?.close()}>Cancel</button>
          <button type="button" className={primaryClass} disabled={!hour} onClick={() => {
            onChange(`${hour}:${minute}`);
            dialog.current?.close();
          }}>Set time</button>
        </div>
      </dialog>
    </div>
  );
}
