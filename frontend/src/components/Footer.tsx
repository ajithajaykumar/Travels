import { Instagram, Mail, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';
import { getBookingPhone } from '../lib/format';
import { WhatsAppIcon } from './WhatsAppIcon';

export function Footer() {
  const { data } = useSiteData();
  const contact = data?.contact;
  const brand = data?.content?.brand_name || 'KGR Travels';
  const phone = getBookingPhone(contact?.phone);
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
              href={phone.href}
              aria-label="Call KGR Travels"
              title="Call"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-700 text-white shadow-sm transition hover:bg-blue-800"
            >
              <Phone className="h-5 w-5" />
            </a>

            <a
              href={`https://wa.me/${waNumber}?text=${encodeURIComponent('Hello KGR Travels, I have a travel enquiry.')}`}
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
            <Link to="/booking-history" className="hover:text-blue-700">Booking History</Link>
            <Link to="/track" className="hover:text-blue-700">Track Booking</Link>
            <Link to="/login" className="hover:text-blue-700">Customer Login</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
