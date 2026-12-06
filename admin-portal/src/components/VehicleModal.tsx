import { AnimatePresence, motion } from 'framer-motion';
import { Briefcase, Check, ChevronLeft, ChevronRight, Users, X } from 'lucide-react';
import { useState } from 'react';
import { formatMoney } from '../lib/format';
import type { Vehicle } from '../types';

interface VehicleModalProps {
  vehicle: Vehicle | null;
  currency: string;
  onClose: () => void;
  onSelectForBooking: (vehicleId: string) => void;
}

export function VehicleModal({ vehicle, currency, onClose, onSelectForBooking }: VehicleModalProps) {
  const [activeIndex, setActiveIndex] = useState(0);

  if (!vehicle) return null;

  const images = vehicle.gallery_urls.length > 0 ? vehicle.gallery_urls : [vehicle.image_url];
  const currentImg = images[activeIndex % images.length];

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 sm:p-6 backdrop-blur-sm"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={vehicle.name}
      >
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.25 }}
          onClick={(e) => e.stopPropagation()}
          className="relative max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-elevated border border-slate-200"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close vehicle details"
            className="absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow hover:bg-white"
          >
            <X className="h-4 w-4" />
          </button>

          {/* Gallery */}
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100">
            <img src={currentImg} alt={vehicle.name} className="h-full w-full object-cover" />
            {images.length > 1 && (
              <div className="absolute inset-x-4 bottom-4 flex items-center justify-between">
                <div className="flex gap-1.5">
                  {images.map((img, idx) => (
                    <button
                      key={img + idx}
                      type="button"
                      onClick={() => setActiveIndex(idx)}
                      className={`h-2 rounded-full transition-all ${
                        idx === activeIndex % images.length ? 'w-7 bg-blue-600' : 'w-2 bg-white/75'
                      }`}
                      aria-label={`View image ${idx + 1}`}
                    />
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveIndex((i) => (i - 1 + images.length) % images.length)}
                    aria-label="Previous image"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveIndex((i) => (i + 1) % images.length)}
                    aria-label="Next image"
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-slate-800 shadow"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-12">
            <div className="md:col-span-7 space-y-4">
              <span className="inline-block rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                {vehicle.category}
              </span>
              <h3 className="text-2xl sm:text-3xl font-bold text-slate-900">{vehicle.name}</h3>
              <p className="text-sm text-slate-600">{vehicle.tagline}</p>

              <div className="flex flex-wrap gap-3 pt-1 text-xs font-medium text-slate-700">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <Users className="h-3.5 w-3.5 text-blue-700" /> {vehicle.passenger_capacity} Seats + Driver
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <Briefcase className="h-3.5 w-3.5 text-blue-700" /> {vehicle.luggage_capacity} Bags
                </span>
                {vehicle.specs?.powertrain && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
                    {vehicle.specs.powertrain}
                  </span>
                )}
              </div>

              {vehicle.specs?.amenities && vehicle.specs.amenities.length > 0 && (
                <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {vehicle.specs.amenities.map((a) => (
                    <div key={a} className="flex items-center gap-2 text-xs text-slate-700">
                      <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>{a}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="md:col-span-5 flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-5 space-y-4">
              <div className="space-y-3 text-sm">
                <div className="flex justify-between border-b border-slate-200 pb-2">
                  <span className="text-slate-600">Local Hourly Rate</span>
                  <span className="font-bold text-slate-900">{formatMoney(vehicle.hourly_rate, currency)} / hr</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 pb-2">
                  <span className="text-slate-600">Full-Day Package</span>
                  <span className="font-bold text-slate-900">{formatMoney(vehicle.daily_rate, currency)}</span>
                </div>
                <div className="flex justify-between border-b border-slate-200 pb-2">
                  <span className="text-slate-600">Outstation Per Km</span>
                  <span className="font-bold text-slate-900">{formatMoney(vehicle.per_km_rate, currency)} / km</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Cab Options</span>
                  <span className="font-bold text-slate-900">AC &amp; Non-AC</span>
                </div>
              </div>

              <button
                type="button"
                disabled={!vehicle.is_available}
                onClick={() => {
                  onSelectForBooking(vehicle.id);
                  onClose();
                }}
                className="w-full rounded-xl bg-blue-700 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:opacity-40"
              >
                {vehicle.is_available ? 'Book This Vehicle' : 'Currently Unavailable'}
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
