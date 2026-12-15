import { motion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  Bell,
  CalendarCheck,
  Car,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Globe,
  IndianRupee,
  MapPin,
  Menu,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Star,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { StatusBadge } from '../components/StatusBadge';
import { ChangePasswordCard } from '../components/admin/ChangePasswordCard';
import { ReauthModal } from '../components/admin/ReauthModal';
import { useAuth } from '../context/AuthContext';
import { useSiteData } from '../context/SiteDataContext';
import { ApiError, apiRequest } from '../lib/api';
import { formatMoney } from '../lib/format';
import { slugFor } from '../lib/slug';
import type {
  Booking,
  ContactInfo,
  Destination,
  Driver,
  HomepageContent,
  NotificationItem,
  PricingRule,
  Review,
  User,
  Vehicle,
} from '../types';

type AdminModule =
  | 'analytics'
  | 'bookings'
  | 'customers'
  | 'vehicles'
  | 'drivers'
  | 'destinations'
  | 'pricing'
  | 'reviews'
  | 'contact'
  | 'content'
  | 'admins'
  | 'settings';

const VALID_MODULES = new Set<AdminModule>([
  'analytics',
  'bookings',
  'customers',
  'vehicles',
  'drivers',
  'destinations',
  'pricing',
  'reviews',
  'contact',
  'content',
  'admins',
  'settings',
]);

interface NavGroup {
  title: string;
  items: Array<{
    id: AdminModule;
    label: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Operations',
    items: [
      { id: 'analytics', label: 'Command Center', subtitle: 'Live KPIs, revenue & trip activity', icon: BarChart3 },
      { id: 'bookings', label: 'Bookings', subtitle: 'Manage, edit & assign cabs', icon: CalendarCheck },
    ],
  },
  {
    title: 'Fleet & Pricing',
    items: [
      { id: 'vehicles', label: 'Cars & Per-Km', subtitle: 'Add cars & update ₹/km rates', icon: Car },
      { id: 'drivers', label: 'Drivers', subtitle: 'Manage active chauffeurs', icon: UserCheck },
      { id: 'destinations', label: 'Routes & Distance', subtitle: 'Update km distances & fares', icon: Compass },
      { id: 'pricing', label: 'Pricing Rules', subtitle: 'Multipliers & night surcharges', icon: IndianRupee },
    ],
  },
  {
    title: 'Customers & Brand',
    items: [
      { id: 'customers', label: 'Customers', subtitle: 'Accounts, status & removal', icon: Users },
      { id: 'reviews', label: 'Reviews', subtitle: 'Publish or remove testimonials', icon: Star },
      { id: 'contact', label: 'Contact & Locations', subtitle: 'Branches, phone, WhatsApp & social', icon: Phone },
      { id: 'content', label: 'Site Content', subtitle: 'Hero headlines & copy', icon: Globe },
    ],
  },
  {
    title: 'System',
    items: [
      { id: 'admins', label: 'Admin Accounts', subtitle: 'Manage staff & roles', icon: ShieldAlert },
      { id: 'settings', label: 'Settings', subtitle: 'Currency, cancellation & your password', icon: Settings },
    ],
  },
];

const ALL_MODULES = NAV_GROUPS.flatMap((g) => g.items);

const PAGE_SIZE = 50;

function bookingListParams(status: string, filters: { search: string; travelDate: string }, page: number): URLSearchParams {
  const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) });
  if (status) params.set('status', status);
  if (filters.search) params.set('search', filters.search);
  if (filters.travelDate) params.set('travel_date', filters.travelDate);
  return params;
}

/** Add the next page to a list, skipping rows already shown (a new row may have shifted the pages). */
function appendUnique<T extends { id: string }>(current: T[], next: T[]): T[] {
  const seen = new Set(current.map((item) => item.id));
  return [...current, ...next.filter((item) => !seen.has(item.id))];
}

