import { Briefcase, Check, ChevronLeft, ChevronRight, Users, X } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { formatMoney } from '../lib/format';
import type { Vehicle } from '../types';
import { pauseSmoothScroll } from './SmoothScroll';

interface VehicleModalProps {
  vehicle: Vehicle;
  vehicles?: Vehicle[];
  currency: string;
  onClose: () => void;
  onSelectVehicle?: (vehicle: Vehicle) => void;
  onSelectForBooking: (vehicleId: string) => void;
}

const buttonClass =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/95 text-[#0b285e] shadow-md transition hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#1949e6]';

export function VehicleModal({
  vehicle,
  vehicles,
  currency,
  onClose,
  onSelectVehicle,
  onSelectForBooking,
}: VehicleModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [galleryIndex, setGalleryIndex] = useState(0);

  const fleetList = vehicles && vehicles.length > 0 ? vehicles : [vehicle];
  const canCycleVehicles = Boolean(onSelectVehicle) && fleetList.length > 1;
  const activeVehicleIndex = Math.max(
    0,
    fleetList.findIndex((item) => item.id === vehicle.id)
  );

  const images = vehicle.gallery_urls.length > 0 ? vehicle.gallery_urls : [vehicle.image_url];
  const displayImage = canCycleVehicles ? vehicle.image_url : images[galleryIndex % images.length];

  const totalSlides = canCycleVehicles ? fleetList.length : images.length;
  const currentSlide = canCycleVehicles ? activeVehicleIndex : galleryIndex % images.length;

  const goToSlide = (targetIndex: number) => {
    if (canCycleVehicles && onSelectVehicle) {
      const normalized = (targetIndex + fleetList.length) % fleetList.length;
      onSelectVehicle(fleetList[normalized]);
      setGalleryIndex(0);
      return;
    }
    setGalleryIndex((targetIndex + images.length) % images.length);
  };

  const rates = [
    { label: 'Local hourly', price: `${formatMoney(vehicle.hourly_rate, currency)} / hr` },
    { label: 'Full day', price: formatMoney(vehicle.daily_rate, currency) },
    { label: 'Outstation', price: `${formatMoney(vehicle.per_km_rate, currency)} / km` },
  ];

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const root = document.documentElement;
    const { overflow, scrollbarGutter } = root.style;
    const resume = pauseSmoothScroll();
    root.style.overflow = 'hidden';
    root.style.scrollbarGutter = 'stable';
    modal.showModal();

    return () => {
      modal.close();
      root.style.overflow = overflow;
      root.style.scrollbarGutter = scrollbarGutter;
      resume?.();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (totalSlides <= 1) return;
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          goToSlide(currentSlide + 1);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          goToSlide(currentSlide - 1);
        }
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-6xl overflow-hidden rounded-2xl border border-[#d8e2f6] bg-white p-0 shadow-elevated backdrop:bg-slate-900/70 backdrop:backdrop-blur-sm sm:w-[calc(100%-3rem)]"
    >
      <div className="relative grid md:min-h-[400px] lg:min-h-[430px] md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] [@media(orientation:landscape)_and_(min-width:600px)]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close vehicle details"
          className={`${buttonClass} absolute right-2.5 top-2.5 z-10 sm:right-3.5 sm:top-3.5`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="relative h-[clamp(12rem,32dvh,16rem)] overflow-hidden bg-[#0b214b] md:h-auto [@media(max-height:460px)_and_(max-width:599px)]:h-[clamp(5rem,22dvh,7rem)] [@media(orientation:landscape)_and_(min-width:600px)]:h-auto">
          <img
            src={displayImage}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-2xl opacity-75"
          />
          <div className="pointer-events-none absolute inset-0 bg-slate-900/15" aria-hidden="true" />
          <img
            src={displayImage}
            alt={vehicle.name}
            className="relative z-[1] h-full w-full object-contain"
          />
          {totalSlides > 1 && (
            <div className="absolute inset-x-3 bottom-3 z-10 flex items-end justify-between gap-2 sm:inset-x-4 sm:bottom-4">
              <div className="flex flex-wrap items-center rounded-full bg-slate-900/75 px-1.5 py-0.5 backdrop-blur-sm">
                {(canCycleVehicles ? fleetList : images).map((entry, index) => {
                  const key = typeof entry === 'string' ? entry + index : entry.id;
                  const label = typeof entry === 'string' ? `View image ${index + 1}` : `View ${entry.name}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => goToSlide(index)}
                      aria-label={label}
                      aria-current={index === currentSlide ? 'true' : undefined}
                      className="grid h-6 w-5 place-items-center rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                    >
                      <span
                        className={`h-1.5 rounded-full transition-all ${
                          index === currentSlide ? 'w-4 bg-white' : 'w-1.5 bg-white/60 hover:bg-white/85'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => goToSlide(currentSlide - 1)}
                  aria-label={canCycleVehicles ? 'Previous car' : 'Previous image'}
                  className={buttonClass}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => goToSlide(currentSlide + 1)}
                  aria-label={canCycleVehicles ? 'Next car' : 'Next image'}
                  className={buttonClass}
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-3 p-4 sm:gap-4 sm:p-6 md:px-7 md:py-7 [@media(max-height:460px)]:!gap-2 [@media(max-height:460px)]:!p-3">
          <div className="md:pr-10 [@media(orientation:landscape)_and_(min-width:600px)]:pr-10">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold text-[#1949e6]">{vehicle.category}</p>
              {canCycleVehicles && (
                <span className="rounded-md bg-[#eef2fc] px-2 py-0.5 text-[11px] font-semibold text-[#455881]">
                  {currentSlide + 1} / {totalSlides}
                </span>
              )}
            </div>
            <h3 id={titleId} className="mt-1 text-xl font-extrabold tracking-tight text-[#0b285e] sm:text-2xl">
              {vehicle.name}
            </h3>
          </div>

          <p className="text-xs leading-relaxed text-[#455881] sm:text-sm [@media(max-height:460px)]:!text-xs [@media(max-height:460px)]:line-clamp-2">
            {vehicle.tagline}
          </p>

          <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs font-semibold text-[#2b4578]">
            <span className="flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5 text-[#1949e6]" aria-hidden="true" /> {vehicle.passenger_capacity} seats + driver
            </span>
            <span className="flex items-center gap-1.5">
              <Briefcase className="h-3.5 w-3.5 text-[#1949e6]" aria-hidden="true" /> {vehicle.luggage_capacity} bags
            </span>
            <span>{vehicle.specs?.powertrain || 'AC & Non-AC'}</span>
          </div>

          {vehicle.specs?.amenities && vehicle.specs.amenities.length > 0 && (
            <ul className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-[#2b4578] [@media(max-height:350px)]:hidden">
              {vehicle.specs.amenities.map((amenity) => (
                <li key={amenity} className="flex items-start gap-1.5">
                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>{amenity}</span>
                </li>
              ))}
            </ul>
          )}

          <dl className="grid grid-cols-3 gap-2 rounded-xl border border-[#e6edfc] bg-[#f4f7fe] px-3 py-3 text-xs sm:px-3.5">
            {rates.map(({ label, price }) => (
              <div key={label} className="min-w-0">
                <dt className="text-[#5c6f98]">{label}</dt>
                <dd className="mt-0.5 break-words font-bold text-[#0b285e]">{price}</dd>
              </div>
            ))}
          </dl>

          <button
            type="button"
            disabled={!vehicle.is_available}
            onClick={() => {
              onClose();
              requestAnimationFrame(() => onSelectForBooking(vehicle.id));
            }}
            className="mt-auto min-h-11 w-full rounded-xl bg-[#1949e6] px-4 text-sm font-semibold text-white transition hover:bg-[#143bc2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1949e6] disabled:opacity-40"
          >
            {vehicle.is_available ? 'Book This Vehicle' : 'Currently Unavailable'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
