import { motion } from 'framer-motion';
import { ArrowRight, Briefcase, Car, Clock, Headset, IndianRupee, MapPin, ShieldCheck, Star, Users } from 'lucide-react';
import { useState } from 'react';
import { BookingSection, type BookingPrefill } from '../components/BookingSection';
import { Footer } from '../components/Footer';
import { VehicleModal } from '../components/VehicleModal';
import { useSiteData } from '../context/SiteDataContext';
import { formatMoney } from '../lib/format';
import type { Vehicle } from '../types';
import './home.css';

const defaultHeadline = 'KGR Travels — AC & Non-AC Rides';
const defaultBookingIntro = 'Explore the journey with comfort, safety and affordable fares.';
const featuredRoutes = ['Chennai', 'Madurai', 'Rameswaram', 'Coimbatore'];
const oldBookingIntros = [
  'Request a 4-seater or 6-seater cab online and KGR Travels will confirm your trip.',
  'Comfortable 4-seater & 6-seater cabs with verified drivers, upfront ₹ fares, and instant online booking.',
  'Plan a trip in a 4-seater or 6-seater cab, then call to confirm the fare and pickup time.',
  'Choose a 4-seater or 6-seater cab, then request a ride online or call to book.',
];

export function HomePage() {
  const { data, loading } = useSiteData();

  const [bookingPrefill, setBookingPrefill] = useState<BookingPrefill | null>(null);
  const [modalVehicle, setModalVehicle] = useState<Vehicle | null>(null);

  const vehicles = data?.vehicles || [];
  const destinations = data?.destinations || [];
  const reviews = data?.reviews || [];
  const content = data?.content;
  const currency = data?.currency || 'INR';
  const savedIntro = content?.hero_subheadline;
  const bookingIntro = savedIntro && !oldBookingIntros.includes(savedIntro) ? savedIntro : defaultBookingIntro;

  const jumpToBooking = (prefill: BookingPrefill = {}) => {
    setBookingPrefill(prefill);
    document.getElementById('reserve')?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <main className="kgr-home min-h-screen text-slate-900">
      <section id="home" className="home-hero" aria-labelledby="home-headline">
        <div className="home-hero-art" aria-hidden="true">
          <img src="/images/kgr-home-hero.webp" alt="" fetchPriority="high" />
        </div>
        <div className="home-hero-dots" aria-hidden="true" />
        <svg className="home-hero-trail" viewBox="0 0 320 140" aria-hidden="true">
          <path d="M4 131 C65 139 65 104 106 94 C160 65 229 88 285 49" fill="none" stroke="white" strokeOpacity=".84" strokeWidth="2" strokeDasharray="6 6" strokeLinecap="round" />
          <defs><linearGradient id="home-pin-color" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stopColor="#f58b36" /><stop offset=".58" stopColor="#f9dfcc" /><stop offset="1" stopColor="#f8fbff" /></linearGradient></defs>
          <path d="M103 61a12 12 0 0 0-12 12c0 9 12 23 12 23s12-14 12-23a12 12 0 0 0-12-12Zm0 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z" fill="url(#home-pin-color)" fillRule="evenodd" />
          <path d="M301 9a12 12 0 0 0-12 12c0 9 12 23 12 23s12-14 12-23a12 12 0 0 0-12-12Zm0 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10Z" fill="url(#home-pin-color)" fillRule="evenodd" />
        </svg>
        <div className="home-hero-content">
          <span className="home-hero-badge">
            <ShieldCheck aria-hidden="true" />
            {content?.hero_eyebrow && content.hero_eyebrow !== 'OUTSTATION & LOCAL HOURLY CABS'
              ? content.hero_eyebrow : 'Trusted Cab Service in Trichy'}
          </span>
          <h1 id="home-headline">
            {!content?.hero_headline || content.hero_headline === defaultHeadline ? (
              <><em>KGR Travels —</em><br /><strong>AC &amp; Non-AC</strong> Rides</>
            ) : content.hero_headline}
          </h1>
          <p>{bookingIntro}</p>
          <ul className="home-hero-promises">
            <li><ShieldCheck aria-hidden="true" /> Safe &amp; Reliable</li>
            <li><Clock aria-hidden="true" /> On-Time Pickup</li>
            <li><Headset aria-hidden="true" /> 24/7 Support</li>
          </ul>
        </div>
      </section>

      <BookingSection
        vehicles={vehicles}
        destinations={destinations}
        currency={currency}
        bookingPhone={data?.contact?.phone}
        localMinimumHours={data?.pricing_rules?.find((rule) => rule.trip_type === 'local')?.min_hours}
        loading={loading}
        prefill={bookingPrefill}
      />

      <section id="destinations" className="home-discover" aria-labelledby="popular-routes-title">
        <ul className="home-benefits" aria-label="Why ride with KGR Travels">
          <li><Car aria-hidden="true" /><span>Well-Maintained<br className="hidden sm:block" /> Vehicles</span></li>
          <li><Users aria-hidden="true" /><span>Professional Drivers</span></li>
          <li><IndianRupee aria-hidden="true" /><span>Transparent Pricing</span></li>
          <li><Headset aria-hidden="true" /><span>24/7 Customer Support</span></li>
        </ul>
        <div className="home-route-preview">
          <div className="home-route-heading">
            <div>
              <h2 id="popular-routes-title">Popular Routes</h2>
              <p>Book your ride to popular destinations</p>
            </div>
            <a href="#all-routes" className="home-view-routes">View All Routes <ArrowRight aria-hidden="true" /></a>
          </div>
          <div className="home-route-grid">
            {featuredRoutes.map((city, index) => (
              <button key={city} type="button" onClick={() => jumpToBooking({ destinationName: city })} className="home-route-card">
                <span className={`home-route-photo home-route-photo-${index + 1}`} aria-hidden="true" />
                <span className="home-route-caption">
                  <MapPin aria-hidden="true" className="home-route-pin" />
                  <span>Trichy to {city}</span>
                  <span className="home-route-arrow"><ArrowRight aria-hidden="true" /></span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Indian Cab Fleet & Tariff Cards */}
      <section id="fleet" className="home-section-ice scroll-mt-24 py-14 sm:py-20 safe-px">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <span className="home-accent-bar" aria-hidden="true" />
              <span className="text-xs font-bold uppercase tracking-wider text-[#1949e6]">Our Fleet</span>
              <h2 className="mt-1 text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0b285e]">
                Well-Maintained AC &amp; Non-AC Cars
              </h2>
            </div>
            <p className="max-w-md text-sm text-[#455881]">
              Choose from Tata Bolt, Maruti Suzuki, Suzuki Tour S, additional 4-seater sedans, and a spacious 6-seater car — all available in AC &amp; Non-AC.
            </p>
          </div>

          {loading ? (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-88 animate-pulse rounded-2xl bg-[#e4ecff]" />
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
                  className="group flex flex-col overflow-hidden rounded-2xl border border-[#d8e2f6] bg-white shadow-[0_8px_24px_rgba(18,58,130,0.07)] transition hover:shadow-[0_14px_32px_rgba(18,58,130,0.12)]"
                >
                  <div
                    className="relative aspect-[16/10] cursor-pointer overflow-hidden bg-[#eaf0ff] shrink-0"
                    onClick={() => setModalVehicle(vehicle)}
                  >
                    <img
                      src={vehicle.image_url}
                      alt={vehicle.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute left-3.5 top-3.5 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#0b285e] shadow-sm">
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
                        <h3 className="text-lg sm:text-xl font-bold text-[#0b285e] truncate">{vehicle.name}</h3>
                        <p className="mt-1 text-xs text-[#455881] line-clamp-2 min-h-[2rem]">{vehicle.tagline}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="block text-[11px] font-medium text-[#5c6f98]">Outstation</span>
                        <span className="text-lg sm:text-xl font-bold text-[#1949e6]">
                          {formatMoney(vehicle.per_km_rate, currency)}
                        </span>
                        <span className="text-xs text-[#5c6f98]">/km</span>
                      </div>
                    </div>

                    <div className="space-y-3 mt-auto">
                      <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#f4f7fe] border border-[#e6edfc] p-3 text-xs text-[#2b4578]">
                        <div>
                          <span className="block text-[#5c6f98]">Full Day</span>
                          <span className="font-bold text-[#0b285e]">{formatMoney(vehicle.daily_rate, currency)}</span>
                        </div>
                        <div>
                          <span className="block text-[#5c6f98]">Local Hourly</span>
                          <span className="font-bold text-[#0b285e]">{formatMoney(vehicle.hourly_rate, currency)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-3 text-xs font-medium text-[#455881]">
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3.5 w-3.5 text-[#1949e6]" /> {vehicle.passenger_capacity} Seats
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Briefcase className="h-3.5 w-3.5 text-[#1949e6]" /> {vehicle.luggage_capacity} Bags
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setModalVehicle(vehicle)}
                            className="rounded-lg border border-[#c7d5f2] px-3 py-1.5 text-xs font-semibold text-[#0b285e] hover:bg-[#f1f4fd]"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            onClick={() => jumpToBooking({ vehicleId: vehicle.id })}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1949e6] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#143bc2]"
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
      <section id="all-routes" className="home-section-soft scroll-mt-24 py-16 sm:py-20 safe-px">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="home-accent-bar" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#1949e6]">Popular Highway Routes</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0b285e]">Top Outstation Routes from Trichy</h2>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {destinations.map((dest, idx) => (
              <motion.article
                key={dest.id}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.15 }}
                transition={{ duration: 0.45, delay: idx * 0.08 }}
                className="group overflow-hidden rounded-2xl border border-[#d8e2f6] bg-white shadow-[0_8px_24px_rgba(18,58,130,0.07)] flex flex-col"
              >
                <div className="relative aspect-[16/10] overflow-hidden bg-[#eaf0ff]">
                  <img
                    src={dest.image_url}
                    alt={dest.name}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-3.5 top-3.5 rounded-lg bg-white/95 px-3 py-1 text-xs font-semibold text-[#0b285e] shadow-sm">
                    {dest.region}
                  </span>
                </div>

                <div className="p-5 sm:p-6 flex flex-1 flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-[#0b285e]">{dest.name}</h3>
                    <p className="text-sm text-[#455881]">{dest.summary}</p>
                    <div className="flex flex-wrap items-center gap-4 pt-2 text-xs font-medium text-[#455881]">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-[#ff7a14]" /> {dest.distance_km} km
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-[#1949e6]" /> {dest.estimated_duration}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[#e8eefc] pt-4">
                    <div>
                      <span className="block text-[11px] text-[#5c6f98]">Starts from</span>
                      <span className="text-lg font-bold text-[#1949e6]">
                        {formatMoney(dest.starting_price, currency)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => jumpToBooking({ destination: dest })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff6a04] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e85b05]"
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
      <section id="experiences" className="home-section-ice py-16 sm:py-20 safe-px">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="home-accent-bar" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#1949e6]">Why Choose Us</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0b285e]">Built for Trichy &amp; Tamil Nadu Travel</h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {(content?.experiences || []).map((exp, idx) => (
              <motion.div
                key={exp.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.08 }}
                className="flex flex-col overflow-hidden rounded-2xl border border-[#d8e2f6] bg-white shadow-[0_8px_24px_rgba(18,58,130,0.06)]"
              >
                <div className="aspect-[16/10] overflow-hidden shrink-0">
                  <img src={exp.image} alt={exp.title} loading="lazy" className="h-full w-full object-cover" />
                </div>
                <div className="flex-1 p-5 space-y-1.5">
                  <h3 className="text-lg font-bold text-[#0b285e]">{exp.title}</h3>
                  <p className="text-sm text-[#455881]">{exp.subtitle}</p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Customer Reviews */}
      <section className="home-section-soft py-16 sm:py-20 safe-px">
        <div className="mx-auto max-w-7xl">
          <div className="mb-10">
            <span className="home-accent-bar" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#1949e6]">Traveller Reviews</span>
            <h2 className="mt-1 text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0b285e]">Trusted by Families &amp; Businesses</h2>
          </div>

          <div className="grid gap-6 md:grid-cols-3">
            {reviews.slice(0, 6).map((rev, idx) => (
              <motion.blockquote
                key={rev.id}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45, delay: idx * 0.06 }}
                className="flex flex-col justify-between rounded-2xl border border-[#d8e2f6] bg-white p-6 shadow-[0_8px_24px_rgba(18,58,130,0.07)] space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex gap-1 text-amber-500">
                    {Array.from({ length: rev.rating }).map((_, i) => (
                      <Star key={i} className="h-4 w-4 fill-amber-500" />
                    ))}
                  </div>
                  <p className="text-sm font-semibold text-[#0b285e]">{rev.title}</p>
                  <p className="text-sm leading-relaxed text-[#455881]">“{rev.comment}”</p>
                </div>
                <footer className="border-t border-[#e8eefc] pt-3">
                  <p className="text-sm font-bold text-[#0b285e]">{rev.author_name}</p>
                  <p className="text-xs text-[#5c6f98]">{rev.author_title}</p>
                </footer>
              </motion.blockquote>
            ))}
          </div>
        </div>
      </section>

      <Footer />

      {modalVehicle && (
        <VehicleModal
          vehicle={modalVehicle}
          vehicles={vehicles}
          currency={currency}
          onClose={() => setModalVehicle(null)}
          onSelectVehicle={(nextVehicle) => setModalVehicle(nextVehicle)}
          onSelectForBooking={(vehicleId) => jumpToBooking({ vehicleId })}
        />
      )}
    </main>
  );
}
