import { Instagram, Mail, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';

function WhatsAppIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.82 14.01c-.24.68-1.41 1.3-1.95 1.38-.51.08-1.15.11-1.86-.12-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.29-5.06-4.49-.15-.2-1.21-1.61-1.21-3.07 0-1.46.76-2.18 1.03-2.48.27-.3.59-.38.79-.38.2 0 .4 0 .57.01.18.01.43-.07.67.51.24.59.84 2.04.91 2.19.07.15.12.33.02.53-.1.2-.15.33-.3.51-.15.18-.32.4-.45.54-.15.15-.3.31-.13.61.17.3.76 1.25 1.63 2.03 1.12 1 2.06 1.31 2.36 1.46.3.15.47.12.65-.07.18-.2.74-.86.94-1.15.2-.3.4-.25.67-.15.27.1 1.74.82 2.04.97.3.15.5.22.57.34.07.12.07.7-.17 1.38Z" />
    </svg>
  );
}

export function Footer() {
  const { data } = useSiteData();
  const contact = data?.contact;
  const brand = data?.content?.brand_name || 'KGR Travels';
  const phoneHref = (contact?.phone || '+919790180498').replace(/[^+\d]/g, '') || '+919790180498';
  const waNumber = (contact?.whatsapp || '+919790180498').replace(/[^0-9]/g, '');
  const emailHref = contact?.email || 'bookings@kgrtravels.in';
  const igHref = contact?.instagram || 'https://instagram.com/kgrtravels.trichy';

  return (
    <footer id="contact" className="border-t border-slate-200 bg-white pt-10 pb-8 safe-pb safe-px">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-5 py-5 sm:px-7 sm:py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">{brand}</span>
            <h2 className="mt-0.5 text-xl sm:text-2xl font-bold text-slate-900">Connect With Us</h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href={`tel:${phoneHref}`}
              aria-label="Call KGR Travels"
              title="Call"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-700 text-white shadow-sm transition hover:bg-blue-800"
            >
              <Phone className="h-5 w-5" />
            </a>

            <a
              href={`https://wa.me/${waNumber}?text=${encodeURIComponent('Hello KGR Travels, I would like to book a cab.')}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="WhatsApp KGR Travels"
              title="WhatsApp"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700"
            >
              <WhatsAppIcon className="h-5 w-5" />
            </a>

            <a
              href={`mailto:${emailHref}`}
              aria-label="Email KGR Travels"
              title="Email"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-800 text-white shadow-sm transition hover:bg-slate-900"
            >
              <Mail className="h-5 w-5" />
            </a>

            <a
              href={igHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Instagram KGR Travels"
              title="Instagram"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-pink-600 text-white shadow-sm transition hover:bg-pink-700"
            >
              <Instagram className="h-5 w-5" />
            </a>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-t border-slate-200 pt-5 text-xs text-slate-500">
          <span className="font-semibold text-slate-900 text-sm">{brand}</span>

          <div className="flex flex-wrap items-center gap-5 font-medium">
            <Link to="/track" className="hover:text-blue-700">Track Booking</Link>
            <Link to="/login" className="hover:text-blue-700">Customer Login</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
