import { AnimatePresence, motion } from 'framer-motion';
import { CarFront, ExternalLink, MapPin, Menu, User as UserIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSiteData } from '../context/SiteDataContext';

const NAV_LINKS = [
  { label: 'Book Cab', href: '/#reserve' },
  { label: 'Cars', href: '/#fleet' },
  { label: 'Routes', href: '/#destinations' },
  { label: 'Track Booking', href: '/track' },
  { label: 'Contact', href: '/#contact' },
];

export function Navbar() {
  const { user, logout } = useAuth();
  const { data } = useSiteData();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [locationsOpen, setLocationsOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const brandName = data?.content?.brand_name || 'KGR Travels';
  const rawLocations =
    data?.contact?.locations && data.contact.locations.length > 0
      ? data.contact.locations
      : [data?.contact?.headquarters || 'Chathiram Bus Stand, Trichy, Tamil Nadu'];
  const getMapsUrl = (addr: string) =>
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
  const primaryMapsUrl = getMapsUrl(rawLocations[0]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.hash]);

  const handleNavClick = (href: string) => {
    setMobileOpen(false);
    if (href.startsWith('/#')) {
      const id = href.slice(2);
      if (location.pathname !== '/') {
        navigate('/');
        setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }), 150);
      } else {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }
    navigate(href);
  };

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-all duration-200 bg-white/95 backdrop-blur-md border-b ${
        scrolled ? 'border-slate-200 shadow-sm py-2.5' : 'border-slate-100 py-3'
      }`}
      style={{ paddingTop: scrolled ? 'max(0.625rem, env(safe-area-inset-top))' : 'max(0.75rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 safe-px">
        <div className="flex lg:flex-1 items-center">
          <Link to="/" className="inline-flex items-center gap-2.5 focus:outline-none">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm">
              <CarFront className="h-5 w-5" />
            </span>
            <span className="block text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              {brandName}
            </span>
          </Link>
        </div>

        {/* Desktop Nav */}
        <nav className="hidden lg:flex items-center justify-center gap-6" aria-label="Primary Navigation">
          {NAV_LINKS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNavClick(item.href)}
              className="inline-flex h-9 items-center text-sm font-medium text-slate-600 transition-colors hover:text-blue-700 whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Desktop Actions */}
        <div className="hidden lg:flex lg:flex-1 items-center justify-end gap-2.5 relative">
          {rawLocations.length > 1 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setLocationsOpen((o) => !o)}
                aria-label="Open company locations on Google Maps"
                title="Company Locations"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-orange-600 transition hover:border-orange-300 hover:bg-orange-50"
              >
                <MapPin className="h-4 w-4" />
              </button>
              {locationsOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-elevated z-50">
                  <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Open on Google Maps
                  </p>
                  {rawLocations.map((loc) => (
                    <a
                      key={loc}
                      href={getMapsUrl(loc)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setLocationsOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-blue-700"
                    >
                      <span className="truncate">{loc}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-orange-600" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <a
              href={primaryMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open office location on Google Maps"
              title="Open office location on Google Maps"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-orange-600 transition hover:border-orange-300 hover:bg-orange-50"
            >
              <MapPin className="h-4 w-4" />
            </a>
          )}

          {user ? (
            <>
              <Link
                to="/dashboard"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <UserIcon className="h-3.5 w-3.5 text-blue-700" />
                {user.full_name.split(' ')[0]}
              </Link>
              <button
                type="button"
                onClick={logout}
                className="inline-flex h-9 items-center px-2.5 text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                Sign Out
              </button>
            </>
          ) : (
            <>
              <Link
                to="/login"
                className="inline-flex h-9 items-center px-3.5 text-sm font-semibold text-slate-700 hover:text-blue-700"
              >
                Login
              </Link>
              <button
                type="button"
                onClick={() => handleNavClick('/#reserve')}
                className="inline-flex h-9 items-center rounded-lg bg-blue-700 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-800"
              >
                Book Now
              </button>
            </>
          )}
        </div>

        {/* Mobile Actions */}
        <div className="lg:hidden flex items-center gap-2 relative">
          {rawLocations.length > 1 ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setLocationsOpen((o) => !o)}
                aria-label="Open company locations on Google Maps"
                title="Company Locations"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-orange-600"
              >
                <MapPin className="h-4 w-4" />
              </button>
              {locationsOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-elevated z-50">
                  <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Open on Google Maps
                  </p>
                  {rawLocations.map((loc) => (
                    <a
                      key={loc}
                      href={getMapsUrl(loc)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setLocationsOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <span className="truncate">{loc}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-orange-600" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <a
              href={primaryMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open office location on Google Maps"
              title="Open office location on Google Maps"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-orange-600"
            >
              <MapPin className="h-4 w-4" />
            </a>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-800"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="lg:hidden overflow-hidden border-t border-slate-200 bg-white"
          >
            <div className="flex flex-col gap-1 px-5 py-4">
              {NAV_LINKS.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleNavClick(item.href)}
                  className="py-3 text-left text-sm font-medium text-slate-800 border-b border-slate-100"
                >
                  {item.label}
                </button>
              ))}
              <div className="mt-4 flex flex-col gap-2.5">
                {user ? (
                  <>
                    <Link
                      to="/dashboard"
                      className="flex h-11 items-center justify-center rounded-lg border border-slate-300 text-sm font-semibold text-slate-800"
                    >
                      My Bookings Dashboard
                    </Link>
                    <button
                      type="button"
                      onClick={logout}
                      className="h-11 rounded-lg border border-slate-200 text-sm font-medium text-slate-600"
                    >
                      Sign Out
                    </button>
                  </>
                ) : (
                  <>
                    <Link
                      to="/login"
                      className="flex h-11 items-center justify-center rounded-lg border border-slate-300 text-sm font-semibold text-slate-800"
                    >
                      Customer Login
                    </Link>
                    <Link
                      to="/register"
                      className="flex h-11 items-center justify-center rounded-lg bg-blue-700 text-sm font-semibold text-white"
                    >
                      Create Free Account
                    </Link>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
