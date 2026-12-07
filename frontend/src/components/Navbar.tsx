import { AnimatePresence, motion } from 'framer-motion';
import { CarFront, ExternalLink, MapPin, Menu, Phone, User as UserIcon, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSiteData } from '../context/SiteDataContext';
import { getBookingPhone } from '../lib/format';

const NAV_LINKS = [
  { label: 'Cars', href: '/#fleet' },
  { label: 'Routes', href: '/#destinations' },
  { label: 'Booking History', href: '/booking-history' },
  { label: 'Contact', href: '/#contact' },
];

const navInteractionClass = 'transition-colors [@media(hover:hover)]:hover:text-blue-700 '
  + 'focus-visible:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const headerControlClass = `rounded-lg ${navInteractionClass}`;

export function Navbar() {
  const { user, logout } = useAuth();
  const { data } = useSiteData();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [locationsOpen, setLocationsOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const isHome = location.pathname === '/';

  const brandName = data?.content?.brand_name || 'KGR Travels';
  const bookingPhone = getBookingPhone(data?.contact?.phone);
  const bookingPhoneLabel = `Call ${brandName} at ${bookingPhone.display}`;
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
    if (href === '/' && isHome) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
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

  const bookingActions = (
    <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
      <button
        type="button"
        onClick={() => handleNavClick('/#reserve')}
        className={`${headerControlClass} inline-flex h-9 items-center whitespace-nowrap px-2 text-xs font-normal text-black sm:px-3 sm:text-sm`}
      >
        Book a Cab
      </button>
      <a
        href={bookingPhone.href}
        aria-label={bookingPhoneLabel}
        className={`${headerControlClass} inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap px-1 text-xs font-normal text-slate-800 sm:gap-2 sm:px-2 sm:text-sm`}
      >
        <Phone className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
        {bookingPhone.display}
      </a>
    </div>
  );

  return (
    <header
      className={isHome ? `home-navbar${scrolled ? ' home-navbar-scrolled' : ''}` : `fixed inset-x-0 top-0 z-50 transition-all duration-200 bg-white/95 backdrop-blur-md border-b ${
        scrolled ? 'border-slate-200 shadow-sm py-2.5' : 'border-slate-100 py-3'
      }`}
      style={isHome ? undefined : { paddingTop: scrolled ? 'max(0.625rem, env(safe-area-inset-top))' : 'max(0.75rem, env(safe-area-inset-top))' }}
    >
      <div className={isHome ? 'home-navbar-inner' : 'mx-auto flex max-w-7xl items-center justify-between gap-2 safe-px sm:gap-4'}>
        {isHome ? (
          <Link to="/" onClick={() => handleNavClick('/')} aria-label={brandName} className="home-brand">
            <span className="home-brand-mark"><img src="/images/kgr-home-mark.webp" alt="" /></span>
            <span className="home-brand-copy"><strong>{brandName}</strong><small>Safe Ride • Happy Journey</small></span>
          </Link>
        ) : (
          <div className="flex min-w-0 items-center lg:flex-1 lg:-translate-x-2">
            <Link to="/" aria-label={brandName} className="inline-flex min-w-0 items-center gap-1.5 focus:outline-none sm:gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm sm:h-9 sm:w-9">
                <CarFront className="h-5 w-5" />
              </span>
              <span className="hidden truncate text-sm font-bold tracking-tight text-slate-900 min-[400px]:block sm:text-lg">
                {brandName}
              </span>
            </Link>
          </div>
        )}

        {/* Desktop Nav */}
        <nav className={isHome ? 'home-nav-links' : 'hidden items-center justify-center gap-2 lg:flex'} aria-label="Primary Navigation">
          {isHome && <button type="button" onClick={() => handleNavClick('/')} aria-current="page" className="home-nav-current">Home</button>}
          {NAV_LINKS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNavClick(item.href)}
              className={isHome ? undefined : `${headerControlClass} inline-flex h-9 items-center whitespace-nowrap px-2 text-sm font-bold text-slate-600`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Desktop Actions */}
        {isHome ? (
          <div className="home-nav-actions">
            <a href={bookingPhone.href} aria-label={bookingPhoneLabel} className="home-nav-phone">
              <Phone aria-hidden="true" /> {bookingPhone.display}
            </a>
            <span className="home-nav-divider" aria-hidden="true" />
            <Link to={user ? '/dashboard' : '/login'} className="home-nav-login">
              <UserIcon aria-hidden="true" /> {user ? 'Dashboard' : 'Login'}
            </Link>
            {user && <button type="button" onClick={logout} className="home-nav-signout">Sign Out</button>}
          </div>
        ) : (
          <div className="relative hidden items-center justify-end gap-2.5 lg:flex lg:flex-1 lg:translate-x-2">
            {rawLocations.length > 1 ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setLocationsOpen((o) => !o)}
                  aria-label="Open company locations on Google Maps"
                  title="Company Locations"
                  className={`${headerControlClass} flex h-9 w-9 items-center justify-center text-orange-600`}
                >
                  <MapPin className="h-4 w-4" />
                </button>
                {locationsOpen && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-elevated z-50">
                    <p className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Open on Google Maps
                    </p>
                    {rawLocations.map((loc) => (
                      <a
                        key={loc}
                        href={getMapsUrl(loc)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setLocationsOpen(false)}
                        className={`${navInteractionClass} flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700`}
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
                className={`${headerControlClass} flex h-9 w-9 items-center justify-center text-orange-600`}
              >
                <MapPin className="h-4 w-4" />
              </a>
            )}

            {user ? (
              <>
                <Link
                  to="/dashboard"
                  className={`${headerControlClass} inline-flex h-9 items-center gap-1.5 px-3.5 text-xs font-bold text-slate-800`}
                >
                  <UserIcon className="h-3.5 w-3.5 text-blue-700" />
                  {user.full_name.split(' ')[0]}
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className={`${headerControlClass} inline-flex h-9 items-center whitespace-nowrap px-2.5 text-xs font-bold text-slate-500`}
                >
                  Sign Out
                </button>
              </>
            ) : (
              <Link to="/login" className={`${headerControlClass} inline-flex h-9 items-center whitespace-nowrap px-2 text-xs font-bold text-slate-600`}>
                Sign in
              </Link>
            )}
            {bookingActions}
          </div>
        )}

        {/* Mobile Actions */}
        <div className={isHome ? 'home-mobile-actions' : 'relative flex shrink-0 items-center gap-1.5 sm:gap-2 lg:hidden'}>
          {isHome ? (
            <a href={bookingPhone.href} aria-label={bookingPhoneLabel} className="home-mobile-phone"><Phone aria-hidden="true" /><span>{bookingPhone.display}</span></a>
          ) : (
            <>
              {rawLocations.length > 1 ? (
                <div className="relative hidden min-[480px]:block">
                  <button
                    type="button"
                    onClick={() => setLocationsOpen((o) => !o)}
                    aria-label="Open company locations on Google Maps"
                    title="Company Locations"
                    className={`${headerControlClass} flex h-10 w-10 items-center justify-center text-orange-600`}
                  >
                    <MapPin className="h-4 w-4" />
                  </button>
                  {locationsOpen && (
                    <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-elevated z-50">
                      <p className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Open on Google Maps
                      </p>
                      {rawLocations.map((loc) => (
                        <a
                          key={loc}
                          href={getMapsUrl(loc)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setLocationsOpen(false)}
                          className={`${navInteractionClass} flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-700`}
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
                  className={`${headerControlClass} hidden h-10 w-10 items-center justify-center text-orange-600 min-[480px]:flex`}
                >
                  <MapPin className="h-4 w-4" />
                </a>
              )}
              {bookingActions}
            </>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className={`${headerControlClass} flex h-9 w-9 items-center justify-center text-slate-800 sm:h-10 sm:w-10`}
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
            className={`lg:hidden overflow-hidden border-t border-slate-200 bg-white${isHome ? ' rounded-b-2xl' : ''}`}
          >
            <div className="flex flex-col gap-1 px-5 py-4">
              {(isHome ? [{ label: 'Home', href: '/' }, ...NAV_LINKS] : NAV_LINKS).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleNavClick(item.href)}
                  className={`${navInteractionClass} border-b border-slate-100 py-3 text-left text-sm font-bold text-slate-800`}
                >
                  {item.label}
                </button>
              ))}
              {rawLocations.map((loc) => (
                <a
                  key={loc}
                  href={getMapsUrl(loc)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${navInteractionClass} flex items-center gap-2 border-b border-slate-100 py-3 text-sm font-bold text-slate-800${isHome ? '' : ' min-[480px]:hidden'}`}
                >
                  <MapPin className="h-4 w-4 shrink-0 text-orange-600" aria-hidden="true" />
                  {loc}
                </a>
              ))}
              <div className="mt-4 flex flex-col gap-2.5">
                {user ? (
                  <>
                    <Link
                      to="/dashboard"
                      className={`${navInteractionClass} flex h-11 items-center justify-center rounded-lg border border-slate-300 text-sm font-bold text-slate-800`}
                    >
                      My Bookings Dashboard
                    </Link>
                    <button
                      type="button"
                      onClick={logout}
                      className={`${navInteractionClass} h-11 rounded-lg border border-slate-200 text-sm font-bold text-slate-600`}
                    >
                      Sign Out
                    </button>
                  </>
                ) : (
                  <Link to="/login" onClick={() => setMobileOpen(false)} className={`${navInteractionClass} py-2 text-sm font-bold text-slate-600`}>
                    Customer sign in
                  </Link>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
