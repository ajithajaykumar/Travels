import { motion } from 'framer-motion';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ArrowRight, Briefcase, CheckCircle2, Clock, MapPin, Star, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BookingSection, type BookingPrefill } from '../components/BookingSection';
import { Footer } from '../components/Footer';
import { VehicleModal } from '../components/VehicleModal';
import { useSiteData } from '../context/SiteDataContext';
import { formatMoney } from '../lib/format';
import type { Vehicle } from '../types';

gsap.registerPlugin(ScrollTrigger);

const defaultBookingIntro = 'Request a 4-seater or 6-seater cab online and KGR Travels will confirm your trip.';
const oldBookingIntros = [
  'Comfortable 4-seater & 6-seater cabs with verified drivers, upfront ₹ fares, and instant online booking.',
  'Plan a trip in a 4-seater or 6-seater cab, then call to confirm the fare and pickup time.',
  'Choose a 4-seater or 6-seater cab, then request a ride online or call to book.',
];

export function HomePage() {
  const { data, loading } = useSiteData();
  const heroBgRef = useRef<HTMLImageElement | null>(null);
  const heroContainerRef = useRef<HTMLElement | null>(null);

  const [bookingPrefill, setBookingPrefill] = useState<BookingPrefill | null>(null);
  const [modalVehicle, setModalVehicle] = useState<Vehicle | null>(null);

  const vehicles = data?.vehicles || [];
  const destinations = data?.destinations || [];
  const reviews = data?.reviews || [];
  const content = data?.content;
  const currency = data?.currency || 'INR';
  const savedIntro = content?.hero_subheadline;
  const bookingIntro = savedIntro && !oldBookingIntros.includes(savedIntro) ? savedIntro : defaultBookingIntro;

  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || !heroBgRef.current || !heroContainerRef.current) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(heroBgRef.current, { scale: 1.06 }, { scale: 1.0, duration: 1.4, ease: 'power2.out' });
    }, heroContainerRef);

    return () => ctx.revert();
  }, []);

  const jumpToBooking = (prefill: BookingPrefill = {}) => {
    setBookingPrefill(prefill);
    document.getElementById('reserve')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      {/* 1. Clean Bright Cab Hero */}
      <section
        ref={heroContainerRef}
        className="relative flex min-h-[54vh] sm:min-h-[64vh] items-center pt-24 sm:pt-28 pb-10 overflow-hidden bg-slate-900"
      >
        <img
          ref={heroBgRef}
          src="/images/india-hero-innova.webp"
          alt="KGR Travels outstation and local hourly cabs"
          className="absolute inset-0 h-full w-full object-cover object-center will-change-transform"
          fetchPriority="high"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-slate-950/85 via-slate-900/65 to-slate-900/25" />

        <div className="relative z-10 mx-auto w-full max-w-7xl safe-px">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="max-w-2xl space-y-4"
          >
            <span className="inline-flex items-center gap-2 rounded-full bg-orange-500/95 px-3.5 py-1 text-xs font-semibold uppercase tracking-wide text-white shadow-sm">
              {content?.hero_eyebrow || 'OUTSTATION & LOCAL HOURLY CABS'}
            </span>
            <h1 className="text-3xl sm:text-5xl font-bold leading-tight tracking-tight text-white">
              {content?.hero_headline || 'KGR Travels — AC & Non-AC Rides'}
            </h1>
            <p className="max-w-xl text-sm sm:text-base leading-relaxed text-slate-200">
              {bookingIntro}
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs font-medium text-white/95">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 backdrop-blur-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> AC &amp; Non-AC Cars
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 backdrop-blur-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Verified Drivers
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 backdrop-blur-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Transparent ₹ Billing
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => jumpToBooking()}
                className="rounded-xl bg-orange-600 px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-orange-700"
              >
                Plan Your Cab Ride
              </button>
              <a
                href="#fleet"
                className="rounded-xl border border-white/40 bg-white/15 px-5 py-3 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/25"
              >
                View Fleet &amp; ₹ Rates
              </a>
            </div>
          </motion.div>
        </div>
      </section>

      {/* 2. Prominent Front-Page Booking Form */}
      <BookingSection
        vehicles={vehicles}
        destinations={destinations}
        currency={currency}
        bookingPhone={data?.contact?.phone}
        localMinimumHours={data?.pricing_rules?.find((rule) => rule.trip_type === 'local')?.min_hours}
        loading={loading}
        prefill={bookingPrefill}
      />

      {/* 3. Indian Cab Fleet & Tariff Cards */}
      <section id="fleet" className="py-16 sm:py-20 safe-px bg-white border-y border-slate-200">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Our Fleet</span>
              <h2 className="mt-1 text-2xl sm:text-4xl font-bold text-slate-900">
                Well-Maintained AC &amp; Non-AC Cars
              </h2>
            </div>
            <p className="max-w-md text-sm text-slate-600">
              Choose from Tata Bolt, Maruti Suzuki, Suzuki Tour S, additional 4-seater sedans, and a spacious 6-seater car — all available in AC &amp; Non-AC.
            </p>
          </div>

          {loading ? (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-88 animate-pulse rounded-2xl bg-slate-100" />
              ))}
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {vehicles.map((vehicle, idx) => (
                <motion.article
                  key={vehicle.id}
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.15 }}
                  transition={{ duration: 0.45, delay: idx * 0.06 }}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card transition hover:shadow-elevated"
                >
                  <div
                    className="relative aspect-[16/10] cursor-pointer overflow-hidden bg-slate-100 shrink-0"
                    onClick={() => setModalVehicle(vehicle)}
                  >
                    <img
                      src={vehicle.image_url}
                      alt={vehicle.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute left-3.5 top-3.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-slate-800 shadow-sm">
                        {vehicle.category}
                      </span>
                      <span
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold shadow-sm ${
                          vehicle.is_available
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white'
                        }`}
                      >
                        {vehicle.is_available ? 'Available' : 'Booked'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-lg sm:text-xl font-bold text-slate-900 truncate">{vehicle.name}</h3>
                        <p className="mt-1 text-xs text-slate-600 line-clamp-2 min-h-[2rem]">{vehicle.tagline}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="block text-[11px] font-medium text-slate-500">Outstation</span>
                        <span className="text-lg sm:text-xl font-bold text-blue-700">
                          {formatMoney(vehicle.per_km_rate, currency)}
                        </span>
                        <span className="text-xs text-slate-500">/km</span>
                      </div>
                    </div>

                    <div className="space-y-3 mt-auto">
                      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                        <div>
                          <span className="block text-slate-500">Full Day</span>
                          <span className="font-bold text-slate-900">{formatMoney(vehicle.daily_rate, currency)}</span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Local Hourly</span>
                          <span className="font-bold text-slate-900">{formatMoney(vehicle.hourly_rate, currency)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-3 text-xs font-medium text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-blue-700" /> {vehicle.passenger_capacity} Seats
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Briefcase className="h-3.5 w-3.5 text-blue-700" /> {vehicle.luggage_capacity} Bags
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setModalVehicle(vehicle)}
                            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToBooking({ vehicleId: vehicle.id })}
                            className="inline-flex items-center gap-1 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
                          >
                            Book <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 4. Popular Indian Outstation Routes */}
      <section id="destinations" className="py-16 sm:py-20 safe-px bg-slate-50">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Popular Highway Routes</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-bold text-slate-900">Top Outstation Routes from Trichy</h2>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {destinations.map((dest, idx) => (
              <motion.article
                key={dest.id}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{ duration: 0.45, delay: idx * 0.08 }}
                className="group overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card flex flex-col"
              >
                <div className="relative aspect-[16/10] overflow-hidden bg-slate-100">
                  <img
                    src={dest.image_url}
                    alt={dest.name}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-3.5 top-3.5 rounded-lg bg-white/95 px-3 py-1 text-xs font-semibold text-slate-800 shadow-sm">
                    {dest.region}
                  </span>
                </div>

                <div className="p-5 sm:p-6 flex flex-1 flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-slate-900">{dest.name}</h3>
                    <p className="text-sm text-slate-600">{dest.summary}</p>
                    <div className="flex flex-wrap items-center gap-4 pt-2 text-xs font-medium text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-orange-600" /> {dest.distance_km} km
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-blue-700" /> {dest.estimated_duration}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                    <div>
                      <span className="block text-[11px] text-slate-500">Starts from</span>
                      <span className="text-lg font-bold text-blue-700">
                        {formatMoney(dest.starting_price, currency)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => jumpToBooking({ destination: dest })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700"
                    >
                      Book Route <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Services & Travel Experiences */}
      <section id="experiences" className="py-16 sm:py-20 safe-px bg-white border-y border-slate-200">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Why Choose Us</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-bold text-slate-900">Built for Trichy &amp; Tamil Nadu Travel</h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {(content?.experiences || []).map((exp, idx) => (
              <motion.div
                key={exp.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.08 }}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-50"
              >
                <div className="aspect-[16/10] overflow-hidden shrink-0">
                  <img src={exp.image} alt={exp.title} loading="lazy" className="h-full w-full object-cover" />
                </div>
                <div className="flex-1 p-5 space-y-1.5">
                  <h3 className="text-lg font-bold text-slate-900">{exp.title}</h3>
                  <p className="text-sm text-slate-600">{exp.subtitle}</p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Customer Reviews */}
      <section className="py-16 sm:py-20 safe-px bg-slate-50">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">Traveller Reviews</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-bold text-slate-900">Trusted by Families &amp; Businesses</h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {reviews.slice(0, 6).map((rev, idx) => (
              <motion.blockquote
                key={rev.id}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.06 }}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex gap-1 text-amber-500">
                    {Array.from({ length: rev.rating }).map((_, i) => (
                      <Star key={i} className="h-4 w-4 fill-amber-500" />
                    ))}
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{rev.title}</p>
                  <p className="text-sm leading-relaxed text-slate-600">“{rev.comment}”</p>
                </div>
                <footer className="border-t border-slate-100 pt-3">
                  <p className="text-sm font-bold text-slate-900">{rev.author_name}</p>
                  <p className="text-xs text-slate-500">{rev.author_title}</p>
                </footer>
              </motion.blockquote>
            ))}
          </div>
        </div>
      </section>

      <Footer />

      <VehicleModal
        vehicle={modalVehicle}
        currency={currency}
        onClose={() => setModalVehicle(null)}
        onSelectForBooking={(vehicleId) => jumpToBooking({ vehicleId })}
      />
    </main>
  );
}