// Same rules as ALLOWED_STATUS_TRANSITIONS on the server: offer only moves it will accept.
const NEXT_STATUSES: Record<string, string[]> = {
  pending: ['confirmed', 'rejected', 'cancelled'],
  confirmed: ['assigned', 'in_progress', 'cancelled'],
  assigned: ['in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: [],
  cancelled: [],
  rejected: [],
};

export default function AdminDashboard() {
  const { user, logout, setUser } = useAuth();
  const { reload: reloadSite } = useSiteData();
  const { module: routeModule } = useParams<{ module?: string }>();
  const navigate = useNavigate();
  const active: AdminModule =
    routeModule && VALID_MODULES.has(routeModule as AdminModule)
      ? (routeModule as AdminModule)
      : 'analytics';
  const [sessionReady, setSessionReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<Record<string, unknown> | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingStatusFilter, setBookingStatusFilter] = useState('');
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingDate, setBookingDate] = useState('');
  const [bookingFilters, setBookingFilters] = useState({ search: '', travelDate: '' });
  const latestLoad = useRef(0);
  const [customers, setCustomers] = useState<User[]>([]);
  // Lists come in pages from the server; these hold the full counts for "Load more".
  const [bookingsTotal, setBookingsTotal] = useState(0);
  const [customersTotal, setCustomersTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [pricing, setPricing] = useState<PricingRule[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [contact, setContact] = useState<ContactInfo | null>(null);
  const [content, setContent] = useState<HomepageContent | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [admins, setAdmins] = useState<User[]>([]);
  const [sysSettings, setSysSettings] = useState<{
    currency: string;
    default_cancellation_hours: number;
    maintenance_mode: boolean;
    booking_auto_notify_admin: boolean;
  } | null>(null);

  const [assignDriverMap, setAssignDriverMap] = useState<Record<string, string>>({});
  const [newDriver, setNewDriver] = useState({
    full_name: '',
    phone: '',
    license_number: '',
    languages: 'Tamil, English',
    experience_years: 8,
  });
  const [showAddVehicle, setShowAddVehicle] = useState(false);
  const [newVehicle, setNewVehicle] = useState({
    slug: '',
    name: '',
    category: '4-Seater Sedan · AC & Non-AC',
    tagline: '',
    passenger_capacity: 4,
    luggage_capacity: 2,
    hourly_rate: '350',
    daily_rate: '2300',
    airport_flat_rate: '0',
    per_km_rate: '13',
    ac_surcharge: '0',
    osrm_per_km_rate: '',
    image_url: '/images/car-maruti-suzuki.webp',
  });
  const [showAddDest, setShowAddDest] = useState(false);
  const [newDest, setNewDest] = useState({
    slug: '',
    name: '',
    region: '',
    distance_km: 140,
    estimated_duration: '2h 30m',
    starting_price: '2200',
    summary: '',
    image_url: '/images/india-route-agra.webp',
  });
  const [newAdmin, setNewAdmin] = useState({ email: '', full_name: '', password: '', role: 'admin' });

  const [editingBooking, setEditingBooking] = useState<Booking | null>(null);
  const [bookingForm, setBookingForm] = useState<Record<string, string | number>>({});
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [vehicleEditForm, setVehicleEditForm] = useState<Record<string, string | number | boolean>>({});
  const [editingDestId, setEditingDestId] = useState<string | null>(null);
  const [destEditForm, setDestEditForm] = useState<Record<string, string | number>>({});
  const [editingPricingId, setEditingPricingId] = useState<string | null>(null);
  const [pricingEditForm, setPricingEditForm] = useState<{
    name: string;
    multiplier: string;
    min_hours: number;
    night_surcharge_pct: string;
    cancellation_window_hours: number;
    is_active: boolean;
  } | null>(null);
  const [newCompanyLocation, setNewCompanyLocation] = useState('');
  const [reauthOpen, setReauthOpen] = useState(false);
  const pendingReauthAction = useRef<(() => Promise<void> | void) | null>(null);

  const goToModule = useCallback(
    (id: AdminModule) => {
      setMsg(null);
      setSearchQuery('');
      setSidebarOpen(false);
      setNotificationsOpen(false);
      navigate(id === 'analytics' ? '/admin' : `/admin/${id}`);
    },
    [navigate]
  );

  useEffect(() => {
    if (routeModule && !VALID_MODULES.has(routeModule as AdminModule)) {
      navigate('/admin', { replace: true });
    }
  }, [routeModule, navigate]);

  const handleApiError = useCallback(
    (e: unknown, retryAction?: () => Promise<void> | void) => {
      if (e instanceof ApiError) {
        if (e.status === 401) {
          setSessionReady(false);
          setUser(null);
          navigate('/admin/login', { replace: true });
          return;
        }
        if (e.detail.includes('REAUTH_REQUIRED')) {
          pendingReauthAction.current = retryAction || null;
          setErr(null);
          setReauthOpen(true);
          return;
        }
        const first = e.errors?.[0];
        // Name the field, e.g. "starting price: Input should be greater than or equal to 0".
        setErr(first ? (first.field ? `${first.field.replace(/_/g, ' ')}: ${first.message}` : first.message) : e.detail);
      } else {
        setErr('Operation failed.');
      }
    },
    [navigate, setUser]
  );

  const loadModule = useCallback(
    async (mod: AdminModule) => {
      const loadId = ++latestLoad.current;
      setErr(null);
      setRefreshing(true);
      try {
        if (mod === 'analytics') {
          const [aRes, bRes, nRes] = await Promise.all([
            apiRequest<Record<string, unknown>>('/admin/analytics'),
            apiRequest<{ items: Booking[] }>('/admin/bookings?page_size=6'),
            apiRequest<NotificationItem[]>('/admin/notifications'),
          ]);
          if (loadId !== latestLoad.current) return;
          setAnalytics(aRes);
          setBookings(bRes.items);
          setNotifications(nRes);
        } else if (mod === 'bookings') {
          const params = bookingListParams(bookingStatusFilter, bookingFilters, 1);
          const [bRes, dRes, vRes] = await Promise.all([
            apiRequest<{ items: Booking[]; total: number }>(`/admin/bookings?${params}`),
            apiRequest<Driver[]>('/admin/drivers'),
            apiRequest<Vehicle[]>('/admin/vehicles'),
          ]);
          if (loadId !== latestLoad.current) return;
          setBookings(bRes.items);
          setBookingsTotal(bRes.total);
          setDrivers(dRes);
          setVehicles(vRes);
        } else if (mod === 'customers') {
          const res = await apiRequest<{ items: User[]; total: number }>(`/admin/customers?page=1&page_size=${PAGE_SIZE}`);
          if (loadId !== latestLoad.current) return;
          setCustomers(res.items);
          setCustomersTotal(res.total);
        } else if (mod === 'vehicles') {
          setVehicles(await apiRequest<Vehicle[]>('/admin/vehicles'));
        } else if (mod === 'drivers') {
          setDrivers(await apiRequest<Driver[]>('/admin/drivers'));
        } else if (mod === 'destinations') {
          setDestinations(await apiRequest<Destination[]>('/admin/destinations'));
        } else if (mod === 'pricing') {
          setPricing(await apiRequest<PricingRule[]>('/admin/pricing'));
        } else if (mod === 'reviews') {
          setReviews(await apiRequest<Review[]>('/admin/reviews'));
        } else if (mod === 'contact') {
          setContact(await apiRequest<ContactInfo>('/admin/contact'));
        } else if (mod === 'content') {
          setContent(await apiRequest<HomepageContent>('/admin/content'));
        } else if (mod === 'admins') {
          setAdmins(await apiRequest<User[]>('/admin/admins'));
        } else if (mod === 'settings') {
          setSysSettings(await apiRequest('/admin/settings'));
        }
        if (loadId === latestLoad.current) {
          setSessionReady(true);
        }
      } catch (e) {
        if (loadId === latestLoad.current) {
          handleApiError(e);
          // Signed in, but this module failed (403 for a non-super admin, 429, 500): still show the console.
          if (!(e instanceof ApiError && e.status === 401)) setSessionReady(true);
        }
      } finally {
        if (loadId === latestLoad.current) setRefreshing(false);
      }
    },
    [bookingStatusFilter, bookingFilters, handleApiError]
  );

  const loadMore = async (list: 'bookings' | 'customers') => {
    setLoadingMore(true);
    try {
      if (list === 'bookings') {
        const page = Math.floor(bookings.length / PAGE_SIZE) + 1;
        const res = await apiRequest<{ items: Booking[]; total: number }>(
          `/admin/bookings?${bookingListParams(bookingStatusFilter, bookingFilters, page)}`
        );
        setBookings((current) => appendUnique(current, res.items));
        setBookingsTotal(res.total);
      } else {
        const page = Math.floor(customers.length / PAGE_SIZE) + 1;
        const res = await apiRequest<{ items: User[]; total: number }>(`/admin/customers?page=${page}&page_size=${PAGE_SIZE}`);
        setCustomers((current) => appendUnique(current, res.items));
        setCustomersTotal(res.total);
      }
    } catch (e) {
      handleApiError(e);
    } finally {
      setLoadingMore(false);
    }
  };

  const notificationsLoaded = useRef(false);

  const loadNotifications = useCallback(async () => {
    try {
      const list = await apiRequest<NotificationItem[]>('/admin/notifications');
      notificationsLoaded.current = true;
      setNotifications(list);
    } catch {
      // Keep UI responsive if notification fetch fails transiently
    }
  }, []);

  const markNotificationRead = async (id: string) => {
    try {
      await apiRequest(`/admin/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch (e) {
      handleApiError(e);
    }
  };

  const openNotificationBooking = (n: NotificationItem) => {
    if (!n.is_read) {
      void markNotificationRead(n.id);
    }
    setNotificationsOpen(false);
    const refMatch = `${n.title} ${n.message}`.match(/\b(?:KGR|AUR)-[A-Z0-9-]+\b/i);
    const ref = refMatch ? refMatch[0].toUpperCase() : '';
    setBookingStatusFilter('');
    setBookingDate('');
    setBookingSearch(ref);
    setBookingFilters({ search: ref, travelDate: '' });
    goToModule('bookings');
  };

  const markAllNotificationsRead = async () => {
    const unread = notifications.filter((n) => !n.is_read);
    if (unread.length === 0) return;
    try {
      await Promise.all(unread.map((n) => apiRequest(`/admin/notifications/${n.id}/read`, { method: 'POST' })));
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    } catch (e) {
      handleApiError(e);
    }
  };

  useEffect(() => {
    loadModule(active);
  }, [active, loadModule]);

  useEffect(() => {
    if (sessionReady && active !== 'analytics' && !notificationsLoaded.current) {
      loadNotifications();
    }
  }, [sessionReady, active, loadNotifications]);

  useEffect(() => {
    if (!notificationsOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [notificationsOpen]);

  const updateBookingStatus = async (bookingId: string, status: string, driverId?: string, reason?: string) => {
    setMsg(null);
    setErr(null);
    try {
      await apiRequest(`/admin/bookings/${bookingId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, driver_id: driverId || null, reason: reason || null }),
      });
      setMsg(`Booking updated to ${status.replace('_', ' ')}.`);
      loadModule(active === 'analytics' ? 'analytics' : 'bookings');
    } catch (e) {
      handleApiError(e);
    }
  };

  const handleImageUpload = async (file: File, onUploaded: (url: string) => void) => {
    setErr(null);
    setMsg(null);
    const lowerName = file.name.trim().toLowerCase();
    const parts = lowerName.split('.');
    const ext = parts.length === 2 ? `.${parts[1]}` : '';
    const allowedMime = file.type === 'image/jpeg' || file.type === 'image/png';
    const allowedExt = ext === '.jpg' || ext === '.jpeg' || ext === '.png';
    if (!allowedMime || !allowedExt) {
      setErr('Only single-extension JPG (.jpg, .jpeg) and PNG (.png) images are allowed.');
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setErr('Image size must be between 1 byte and 5 MB.');
      return;
    }
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const isJpeg = file.type === 'image/jpeg' && header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng =
      file.type === 'image/png' &&
      header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a;
    if (!isJpeg && !isPng) {
      setErr('Invalid image file signature. Only authentic JPG and PNG files are allowed.');
      return;
    }
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await apiRequest<{ url: string }>('/admin/uploads/image', { method: 'POST', body: fd });
      onUploaded(res.url);
      setMsg('Image validated, sanitized (JPG/PNG), and uploaded.');
    } catch (e) {
      handleApiError(e);
    }
  };

  const activeMeta = ALL_MODULES.find((m) => m.id === active) || ALL_MODULES[0];
  const navGroups = user?.role === 'super_admin'
    ? NAV_GROUPS
    : NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((item) => item.id !== 'admins') }));
  const q = searchQuery.trim().toLowerCase();

  const filteredVehicles = useMemo(() => {
    if (!q) return vehicles;
    return vehicles.filter(
      (v) => v.name.toLowerCase().includes(q) || v.category.toLowerCase().includes(q)
    );
  }, [vehicles, q]);

  const filteredCustomers = useMemo(() => {
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
    );
  }, [customers, q]);

  const filteredDestinations = useMemo(() => {
    if (!q) return destinations;
    return destinations.filter(
      (d) => d.name.toLowerCase().includes(q) || d.region.toLowerCase().includes(q)
    );
  }, [destinations, q]);

  const pendingCount = Number(analytics?.pending_bookings || 0);
  const unreadCount = notifications.length > 0
    ? notifications.filter((n) => !n.is_read).length
    : Number(analytics?.unread_notifications || 0);

  if (!sessionReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-sm font-semibold text-slate-200">
        Verifying administrator session...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100/80 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-slate-950 text-slate-300 border-r border-slate-800/80 z-40">
        <div className="flex items-center gap-3 px-5 py-5 border-b border-slate-800/80">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-lg shadow-blue-600/25">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="block text-base font-bold tracking-tight text-white truncate">KGR Travels</span>
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Operations Suite
            </span>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                {group.title}
              </p>
              {group.items.map(({ id, label, icon: Icon }) => {
                const isActive = active === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => goToModule(id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-all ${
                      isActive
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/25'
                        : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                      <span className="truncate">{label}</span>
                    </span>
                    {id === 'bookings' && pendingCount > 0 && (
                      <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                        {pendingCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-800/80 p-4">
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600/20 text-blue-400 text-xs font-bold">
              KG
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">Admin Console</p>
              <p className="text-[11px] text-slate-400 truncate">Chathiram Bus Stand · Trichy</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-slate-950 text-slate-200 flex flex-col h-full shadow-2xl z-10">
            <div className="flex items-center justify-between px-4 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <span className="text-base font-bold text-white">KGR Travels</span>
              </div>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-900 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {navGroups.map((group) => (
                <div key={group.title} className="space-y-1">
                  <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                    {group.title}
                  </p>
                  {group.items.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => goToModule(id)}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-semibold ${
                        active === id
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Sticky Glass Command Top Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-xl">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-base sm:text-lg font-bold text-slate-900 truncate">{activeMeta.label}</h1>
                <p className="hidden sm:block text-xs text-slate-500 truncate">{activeMeta.subtitle}</p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {active !== 'bookings' && <div className="relative hidden md:block w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Quick search..."
                  className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50/80 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/15"
                />
              </div>}

              <button
                type="button"
                onClick={() => {
                  goToModule('vehicles');
                  setShowAddVehicle(true);
                }}
                className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-slate-800 transition"
              >
                <Plus className="h-3.5 w-3.5" /> Add Car
              </button>

              <div ref={notificationsRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !notificationsOpen;
                    setNotificationsOpen(next);
                    if (next) loadNotifications();
                  }}
                  aria-label="Notifications"
                  aria-expanded={notificationsOpen}
                  title="Notifications"
                  className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-blue-700 transition"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span
                      aria-label={`${unreadCount} unread notifications`}
                      className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-bold text-white shadow-sm"
                    >
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notificationsOpen && (
                  <div
                    role="region"
                    aria-label="Notifications panel"
                    className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white shadow-2xl z-50 overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">Notifications</span>
                        {unreadCount > 0 && (
                          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                            {unreadCount} new
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={markAllNotificationsRead}
                            className="text-[11px] font-semibold text-blue-700 hover:underline"
                          >
                            Mark all read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setNotificationsOpen(false)}
                          aria-label="Close notifications"
                          className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                      {notifications.length === 0 ? (
                        <p className="py-10 text-center text-xs text-slate-500">No notifications yet.</p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openNotificationBooking(n)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openNotificationBooking(n);
                              }
                            }}
                            className={`p-3.5 cursor-pointer transition hover:bg-slate-100/80 ${n.is_read ? 'bg-white' : 'bg-blue-50/40'}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <span
                                  className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                                    n.is_read ? 'bg-slate-300' : 'bg-blue-600'
                                  }`}
                                />
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-slate-900">{n.title}</p>
                                  <p className="mt-0.5 text-xs text-slate-600">{n.message}</p>
                                  <p className="mt-1 text-[10px] text-slate-400">
                                    {new Date(n.created_at).toLocaleString()}
                                  </p>
                                </div>
                              </div>
                              {!n.is_read && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void markNotificationRead(n.id);
                                  }}
                                  className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Mark read
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  loadModule(active);
                  loadNotifications();
                }}
                aria-label="Refresh data"
                title="Refresh"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-blue-700 transition"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin text-blue-600' : ''}`} />
              </button>
              <button
                type="button"
                onClick={logout}
                className="h-9 shrink-0 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-blue-700"
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          {msg && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-sm"
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                {msg}
              </span>
              <button type="button" onClick={() => setMsg(null)} className="text-emerald-700 hover:text-emerald-900">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}
          {err && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 shadow-sm"
            >
              <span>{err}</span>
              <button type="button" onClick={() => setErr(null)} className="text-rose-700 hover:text-rose-900">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          )}

          {/* 1. ANALYTICS COMMAND CENTER */}
          {active === 'analytics' && analytics && (
            <div className="space-y-6">
              {/* Top 4 Gradient-Accented KPI Cards */}
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  {
                    label: 'Total Bookings',
                    val: String(analytics.total_bookings),
                    sub: 'All-time trip requests',
                    icon: CalendarCheck,
                    accent: 'from-blue-600 to-indigo-600',
                    onClick: () => goToModule('bookings'),
                  },
                  {
                    label: 'Pending Review',
                    val: String(analytics.pending_bookings),
                    sub: 'Awaiting dispatch action',
                    icon: Clock,
                    accent: 'from-amber-500 to-orange-600',
                    onClick: () => {
                      setBookingStatusFilter('pending');
                      goToModule('bookings');
                    },
                  },
                  {
                    label: 'Active Trips',
                    val: String(analytics.active_trips),
                    sub: 'Confirmed & in progress',
                    icon: Activity,
                    accent: 'from-cyan-500 to-blue-600',
                    onClick: () => goToModule('bookings'),
                  },
                  {
                    label: 'Booked Revenue',
                    val: formatMoney(String(analytics.projected_revenue), 'INR'),
                    sub: 'Confirmed, on-trip & completed',
                    icon: IndianRupee,
                    accent: 'from-emerald-500 to-teal-600',
                    onClick: () => goToModule('bookings'),
                  },
                ].map((kpi) => {
                  const Icon = kpi.icon;
                  return (
                    <button
                      key={kpi.label}
                      type="button"
                      onClick={kpi.onClick}
                      className="group text-left rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-xs font-semibold text-slate-500">{kpi.label}</p>
                          <p className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                            {kpi.val}
                          </p>
                          <p className="mt-1 text-[11px] text-slate-500">{kpi.sub}</p>
                        </div>
                        <span
                          className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${kpi.accent} text-white shadow-sm`}
                        >
                          <Icon className="h-5 w-5" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Recent Bookings */}
              <div className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900">Recent Bookings</h2>
                  <button
                    type="button"
                    onClick={() => goToModule('bookings')}
                    className="inline-flex min-h-8 items-center px-1 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    View all →
                  </button>
                </div>
                {bookings.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">No bookings yet.</p>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {bookings.slice(0, 6).map((b) => (
                      <div
                        key={b.id}
                        className="min-w-0 rounded-xl border border-slate-100 bg-slate-50/60 p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="break-all text-[11px] font-bold text-blue-700">{b.booking_reference}</span>
                            <StatusBadge status={b.status} />
                          </div>
                          <p className="mt-1 text-sm font-bold text-slate-900 truncate">
                            {b.customer_name} · {b.vehicle?.name || 'Cab'}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {b.pickup_location} → {b.destination_text} ({b.travel_date})
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-bold text-slate-900">{formatMoney(b.quoted_price, b.currency)}</p>
                          <button
                            type="button"
                            onClick={() => goToModule('bookings')}
                            className="mt-1 inline-flex min-h-8 items-center px-1 text-[11px] font-semibold text-blue-700 hover:underline"
                          >
                            Manage
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 2. BOOKINGS MANAGEMENT */}
          {active === 'bookings' && (
            <div className="space-y-4">
              <form onSubmit={(event) => {
                event.preventDefault();
                setBookingFilters({ search: bookingSearch.trim(), travelDate: bookingDate });
              }} className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                <label className="min-w-48 flex-1 text-sm font-semibold text-slate-700">
                  Search bookings
                  <input type="search" value={bookingSearch} onChange={(event) => setBookingSearch(event.target.value)} placeholder="Mobile, reference, name or email" maxLength={255} className="mt-1 h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900" />
                </label>
                <label className="text-sm font-semibold text-slate-700">
                  Pickup date
                  <input type="date" value={bookingDate} onChange={(event) => setBookingDate(event.target.value)} className="mt-1 block h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900" />
                </label>
                <div className="flex gap-2">
                  <button type="submit" className="h-10 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800">Search</button>
                  <button type="button" onClick={() => {
                    setBookingSearch('');
                    setBookingDate('');
                    setBookingStatusFilter('');
                    setBookingFilters({ search: '', travelDate: '' });
                  }} className="h-10 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Clear filters</button>
                </div>
              </form>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-1.5">
                  {['', 'pending', 'confirmed', 'assigned', 'in_progress', 'completed', 'cancelled', 'rejected'].map(
                    (st) => (
                      <button
                        key={st || 'all'}
                        type="button"
                        onClick={() => setBookingStatusFilter(st)}
                        className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                          bookingStatusFilter === st
                            ? 'bg-slate-900 text-white shadow-sm'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {st ? st.replace('_', ' ').toUpperCase() : 'ALL'}
                      </button>
                    )
                  )}
                </div>
              </div>

              {refreshing ? (
                <p role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">Finding bookings…</p>
              ) : bookings.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                  No matching bookings found.
                </div>
              ) : (
                <div className="space-y-3">
                  {bookings.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition hover:shadow-md space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-3.5">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700">
                              {b.booking_reference}
                            </span>
                            <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-orange-700">
                              {b.trip_type}
                            </span>
                            <StatusBadge status={b.status} />
                          </div>
                          <h3 className="text-base sm:text-lg font-bold text-slate-900">
                            {b.customer_name} · {b.vehicle?.name || 'Vehicle'}
                          </h3>
                          <p className="text-xs text-slate-500">
                            {b.customer_email} · {b.customer_phone}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="block text-[11px] text-slate-500">Fare</span>
                          <p className="text-xl font-bold text-slate-900">{formatMoney(b.quoted_price, b.currency)}</p>
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3 rounded-xl bg-slate-50 p-3.5 text-xs">
                        <div>
                          <span className="block text-[11px] font-medium text-slate-500">Route</span>
                          <span className="font-semibold text-slate-900">
                            {b.pickup_location} → {b.destination_text}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] font-medium text-slate-500">Schedule &amp; Seats</span>
                          <span className="font-semibold text-slate-900">
                            {b.travel_date} at {b.pickup_time.slice(0, 5)} · {b.passengers} seats
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] font-medium text-slate-500">Cabin / Notes</span>
                          <span className="font-semibold text-slate-900 inline-flex items-center gap-1">
                            <Snowflake className="h-3.5 w-3.5 text-blue-600" />
                            {b.requirements || 'Standard'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingBooking(b);
                              setBookingForm({
                                trip_type: b.trip_type,
                                pickup_location: b.pickup_location,
                                destination_text: b.destination_text,
                                travel_date: b.travel_date,
                                return_date: b.return_date || '',
                                pickup_time: b.pickup_time.slice(0, 5),
                                passengers: b.passengers,
                                vehicle_id: b.vehicle_id,
                                driver_id: b.driver_id || '',
                                customer_name: b.customer_name,
                                customer_phone: b.customer_phone,
                                customer_email: b.customer_email,
                                requirements: b.requirements || '',
                                quoted_price: b.quoted_price ?? '',
                                status: b.status,
                                note: '',
                              });
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                          >
                            <Pencil className="h-3.5 w-3.5" /> View / Edit All Details
                          </button>

                          {b.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => updateBookingStatus(b.id, 'confirmed')}
                                className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateBookingStatus(b.id, 'rejected', undefined, 'Cab unavailable for requested date/time.')
                                }
                                className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {b.status === 'confirmed' && (
                            <>
                              <select
                                value={assignDriverMap[b.id] || ''}
                                onChange={(e) => setAssignDriverMap({ ...assignDriverMap, [b.id]: e.target.value })}
                                className="h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                              >
                                <option value="">Select Driver...</option>
                                {drivers.map((d) => (
                                  <option key={d.id} value={d.id}>
                                    {d.full_name} ({d.status})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!assignDriverMap[b.id]}
                                onClick={() => updateBookingStatus(b.id, 'assigned', assignDriverMap[b.id])}
                                className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                              >
                                Assign Driver
                              </button>
                            </>
                          )}
                          {b.status === 'assigned' && (
                            <button
                              type="button"
                              onClick={() => updateBookingStatus(b.id, 'in_progress')}
                              className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white"
                            >
                              Start Trip
                            </button>
                          )}
                          {b.status === 'in_progress' && (
                            <button
                              type="button"
                              onClick={() => updateBookingStatus(b.id, 'completed')}
                              className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white"
                            >
                              Mark Completed
                            </button>
                          )}
                        </div>
                        {b.driver && (
                          <span className="text-xs font-medium text-slate-600">
                            Driver: <strong className="text-slate-900">{b.driver.full_name}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {bookingsTotal > bookings.length && (
                <div className="flex items-center justify-center gap-3 text-xs text-slate-600">
                  <span>Showing {bookings.length} of {bookingsTotal}</span>
                  <button type="button" disabled={loadingMore} onClick={() => loadMore('bookings')} className="h-9 rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 3. CUSTOMERS */}
          {active === 'customers' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="p-4">Customer</th>
                        <th className="p-4">Phone</th>
                        <th className="p-4">Email Verified</th>
                        <th className="p-4">Status</th>
                        <th className="p-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredCustomers.map((c) => {
                        const initials = c.full_name
                          .split(' ')
                          .map((p) => p[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase();
                        return (
                          <tr key={c.id} className="hover:bg-slate-50/60 transition">
                            <td className="p-4">
                              <div className="flex items-center gap-3">
                                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
                                  {initials || 'CU'}
                                </span>
                                <div>
                                  <p className="font-semibold text-slate-900">{c.full_name}</p>
                                  <p className="text-xs text-slate-500">{c.email}</p>
                                </div>
                              </div>
                            </td>
                            <td className="p-4 text-xs text-slate-600">{c.phone || '—'}</td>
                            <td className="p-4">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  c.email_verified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {c.email_verified ? 'Verified' : 'Pending'}
                              </span>
                            </td>
                            <td className="p-4">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                  c.is_active ? 'bg-blue-50 text-blue-700' : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {c.is_active ? 'Active' : 'Suspended'}
                              </span>
                            </td>
                            <td className="p-4">
                              <div className="flex justify-end flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await apiRequest(`/admin/customers/${c.id}`, {
                                        method: 'PATCH',
                                        body: JSON.stringify({ is_active: !c.is_active }),
                                      });
                                      setMsg(`${c.full_name} ${c.is_active ? 'suspended' : 'activated'}.`);
                                      loadModule('customers');
                                    } catch (ex) {
                                      handleApiError(ex);
                                    }
                                  }}
                                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  {c.is_active ? 'Suspend' : 'Activate'}
                                </button>
                                {confirmDeleteUserId === c.id ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          await apiRequest(`/admin/customers/${c.id}`, { method: 'DELETE' });
                                          setConfirmDeleteUserId(null);
                                          setMsg(`Removed user ${c.email}.`);
                                          loadModule('customers');
                                        } catch (ex) {
                                          handleApiError(ex);
                                        }
                                      }}
                                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                                    >
                                      Confirm Remove
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteUserId(null)}
                                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(c.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" /> Remove
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              {customersTotal > customers.length && (
                <div className="flex items-center justify-center gap-3 text-xs text-slate-600">
                  <span>Showing {customers.length} of {customersTotal}</span>
                  <button type="button" disabled={loadingMore} onClick={() => loadMore('customers')} className="h-9 rounded-xl border border-slate-300 bg-white px-4 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* 4. FLEET & PER-KM PRICING */}
          {active === 'vehicles' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">{vehicles.length} vehicles configured in fleet</p>
                <button
                  type="button"
                  onClick={() => setShowAddVehicle((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" /> {showAddVehicle ? 'Hide Form' : 'Add New Car'}
                </button>
              </div>

              {showAddVehicle && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const computedSlug = slugFor(newVehicle.slug, newVehicle.name, 'car');
                      await apiRequest('/admin/vehicles', {
                        method: 'POST',
                        body: JSON.stringify({
                          ...newVehicle,
                          slug: computedSlug,
                          osrm_per_km_rate: newVehicle.osrm_per_km_rate || null,
                          passenger_capacity: Number(newVehicle.passenger_capacity),
                          luggage_capacity: Number(newVehicle.luggage_capacity),
                          gallery_urls: [newVehicle.image_url],
                        }),
                      });
                      setMsg('New car added to fleet.');
                      setShowAddVehicle(false);
                      setNewVehicle({
                        slug: '',
                        name: '',
                        category: '4-Seater Sedan · AC & Non-AC',
                        tagline: '',
                        passenger_capacity: 4,
                        luggage_capacity: 2,
                        hourly_rate: '350',
                        daily_rate: '2300',
                        airport_flat_rate: '0',
                        per_km_rate: '13',
                        ac_surcharge: '0',
                        osrm_per_km_rate: '',
                        image_url: '/images/car-maruti-suzuki.webp',
                      });
                      loadModule('vehicles');
                      reloadSite();
                    } catch (ex) {
                      handleApiError(ex);
                    }
                  }}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
                >
                  <h2 className="text-base font-bold text-slate-900">Add New Car to Fleet</h2>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="adm-field-1416" className="mb-1 block text-[11px] font-semibold text-slate-600">Car Name *</label>
                      <input id="adm-field-1416" required placeholder="e.g. Honda City" value={newVehicle.name} onChange={(e) => setNewVehicle({ ...newVehicle, name: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </div>
                    <div>
                      <label htmlFor="adm-field-1420" className="mb-1 block text-[11px] font-semibold text-slate-600">Web name (optional — made from the name)</label>
                      <input id="adm-field-1420" placeholder="e.g. honda-city" value={newVehicle.slug} onChange={(e) => setNewVehicle({ ...newVehicle, slug: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </div>
                    <div>
                      <label htmlFor="adm-field-1424" className="mb-1 block text-[11px] font-semibold text-slate-600">Category *</label>
                      <input id="adm-field-1424" required value={newVehicle.category} onChange={(e) => setNewVehicle({ ...newVehicle, category: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </div>
                    <div>
                      <label htmlFor="adm-field-1428" className="mb-1 block text-[11px] font-semibold text-slate-600">Seats *</label>
                      <input id="adm-field-1428" required type="number" min={1} max={20} value={newVehicle.passenger_capacity} onChange={(e) => setNewVehicle({ ...newVehicle, passenger_capacity: Number(e.target.value) })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </div>
                    <div>
                      <label htmlFor="adm-field-1432" className="mb-1 block text-[11px] font-semibold text-slate-600">Price Per Km (₹) *</label>
                      <input id="adm-field-1432" required value={newVehicle.per_km_rate} onChange={(e) => setNewVehicle({ ...newVehicle, per_km_rate: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs font-bold text-blue-700" />
                    </div>
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-slate-600">Hourly / Daily Rate (₹) *</span>
                      <div className="grid grid-cols-2 gap-2">
                        <input required aria-label="Hourly rate (₹)" placeholder="Hourly" value={newVehicle.hourly_rate} onChange={(e) => setNewVehicle({ ...newVehicle, hourly_rate: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                        <input required aria-label="Daily rate (₹)" placeholder="Daily" value={newVehicle.daily_rate} onChange={(e) => setNewVehicle({ ...newVehicle, daily_rate: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                      </div>
                    </div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      AC surcharge (₹ per booking)
                      <input type="number" min={0} max={100000} step="0.01" required
                        value={newVehicle.ac_surcharge} onChange={(e) => setNewVehicle({ ...newVehicle, ac_surcharge: e.target.value })}
                        className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </label>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      OSRM rate (₹ per km)
                      <input type="number" min={0} max={1000} step="0.01" placeholder="Use standard rate"
                        value={newVehicle.osrm_per_km_rate} onChange={(e) => setNewVehicle({ ...newVehicle, osrm_per_km_rate: e.target.value })}
                        className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </label>
                    <div className="sm:col-span-2">
                      <label htmlFor="adm-field-1443" className="mb-1 block text-[11px] font-semibold text-slate-600">Short Description</label>
                      <input id="adm-field-1443" placeholder="e.g. Clean AC & Non-AC 4-seater sedan" value={newVehicle.tagline} onChange={(e) => setNewVehicle({ ...newVehicle, tagline: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                    </div>
                    <div className="flex items-end">
                      <label className="h-10 w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 px-3 text-xs font-semibold text-blue-700 cursor-pointer">
                        <Upload className="h-4 w-4" /> Upload Photo
                        <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="hidden" onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleImageUpload(f, (url) => setNewVehicle((v) => ({ ...v, image_url: url })));
                        }} />
                      </label>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setShowAddVehicle(false)} className="h-10 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600">
                      Cancel
                    </button>
                    <button type="submit" className="h-10 rounded-xl bg-blue-700 px-6 text-xs font-semibold text-white">
                      Save New Car
                    </button>
                  </div>
                </form>
              )}

              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                {filteredVehicles.map((v) => {
                  const isEditing = editingVehicleId === v.id;
                  return (
                    <div
                      key={v.id}
                      className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm transition hover:shadow-md"
                    >
                      <div className="relative aspect-[16/9] bg-slate-100 overflow-hidden">
                        <img src={v.image_url} alt={v.name} className="h-full w-full object-cover" />
                        <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
                          <span className="rounded-lg bg-slate-950/80 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                            {v.passenger_capacity} Seats
                          </span>
                          <span
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm ${
                              v.is_available ? 'bg-emerald-600' : 'bg-rose-600'
                            }`}
                          >
                            {v.is_available ? 'Available' : 'Booked'}
                          </span>
                        </div>
                      </div>

                      <div className="flex-1 p-5 flex flex-col justify-between space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="text-base font-bold text-slate-900 truncate">{v.name}</h3>
                            <p className="text-xs text-slate-500 truncate">{v.category}</p>
                          </div>
                          <div className="text-right shrink-0 rounded-xl bg-blue-50 px-2.5 py-1">
                            <span className="text-sm font-bold text-blue-700">₹{v.per_km_rate}</span>
                            <span className="text-[10px] text-blue-600">/km</span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-xs">
                          <div>
                            <span className="block text-[10px] text-slate-500">Hourly</span>
                            <span className="font-bold text-slate-900">₹{v.hourly_rate}</span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">Full Day</span>
                            <span className="font-bold text-slate-900">₹{v.daily_rate}</span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">AC surcharge</span>
                            <span className="font-bold text-slate-900">₹{v.ac_surcharge ?? '0'} per booking</span>
                          </div>
                          <div>
                            <span className="block text-[10px] text-slate-500">OSRM rate</span>
                            <span className="font-bold text-slate-900">{v.osrm_per_km_rate != null ? `₹${v.osrm_per_km_rate}/km` : 'Standard rate'}</span>
                          </div>
                        </div>

                        {isEditing ? (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              try {
                                await apiRequest(`/admin/vehicles/${v.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({
                                    slug: v.slug,
                                    name: String(vehicleEditForm.name),
                                    category: String(vehicleEditForm.category),
                                    tagline: String(vehicleEditForm.tagline || ''),
                                    passenger_capacity: Number(vehicleEditForm.passenger_capacity),
                                    luggage_capacity: v.luggage_capacity,
                                    hourly_rate: String(vehicleEditForm.hourly_rate),
                                    daily_rate: String(vehicleEditForm.daily_rate),
                                    airport_flat_rate: v.airport_flat_rate,
                                    per_km_rate: String(vehicleEditForm.per_km_rate),
                                    ac_surcharge: String(vehicleEditForm.ac_surcharge),
                                    osrm_per_km_rate: vehicleEditForm.osrm_per_km_rate || null,
                                    is_available: v.is_available,
                                    featured: v.featured,
                                    image_url: v.image_url,
                                    gallery_urls: v.gallery_urls,
                                    specs: v.specs,
                                    sort_order: v.sort_order,
                                  }),
                                });
                                setEditingVehicleId(null);
                                setMsg(`Saved prices for ${vehicleEditForm.name}.`);
                                loadModule('vehicles');
                                reloadSite();
                              } catch (ex) {
                                handleApiError(ex);
                              }
                            }}
                            className="border-t border-slate-100 pt-3 grid gap-2 grid-cols-2"
                          >
                            <div className="col-span-2">
                              <label htmlFor="adm-field-1551" className="text-[10px] font-semibold text-slate-500">Car Name</label>
                              <input id="adm-field-1551" required value={String(vehicleEditForm.name || '')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, name: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1555" className="text-[10px] font-semibold text-slate-500">Price / Km (₹)</label>
                              <input id="adm-field-1555" required value={String(vehicleEditForm.per_km_rate || '')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, per_km_rate: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs font-bold text-blue-700" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1559" className="text-[10px] font-semibold text-slate-500">Hourly (₹)</label>
                              <input id="adm-field-1559" required value={String(vehicleEditForm.hourly_rate || '')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, hourly_rate: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1563" className="text-[10px] font-semibold text-slate-500">Daily (₹)</label>
                              <input id="adm-field-1563" required value={String(vehicleEditForm.daily_rate || '')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, daily_rate: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1567" className="text-[10px] font-semibold text-slate-500">Seats</label>
                              <input id="adm-field-1567" required type="number" min={1} max={20} value={Number(vehicleEditForm.passenger_capacity || 4)} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, passenger_capacity: Number(e.target.value) })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <label className="text-[10px] font-semibold text-slate-500">
                              AC surcharge (₹ per booking)
                              <input type="number" min={0} max={100000} step="0.01" required
                                value={String(vehicleEditForm.ac_surcharge ?? '0')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, ac_surcharge: e.target.value })}
                                className="mt-0.5 h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </label>
                            <label className="text-[10px] font-semibold text-slate-500">
                              OSRM rate (₹ per km)
                              <input type="number" min={0} max={1000} step="0.01" placeholder="Use standard rate"
                                value={String(vehicleEditForm.osrm_per_km_rate ?? '')} onChange={(e) => setVehicleEditForm({ ...vehicleEditForm, osrm_per_km_rate: e.target.value })}
                                className="mt-0.5 h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </label>
                            <p className="col-span-2 text-[11px] text-slate-600">Leave the OSRM rate blank to use the standard rate per km.</p>
                            <div className="col-span-2 flex items-center justify-between pt-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!window.confirm(`Delete ${v.name} from the fleet? This cannot be undone.`)) return;
                                  try {
                                    await apiRequest(`/admin/vehicles/${v.id}`, { method: 'DELETE' });
                                    setEditingVehicleId(null);
                                    setMsg(`Removed ${v.name}.`);
                                    loadModule('vehicles');
                                    reloadSite();
                                  } catch (ex) {
                                    handleApiError(ex);
                                  }
                                }}
                                className="text-xs font-semibold text-rose-600 hover:underline"
                              >
                                Delete Car
                              </button>
                              <div className="flex gap-1.5">
                                <button type="button" onClick={() => setEditingVehicleId(null)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600">
                                  Cancel
                                </button>
                                <button type="submit" className="rounded-lg bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                                  Save
                                </button>
                              </div>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingVehicleId(v.id);
                                setVehicleEditForm({
                                  name: v.name,
                                  category: v.category,
                                  tagline: v.tagline,
                                  passenger_capacity: v.passenger_capacity,
                                  hourly_rate: v.hourly_rate,
                                  daily_rate: v.daily_rate,
                                  per_km_rate: v.per_km_rate,
                                  ac_surcharge: v.ac_surcharge ?? '0',
                                  osrm_per_km_rate: v.osrm_per_km_rate ?? '',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit Price
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(`/admin/vehicles/${v.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({
                                      slug: v.slug, name: v.name, category: v.category, tagline: v.tagline,
                                      passenger_capacity: v.passenger_capacity, luggage_capacity: v.luggage_capacity,
                                      hourly_rate: v.hourly_rate, daily_rate: v.daily_rate, airport_flat_rate: v.airport_flat_rate,
                                      per_km_rate: v.per_km_rate, is_available: !v.is_available, featured: v.featured,
                                      image_url: v.image_url, gallery_urls: v.gallery_urls, specs: v.specs, sort_order: v.sort_order,
                                    }),
                                  });
                                  setMsg(`${v.name} marked ${v.is_available ? 'booked' : 'available'}.`);
                                  loadModule('vehicles');
                                  reloadSite();
                                } catch (ex) {
                                  handleApiError(ex);
                                }
                              }}
                              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              {v.is_available ? 'Mark Booked' : 'Mark Available'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 5. DRIVERS */}
          {active === 'drivers' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await apiRequest('/admin/drivers', {
                      method: 'POST',
                      body: JSON.stringify({ ...newDriver, experience_years: Number(newDriver.experience_years) || 0 }),
                    });
                    setMsg('Driver added.');
                    setNewDriver({ full_name: '', phone: '', license_number: '', languages: 'Tamil, English', experience_years: 8 });
                    loadModule('drivers');
                  } catch (ex) {
                    handleApiError(ex);
                  }
                }}
                className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm grid gap-3 sm:grid-cols-3 items-end"
              >
                <div>
                  <label htmlFor="adm-field-1675" className="mb-1 block text-[11px] font-semibold text-slate-600">Driver Name</label>
                  <input id="adm-field-1675" required placeholder="Full Name" value={newDriver.full_name} onChange={(e) => setNewDriver({ ...newDriver, full_name: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                </div>
                <div>
                  <label htmlFor="adm-field-1679" className="mb-1 block text-[11px] font-semibold text-slate-600">Phone</label>
                  <input id="adm-field-1679" required placeholder="Mobile Number" value={newDriver.phone} onChange={(e) => setNewDriver({ ...newDriver, phone: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                </div>
                <div>
                  <label htmlFor="adm-field-1683" className="mb-1 block text-[11px] font-semibold text-slate-600">License #</label>
                  <input id="adm-field-1683" required placeholder="TN-45-..." value={newDriver.license_number} onChange={(e) => setNewDriver({ ...newDriver, license_number: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                </div>
                <div>
                  <label htmlFor="adm-field-1687" className="mb-1 block text-[11px] font-semibold text-slate-600">Languages</label>
                  <input id="adm-field-1687" required maxLength={200} placeholder="Tamil, English" value={newDriver.languages} onChange={(e) => setNewDriver({ ...newDriver, languages: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                </div>
                <div>
                  <label htmlFor="adm-field-1691" className="mb-1 block text-[11px] font-semibold text-slate-600">Experience (years)</label>
                  <input id="adm-field-1691" required type="number" min={0} max={60} value={newDriver.experience_years} onChange={(e) => setNewDriver({ ...newDriver, experience_years: Number(e.target.value) })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                </div>
                <button type="submit" className="h-10 rounded-xl bg-blue-700 text-xs font-semibold text-white hover:bg-blue-800">
                  + Add Driver
                </button>
              </form>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {drivers.map((d) => (
                  <div key={d.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm flex items-center justify-between gap-4">
                    <div>
                      <p className="font-bold text-slate-900">{d.full_name}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{d.languages} · {d.experience_years} yrs</p>
                      <span className="mt-2 inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 uppercase">
                        {d.status.replace('_', ' ')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`Remove driver ${d.full_name}? This cannot be undone.`)) return;
                        try {
                          await apiRequest(`/admin/drivers/${d.id}`, { method: 'DELETE' });
                          setMsg(`Removed driver ${d.full_name}.`);
                          loadModule('drivers');
                        } catch (ex) {
                          handleApiError(ex);
                        }
                      }}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. ROUTES & DISTANCES */}
          {active === 'destinations' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">Manage highway distances (km) &amp; starting fares</p>
                <button
                  type="button"
                  onClick={() => setShowAddDest((s) => !s)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" /> {showAddDest ? 'Hide Form' : 'Add New Route'}
                </button>
              </div>

              {showAddDest && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    try {
                      const computedSlug = slugFor(newDest.slug, newDest.name, 'route');
                      await apiRequest('/admin/destinations', {
                        method: 'POST',
                        body: JSON.stringify({ ...newDest, slug: computedSlug }),
                      });
                      setMsg('Route added.');
                      setShowAddDest(false);
                      setNewDest({
                        slug: '',
                        name: '',
                        region: '',
                        distance_km: 140,
                        estimated_duration: '2h 30m',
                        starting_price: '2200',
                        summary: '',
                        image_url: '/images/india-route-agra.webp',
                      });
                      loadModule('destinations');
                      reloadSite();
                    } catch (ex) {
                      handleApiError(ex);
                    }
                  }}
                  className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm grid gap-3 sm:grid-cols-3"
                >
                  <div>
                    <label htmlFor="adm-field-1776" className="mb-1 block text-[11px] font-semibold text-slate-600">Web name (optional — made from the name)</label>
                    <input id="adm-field-1776" placeholder="e.g. trichy-thanjavur" value={newDest.slug} onChange={(e) => setNewDest({ ...newDest, slug: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-1780" className="mb-1 block text-[11px] font-semibold text-slate-600">Route Name</label>
                    <input id="adm-field-1780" required placeholder="Trichy → Thanjavur" value={newDest.name} onChange={(e) => setNewDest({ ...newDest, name: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-1784" className="mb-1 block text-[11px] font-semibold text-slate-600">Region</label>
                    <input id="adm-field-1784" required placeholder="Tamil Nadu" value={newDest.region} onChange={(e) => setNewDest({ ...newDest, region: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-1788" className="mb-1 block text-[11px] font-semibold text-slate-600">Distance (km)</label>
                    <input id="adm-field-1788" required type="number" min={1} value={newDest.distance_km} onChange={(e) => setNewDest({ ...newDest, distance_km: Number(e.target.value) })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-1792" className="mb-1 block text-[11px] font-semibold text-slate-600">Duration</label>
                    <input id="adm-field-1792" required placeholder="1h 30m" value={newDest.estimated_duration} onChange={(e) => setNewDest({ ...newDest, estimated_duration: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-1796" className="mb-1 block text-[11px] font-semibold text-slate-600">Starting Fare (₹)</label>
                    <input id="adm-field-1796" required value={newDest.starting_price} onChange={(e) => setNewDest({ ...newDest, starting_price: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div className="sm:col-span-3">
                    <label htmlFor="adm-field-1800" className="mb-1 block text-[11px] font-semibold text-slate-600">Summary</label>
                    <input id="adm-field-1800" placeholder="Short route description shown on user website" value={newDest.summary} onChange={(e) => setNewDest({ ...newDest, summary: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="adm-field-1804" className="mb-1 block text-[11px] font-semibold text-slate-600">Route Image URL</label>
                    <input id="adm-field-1804" required placeholder="/images/..." value={newDest.image_url} onChange={(e) => setNewDest({ ...newDest, image_url: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
                  </div>
                  <div className="flex items-end gap-2">
                    <label className="h-10 flex-1 flex items-center justify-center gap-2 rounded-xl border border-dashed border-blue-300 bg-blue-50/50 px-3 text-xs font-semibold text-blue-700 cursor-pointer hover:bg-blue-50">
                      <Upload className="h-4 w-4" /> Upload Photo
                      <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="hidden" onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleImageUpload(f, (url) => setNewDest((prev) => ({ ...prev, image_url: url })));
                      }} />
                    </label>
                    {newDest.image_url && (
                      <img src={newDest.image_url} alt="Route preview" className="h-10 w-16 rounded-lg border border-slate-200 object-cover shrink-0" />
                    )}
                  </div>
                  <button type="submit" className="h-10 rounded-xl bg-blue-700 text-xs font-semibold text-white sm:col-span-3">
                    Save Route
                  </button>
                </form>
              )}

              <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                {filteredDestinations.map((d) => {
                  const isEditing = editingDestId === d.id;
                  return (
                    <div key={d.id} className="rounded-2xl border border-slate-200/80 bg-white overflow-hidden shadow-sm flex flex-col">
                      <div className="relative aspect-[16/9] bg-slate-100">
                        <img src={d.image_url} alt={d.name} className="h-full w-full object-cover" />
                        <span className="absolute left-3 top-3 rounded-lg bg-slate-950/80 px-2.5 py-1 text-[11px] font-semibold text-white">
                          {d.distance_km} km
                        </span>
                      </div>
                      <div className="flex-1 p-5 flex flex-col justify-between space-y-3">
                        <div>
                          <p className="text-[11px] font-semibold text-blue-700">{d.region}</p>
                          <h3 className="text-base font-bold text-slate-900">{d.name}</h3>
                          <p className="text-xs text-slate-500 mt-1">
                            {d.estimated_duration} · Starts ₹{d.starting_price}
                          </p>
                        </div>

                        {isEditing ? (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              try {
                                await apiRequest(`/admin/destinations/${d.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({
                                    slug: d.slug,
                                    name: String(destEditForm.name),
                                    region: String(destEditForm.region),
                                    distance_km: Number(destEditForm.distance_km),
                                    estimated_duration: String(destEditForm.estimated_duration),
                                    starting_price: String(destEditForm.starting_price),
                                    summary: String(destEditForm.summary || ''),
                                    image_url: String(destEditForm.image_url || d.image_url),
                                    is_active: d.is_active,
                                    sort_order: d.sort_order,
                                  }),
                                });
                                setEditingDestId(null);
                                setMsg(`Updated ${destEditForm.name} distance to ${destEditForm.distance_km} km.`);
                                loadModule('destinations');
                                reloadSite();
                              } catch (ex) {
                                handleApiError(ex);
                              }
                            }}
                            className="border-t border-slate-100 pt-3 grid gap-2 grid-cols-2"
                          >
                            <div className="col-span-2">
                              <label htmlFor="adm-field-1876" className="text-[10px] font-semibold text-slate-500">Route Name</label>
                              <input id="adm-field-1876" required value={String(destEditForm.name || '')} onChange={(e) => setDestEditForm({ ...destEditForm, name: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1880" className="text-[10px] font-semibold text-slate-500">Distance (km)</label>
                              <input id="adm-field-1880" required type="number" min={1} max={20000} value={Number(destEditForm.distance_km || 0)} onChange={(e) => setDestEditForm({ ...destEditForm, distance_km: Number(e.target.value) })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs font-bold text-blue-700" />
                            </div>
                            <div>
                              <label htmlFor="adm-field-1884" className="text-[10px] font-semibold text-slate-500">Duration</label>
                              <input id="adm-field-1884" required value={String(destEditForm.estimated_duration || '')} onChange={(e) => setDestEditForm({ ...destEditForm, estimated_duration: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div className="col-span-2 flex items-end gap-2">
                              <div className="flex-1">
                                <label htmlFor="adm-field-1889" className="text-[10px] font-semibold text-slate-500">Route Image URL</label>
                                <input id="adm-field-1889" required value={String(destEditForm.image_url || '')} onChange={(e) => setDestEditForm({ ...destEditForm, image_url: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                              </div>
                              <label className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-dashed border-blue-300 bg-blue-50 px-2.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100">
                                <Upload className="h-3.5 w-3.5" /> Photo
                                <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="hidden" onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f) handleImageUpload(f, (url) => setDestEditForm((prev) => ({ ...prev, image_url: url })));
                                }} />
                              </label>
                            </div>
                            <div className="col-span-2">
                              <label htmlFor="adm-field-1901" className="text-[10px] font-semibold text-slate-500">Starting Fare (₹)</label>
                              <input id="adm-field-1901" required value={String(destEditForm.starting_price || '')} onChange={(e) => setDestEditForm({ ...destEditForm, starting_price: e.target.value })} className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs" />
                            </div>
                            <div className="col-span-2 flex justify-end gap-1.5 pt-1">
                              <button type="button" onClick={() => setEditingDestId(null)} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600">
                                Cancel
                              </button>
                              <button type="submit" className="rounded-lg bg-blue-700 px-3 py-1 text-xs font-semibold text-white">
                                Save Distance
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDestId(d.id);
                                setDestEditForm({
                                  name: d.name,
                                  region: d.region,
                                  distance_km: d.distance_km,
                                  estimated_duration: d.estimated_duration,
                                  starting_price: d.starting_price,
                                  summary: d.summary,
                                  image_url: d.image_url,
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit Distance
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm(`Delete the route ${d.name}? This cannot be undone.`)) return;
                                try {
                                  await apiRequest(`/admin/destinations/${d.id}`, { method: 'DELETE' });
                                  setMsg(`Deleted route ${d.name}.`);
                                  loadModule('destinations');
                                  reloadSite();
                                } catch (ex) {
                                  handleApiError(ex);
                                }
                              }}
                              className="inline-flex min-h-8 items-center px-1 text-xs font-semibold text-rose-600 hover:underline"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 7. PRICING RULES */}
          {active === 'pricing' && (
            <div className="grid gap-4 sm:grid-cols-2">
              {pricing.map((rule) => {
                const isEditingRule = editingPricingId === rule.id && pricingEditForm;
                return (
                  <div key={rule.id} className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm flex flex-col justify-between gap-4">
                    <div>
                      <span className="inline-block rounded-md bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold uppercase text-blue-700">
                        {rule.trip_type}
                      </span>
                      <h3 className="mt-2 text-lg font-bold text-slate-900">{rule.name}</h3>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600">
                        <div className="rounded-lg bg-slate-50 p-2.5">Multiplier: <strong>{rule.multiplier}x</strong></div>
                        <div className="rounded-lg bg-slate-50 p-2.5">Min Hours: <strong>{rule.min_hours}h</strong></div>
                        <div className="rounded-lg bg-slate-50 p-2.5">Night Fee: <strong>{rule.night_surcharge_pct}%</strong></div>
                        <div className="rounded-lg bg-slate-50 p-2.5">Cancel Window: <strong>{rule.cancellation_window_hours}h</strong></div>
                      </div>
                    </div>

                    {isEditingRule ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const savePricing = async () => {
                            try {
                              await apiRequest(`/admin/pricing/${rule.id}`, {
                                method: 'PUT',
                                body: JSON.stringify(pricingEditForm),
                              });
                              setEditingPricingId(null);
                              setPricingEditForm(null);
                              setMsg(`Updated ${pricingEditForm.name}.`);
                              loadModule('pricing');
                              reloadSite();
                            } catch (ex) {
                              handleApiError(ex, savePricing);
                            }
                          };
                          await savePricing();
                        }}
                        className="border-t border-slate-100 pt-3 grid gap-2 grid-cols-2 text-xs"
                      >
                        <div className="col-span-2">
                          <label htmlFor="adm-field-2004" className="text-[10px] font-semibold text-slate-500">Rule Name</label>
                          <input id="adm-field-2004"
                            required
                            value={pricingEditForm.name}
                            onChange={(e) => setPricingEditForm({ ...pricingEditForm, name: e.target.value })}
                            className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="adm-field-2013" className="text-[10px] font-semibold text-slate-500">Multiplier</label>
                          <input id="adm-field-2013"
                            required
                            value={pricingEditForm.multiplier}
                            onChange={(e) => setPricingEditForm({ ...pricingEditForm, multiplier: e.target.value })}
                            className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="adm-field-2022" className="text-[10px] font-semibold text-slate-500">Min Hours</label>
                          <input id="adm-field-2022"
                            required
                            type="number"
                            min={1}
                            max={72}
                            value={pricingEditForm.min_hours}
                            onChange={(e) => setPricingEditForm({ ...pricingEditForm, min_hours: Number(e.target.value) })}
                            className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="adm-field-2034" className="text-[10px] font-semibold text-slate-500">Night Fee (%)</label>
                          <input id="adm-field-2034"
                            required
                            value={pricingEditForm.night_surcharge_pct}
                            onChange={(e) => setPricingEditForm({ ...pricingEditForm, night_surcharge_pct: e.target.value })}
                            className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div>
                          <label htmlFor="adm-field-2043" className="text-[10px] font-semibold text-slate-500">Cancel Window (h)</label>
                          <input id="adm-field-2043"
                            required
                            type="number"
                            min={0}
                            max={168}
                            value={pricingEditForm.cancellation_window_hours}
                            onChange={(e) =>
                              setPricingEditForm({ ...pricingEditForm, cancellation_window_hours: Number(e.target.value) })
                            }
                            className="h-8 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                          />
                        </div>
                        <div className="col-span-2 flex justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPricingId(null);
                              setPricingEditForm(null);
                            }}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600"
                          >
                            Cancel
                          </button>
                          <button type="submit" className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white">
                            Save Rule
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPricingId(rule.id);
                            setPricingEditForm({
                              name: rule.name,
                              multiplier: String(rule.multiplier),
                              min_hours: rule.min_hours,
                              night_surcharge_pct: String(rule.night_surcharge_pct),
                              cancellation_window_hours: rule.cancellation_window_hours,
                              is_active: rule.is_active,
                            });
                          }}
                          className="inline-flex h-10 items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const toggleRule = async () => {
                              try {
                                await apiRequest(`/admin/pricing/${rule.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({
                                    name: rule.name,
                                    multiplier: rule.multiplier,
                                    min_hours: rule.min_hours,
                                    night_surcharge_pct: rule.night_surcharge_pct,
                                    cancellation_window_hours: rule.cancellation_window_hours,
                                    is_active: !rule.is_active,
                                  }),
                                });
                                setMsg('Pricing rule updated.');
                                loadModule('pricing');
                                reloadSite();
                              } catch (ex) {
                                handleApiError(ex, toggleRule);
                              }
                            };
                            await toggleRule();
                          }}
                          className={`flex-1 h-10 rounded-xl text-xs font-semibold transition ${
                            rule.is_active
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200'
                          }`}
                        >
                          {rule.is_active ? 'Active — Click to Disable' : 'Inactive — Click to Enable'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* 8. REVIEWS */}
          {active === 'reviews' && (
            <div className="grid gap-4 md:grid-cols-2">
              {reviews.map((r) => (
                <div key={r.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-amber-600">{'★'.repeat(r.rating)}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${r.is_published ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                        {r.is_published ? 'Published' : 'Hidden'}
                      </span>
                    </div>
                    <h3 className="mt-2 font-bold text-slate-900">{r.title}</h3>
                    <p className="mt-1 text-xs text-slate-600">{r.comment}</p>
                    <p className="mt-2 text-[11px] font-semibold text-slate-500">— {r.author_name}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiRequest(`/admin/reviews/${r.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ is_published: !r.is_published }),
                          });
                          setMsg(`Review ${r.is_published ? 'unpublished' : 'published'}.`);
                          loadModule('reviews');
                          reloadSite();
                        } catch (ex) {
                          handleApiError(ex);
                        }
                      }}
                      className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {r.is_published ? 'Unpublish' : 'Publish'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm('Delete this review? This cannot be undone.')) return;
                        try {
                          await apiRequest(`/admin/reviews/${r.id}`, { method: 'DELETE' });
                          setMsg('Review deleted.');
                          loadModule('reviews');
                          reloadSite();
                        } catch (ex) {
                          handleApiError(ex);
                        }
                      }}
                      className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 9. CONTACT & COMPANY LOCATIONS */}
          {active === 'contact' && contact && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const locs =
                    contact.locations && contact.locations.length > 0
                      ? contact.locations
                      : [contact.headquarters];
                  await apiRequest('/admin/contact', {
                    method: 'PUT',
                    body: JSON.stringify({ ...contact, locations: locs, headquarters: locs[0] || contact.headquarters }),
                  });
                  setMsg('Contact details and company locations updated.');
                  reloadSite();
                } catch (ex) {
                  handleApiError(ex);
                }
              }}
              className="grid grid-cols-1 gap-6 lg:grid-cols-12"
            >
              <div className="min-w-0 lg:col-span-6 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4">
                <h2 className="text-base font-bold text-slate-900">Direct Channels</h2>
                <div className="grid gap-3">
                  <div>
                    <label htmlFor="adm-field-2217" className="mb-1 block text-xs font-semibold text-slate-600">Phone</label>
                    <input id="adm-field-2217" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-2221" className="mb-1 block text-xs font-semibold text-slate-600">WhatsApp</label>
                    <input id="adm-field-2221" value={contact.whatsapp} onChange={(e) => setContact({ ...contact, whatsapp: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-2225" className="mb-1 block text-xs font-semibold text-slate-600">Email</label>
                    <input id="adm-field-2225" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-2229" className="mb-1 block text-xs font-semibold text-slate-600">Instagram URL</label>
                    <input id="adm-field-2229" value={contact.instagram} onChange={(e) => setContact({ ...contact, instagram: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="adm-field-2233" className="mb-1 block text-xs font-semibold text-slate-600">Instagram Handle</label>
                    <input id="adm-field-2233" value={contact.instagram_handle} onChange={(e) => setContact({ ...contact, instagram_handle: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                  </div>
                </div>
              </div>

              <div className="min-w-0 lg:col-span-6 rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm flex flex-col justify-between space-y-4">
                <div className="space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Company &amp; Branch Locations</h2>
                    <p className="text-xs text-slate-500">Shown when clicking the Location icon at the top of the website.</p>
                  </div>

                  <div className="flex gap-2">
                    <input
                      value={newCompanyLocation}
                      onChange={(e) => setNewCompanyLocation(e.target.value)}
                      placeholder="Add new location (e.g. Central Bus Stand, Trichy)"
                      className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = newCompanyLocation.trim();
                        if (!trimmed) return;
                        const currentLocs = contact.locations && contact.locations.length > 0 ? contact.locations : [contact.headquarters];
                        setContact({ ...contact, locations: [...currentLocs, trimmed] });
                        setNewCompanyLocation('');
                      }}
                      className="h-10 rounded-xl bg-blue-50 border border-blue-200 px-3.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                    >
                      + Add
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(contact.locations && contact.locations.length > 0 ? contact.locations : [contact.headquarters]).map((loc, idx) => (
                      <div key={`${loc}-${idx}`} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                        <span className="flex items-center gap-2 font-medium text-slate-800 min-w-0">
                          <MapPin className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                          <span className="truncate">{idx === 0 ? 'Primary: ' : `Branch ${idx + 1}: `}{loc}</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(loc)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-700 hover:underline inline-flex min-h-8 items-center gap-0.5 px-1"
                          >
                            Map <ExternalLink className="h-3 w-3" />
                          </a>
                          {(contact.locations?.length || 1) > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const list = (contact.locations || [contact.headquarters]).filter((_, i) => i !== idx);
                                setContact({ ...contact, locations: list, headquarters: list[0] || contact.headquarters });
                              }}
                              className="inline-flex min-h-8 items-center px-1 font-semibold text-rose-600 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <button type="submit" className="h-11 w-full rounded-xl bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800">
                  Save Contact &amp; Locations
                </button>
              </div>
            </form>
          )}

          {/* 10. WEBSITE CONTENT */}
          {active === 'content' && content && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiRequest('/admin/content', { method: 'PUT', body: JSON.stringify(content) });
                  setMsg('Website content updated.');
                  reloadSite();
                } catch (ex) {
                  handleApiError(ex);
                }
              }}
              className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 max-w-3xl"
            >
              <div className="flex items-center gap-2 text-blue-700">
                <Sparkles className="h-4 w-4" />
                <h2 className="text-base font-bold text-slate-900">Homepage Hero Copy</h2>
              </div>
              <div>
                <label htmlFor="adm-field-2329" className="mb-1 block text-xs font-semibold text-slate-600">Brand Name</label>
                <input id="adm-field-2329" value={content.brand_name} onChange={(e) => setContent({ ...content, brand_name: e.target.value })} className="h-11 w-full rounded-xl border border-slate-300 px-4 text-sm" />
              </div>
              <div>
                <label htmlFor="adm-field-2333" className="mb-1 block text-xs font-semibold text-slate-600">Hero Eyebrow</label>
                <input id="adm-field-2333" value={content.hero_eyebrow} onChange={(e) => setContent({ ...content, hero_eyebrow: e.target.value })} className="h-11 w-full rounded-xl border border-slate-300 px-4 text-sm" />
              </div>
              <div>
                <label htmlFor="adm-field-2337" className="mb-1 block text-xs font-semibold text-slate-600">Hero Headline</label>
                <input id="adm-field-2337" value={content.hero_headline} onChange={(e) => setContent({ ...content, hero_headline: e.target.value })} className="h-11 w-full rounded-xl border border-slate-300 px-4 text-sm" />
              </div>
              <div>
                <label htmlFor="adm-field-2341" className="mb-1 block text-xs font-semibold text-slate-600">Hero Subheadline</label>
                <textarea id="adm-field-2341" rows={2} value={content.hero_subheadline} onChange={(e) => setContent({ ...content, hero_subheadline: e.target.value })} className="w-full rounded-xl border border-slate-300 p-4 text-sm" />
              </div>
              <button type="submit" className="h-11 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800">
                Publish Content
              </button>
            </form>
          )}

          {/* 11. ADMIN ACCOUNTS */}
          {active === 'admins' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const createAdmin = async () => {
                    try {
                      await apiRequest('/admin/admins', {
                        method: 'POST',
                        body: JSON.stringify(newAdmin),
                      });
                      setMsg('Admin created.');
                      setNewAdmin({ email: '', full_name: '', password: '', role: 'admin' });
                      loadModule('admins');
                    } catch (ex) {
                      handleApiError(ex, createAdmin);
                    }
                  };
                  await createAdmin();
                }}
                className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm grid gap-3 sm:grid-cols-2"
              >
                <input required type="email" placeholder="Admin Email" value={newAdmin.email} onChange={(e) => setNewAdmin({ ...newAdmin, email: e.target.value })} className="h-10 rounded-xl border border-slate-300 px-3 text-xs" />
                <input required placeholder="Full Name" value={newAdmin.full_name} onChange={(e) => setNewAdmin({ ...newAdmin, full_name: e.target.value })} className="h-10 rounded-xl border border-slate-300 px-3 text-xs" />
                <input required type="password" minLength={8} maxLength={128} autoComplete="new-password" aria-label="Password" placeholder="Password (8+ chars: upper, lower, digit, symbol)" value={newAdmin.password} onChange={(e) => setNewAdmin({ ...newAdmin, password: e.target.value })} className="h-10 rounded-xl border border-slate-300 px-3 text-xs" />
                <select value={newAdmin.role} onChange={(e) => setNewAdmin({ ...newAdmin, role: e.target.value })} className="h-10 rounded-xl border border-slate-300 px-3 text-xs">
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
                <button type="submit" className="h-10 rounded-xl bg-blue-700 text-xs font-semibold text-white sm:col-span-2">
                  + Add Administrator
                </button>
              </form>

              <div className="space-y-3">
                {admins.map((a) => (
                  <div key={a.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm flex items-center justify-between">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{a.full_name} ({a.role})</p>
                      <p className="text-xs text-slate-500">{a.email}</p>
                    </div>
                    {a.id !== user?.id && (
                      <button
                        type="button"
                        onClick={async () => {
                          const toggleAdmin = async () => {
                            try {
                              await apiRequest(`/admin/admins/${a.id}`, {
                                method: 'PATCH',
                                body: JSON.stringify({ is_active: !a.is_active }),
                              });
                              loadModule('admins');
                            } catch (ex) {
                              handleApiError(ex, toggleAdmin);
                            }
                          };
                          await toggleAdmin();
                        }}
                        className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        {a.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 14. SYSTEM SETTINGS */}
          {active === 'settings' && sysSettings && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const saveSettings = async () => {
                  try {
                    await apiRequest('/admin/settings', { method: 'PUT', body: JSON.stringify(sysSettings) });
                    setMsg('System settings saved.');
                    reloadSite();
                  } catch (ex) {
                    handleApiError(ex, saveSettings);
                  }
                };
                await saveSettings();
              }}
              className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 max-w-2xl"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="adm-field-2440" className="mb-1 block text-xs font-semibold text-slate-600">Currency</label>
                  <select id="adm-field-2440"
                    value={sysSettings.currency}
                    onChange={(e) => setSysSettings({ ...sysSettings, currency: e.target.value })}
                    className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm"
                  >
                    {['INR', 'USD', 'EUR', 'GBP', 'CHF'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="adm-field-2452" className="mb-1 block text-xs font-semibold text-slate-600">Default Cancellation Window (Hours)</label>
                  <input id="adm-field-2452"
                    type="number"
                    value={sysSettings.default_cancellation_hours}
                    onChange={(e) => setSysSettings({ ...sysSettings, default_cancellation_hours: Number(e.target.value) })}
                    className="h-11 w-full rounded-xl border border-slate-300 px-4 text-sm"
                  />
                </div>
              </div>
              <button type="submit" className="h-11 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800">
                Save Settings
              </button>
            </form>
          )}

          {active === 'settings' && (
            <ChangePasswordCard
              onChanged={async () => {
                await logout();
                navigate('/admin/login', { replace: true });
              }}
            />
          )}
        </main>
      </div>

      {/* BOOKING DETAILS VIEW & EDIT MODAL */}
      {editingBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-bold uppercase text-blue-700">{editingBooking.booking_reference}</p>
                <h2 className="text-xl font-bold text-slate-900">View &amp; Edit Booking Details</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingBooking(null)}
                className="rounded-xl border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiRequest(`/admin/bookings/${editingBooking.id}`, {
                    method: 'PUT',
                    body: JSON.stringify({
                      trip_type: bookingForm.trip_type,
                      pickup_location: bookingForm.pickup_location,
                      destination_text: bookingForm.destination_text,
                      travel_date: bookingForm.travel_date,
                      return_date: bookingForm.return_date || null,
                      pickup_time: bookingForm.pickup_time,
                      passengers: Number(bookingForm.passengers),
                      vehicle_id: bookingForm.vehicle_id,
                      driver_id: bookingForm.driver_id || null,
                      customer_name: bookingForm.customer_name,
                      customer_phone: bookingForm.customer_phone,
                      customer_email: bookingForm.customer_email,
                      requirements: bookingForm.requirements || null,
                      quoted_price: String(bookingForm.quoted_price ?? '').trim() || null,
                      status: bookingForm.status,
                      note: bookingForm.note || null,
                    }),
                  });
                  setEditingBooking(null);
                  setMsg(`Updated booking ${editingBooking.booking_reference}.`);
                  loadModule('bookings');
                } catch (ex) {
                  handleApiError(ex);
                }
              }}
              className="grid gap-3 sm:grid-cols-2 text-xs"
            >
              <div>
                <label htmlFor="adm-field-2531" className="mb-1 block font-semibold text-slate-600">Trip Type</label>
                <select id="adm-field-2531" value={String(bookingForm.trip_type)} onChange={(e) => setBookingForm({ ...bookingForm, trip_type: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs">
                  <option value="outstation">Outstation</option>
                  <option value="local">Local Hourly</option>
                  <option value="airport">Airport</option>
                </select>
              </div>
              <div>
                <label htmlFor="adm-field-2539" className="mb-1 block font-semibold text-slate-600">Status</label>
                <select id="adm-field-2539" value={String(bookingForm.status)} onChange={(e) => setBookingForm({ ...bookingForm, status: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs">
                  {[editingBooking.status, ...(NEXT_STATUSES[editingBooking.status] || [])].map((s) => (
                    <option key={s} value={s}>{s.replace('_', ' ').toUpperCase()}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="adm-field-2547" className="mb-1 block font-semibold text-slate-600">Pickup Location</label>
                <input id="adm-field-2547" required value={String(bookingForm.pickup_location || '')} onChange={(e) => setBookingForm({ ...bookingForm, pickup_location: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2551" className="mb-1 block font-semibold text-slate-600">Destination</label>
                <input id="adm-field-2551" required value={String(bookingForm.destination_text || '')} onChange={(e) => setBookingForm({ ...bookingForm, destination_text: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2555" className="mb-1 block font-semibold text-slate-600">Travel Date</label>
                <input id="adm-field-2555" type="date" required value={String(bookingForm.travel_date || '')} onChange={(e) => setBookingForm({ ...bookingForm, travel_date: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2559" className="mb-1 block font-semibold text-slate-600">Return Date</label>
                <input id="adm-field-2559" type="date" value={String(bookingForm.return_date || '')} onChange={(e) => setBookingForm({ ...bookingForm, return_date: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2563" className="mb-1 block font-semibold text-slate-600">Pickup Time</label>
                <input id="adm-field-2563" type="time" required value={String(bookingForm.pickup_time || '')} onChange={(e) => setBookingForm({ ...bookingForm, pickup_time: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2567" className="mb-1 block font-semibold text-slate-600">Passengers</label>
                <input id="adm-field-2567" type="number" min={1} max={20} required value={Number(bookingForm.passengers || 1)} onChange={(e) => setBookingForm({ ...bookingForm, passengers: Number(e.target.value) })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2571" className="mb-1 block font-semibold text-slate-600">Assigned Car</label>
                <select id="adm-field-2571" value={String(bookingForm.vehicle_id || '')} onChange={(e) => setBookingForm({ ...bookingForm, vehicle_id: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs">
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>{v.name} ({v.passenger_capacity}S)</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="adm-field-2579" className="mb-1 block font-semibold text-slate-600">Assigned Driver</label>
                <select id="adm-field-2579" value={String(bookingForm.driver_id || '')} onChange={(e) => setBookingForm({ ...bookingForm, driver_id: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs">
                  <option value="">Unassigned</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>{d.full_name} ({d.status})</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="adm-field-2588" className="mb-1 block font-semibold text-slate-600">Customer Name</label>
                <input id="adm-field-2588" required value={String(bookingForm.customer_name || '')} onChange={(e) => setBookingForm({ ...bookingForm, customer_name: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2592" className="mb-1 block font-semibold text-slate-600">Customer Phone</label>
                <input id="adm-field-2592" required value={String(bookingForm.customer_phone || '')} onChange={(e) => setBookingForm({ ...bookingForm, customer_phone: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2596" className="mb-1 block font-semibold text-slate-600">Customer Email</label>
                <input id="adm-field-2596" type="email" required value={String(bookingForm.customer_email || '')} onChange={(e) => setBookingForm({ ...bookingForm, customer_email: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div>
                <label htmlFor="adm-field-2600" className="mb-1 block font-semibold text-slate-600">Quoted Price (₹)</label>
                <input id="adm-field-2600" placeholder="Fare to be confirmed" value={String(bookingForm.quoted_price ?? '')} onChange={(e) => setBookingForm({ ...bookingForm, quoted_price: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs font-bold text-blue-700" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="adm-field-2604" className="mb-1 block font-semibold text-slate-600">Cabin / Special Requirements</label>
                <input id="adm-field-2604" value={String(bookingForm.requirements || '')} onChange={(e) => setBookingForm({ ...bookingForm, requirements: e.target.value })} className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="adm-field-2608" className="mb-1 block font-semibold text-slate-600">Note to customer (optional, shown on their tracking page)</label>
                <input id="adm-field-2608" value={String(bookingForm.note || '')} onChange={(e) => setBookingForm({ ...bookingForm, note: e.target.value })} maxLength={300} placeholder="e.g. Driver will call 30 minutes before pickup" className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs" />
              </div>

              {editingBooking.status_history.length > 0 && (
                <div className="sm:col-span-2 rounded-xl bg-slate-50 p-3 space-y-1">
                  <p className="font-semibold text-slate-700">Status History</p>
                  {editingBooking.status_history.map((h) => (
                    <p key={h.id} className="text-[11px] text-slate-600">
                      <span className="font-semibold uppercase text-blue-700">{h.to_status}</span>
                      {h.note ? ` — ${h.note}` : ''} ({new Date(h.created_at).toLocaleString()})
                    </p>
                  ))}
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingBooking(null)} className="h-10 rounded-xl border border-slate-300 px-4 font-semibold text-slate-700">
                  Cancel
                </button>
                <button type="submit" className="h-10 rounded-xl bg-blue-700 px-6 font-semibold text-white">
                  Save Booking Details
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ReauthModal
        open={reauthOpen}
        onClose={() => {
          setReauthOpen(false);
          pendingReauthAction.current = null;
        }}
        onVerified={() => {
          const action = pendingReauthAction.current;
          pendingReauthAction.current = null;
          if (action) void action();
        }}
      />
    </div>
  );
}
