import { Bell, Calendar, LifeBuoy, Lock, Star, User as UserIcon } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useSiteData } from '../context/SiteDataContext';
import { ApiError, apiRequest } from '../lib/api';
import { formatMoney } from '../lib/format';
import type { Booking, NotificationItem, Review } from '../types';

type Tab = 'upcoming' | 'history' | 'profile' | 'reviews' | 'support';

export default function CustomerDashboard() {
  const { user, loading: authLoading, refreshUser } = useAuth();
  const { data: siteData } = useSiteData();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab') as Tab | null;
  const tab: Tab =
    rawTab && ['upcoming', 'history', 'reviews', 'profile', 'support'].includes(rawTab)
      ? rawTab
      : 'upcoming';
  const setTab = (next: Tab) => {
    if (next === 'upcoming') {
      setSearchParams({});
    } else {
      setSearchParams({ tab: next });
    }
  };
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [myReviews, setMyReviews] = useState<Review[]>([]);
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');

  const [revTitle, setRevTitle] = useState('');
  const [revComment, setRevComment] = useState('');
  const [revRating, setRevRating] = useState(5);
  const [revBookingId, setRevBookingId] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [bRes, nRes, rRes] = await Promise.all([
        apiRequest<{ items: Booking[] }>('/bookings/my'),
        apiRequest<NotificationItem[]>('/customer/notifications'),
        apiRequest<Review[]>('/customer/reviews'),
      ]);
      setBookings(bRes.items);
      setNotifications(nRes);
      setMyReviews(rRes);
    } catch {
      // handled gracefully
    }
  }, []);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name);
      setPhone(user.phone || '');
      loadData();
    }
  }, [user, loadData]);

  if (authLoading) return <div className="min-h-screen bg-slate-50 pt-32 text-center text-slate-500">Loading dashboard...</div>;
  if (!user) return <Navigate to="/login" replace />;

  const upcoming = bookings.filter((b) => ['pending', 'confirmed', 'assigned', 'in_progress'].includes(b.status));
  const previous = bookings.filter((b) => ['completed', 'cancelled', 'rejected'].includes(b.status));

  const handleCancel = async (bookingId: string) => {
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest<Booking>(`/bookings/my/${bookingId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason || 'Schedule changed' }),
      });
      setSelectedBooking(updated);
      setCancelReason('');
      setMsg(`Booking ${updated.booking_reference} cancelled.`);
      loadData();
    } catch (e) {
      setErr(e instanceof ApiError ? e.detail : 'Unable to cancel booking.');
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/customer/profile', {
        method: 'PUT',
        body: JSON.stringify({ full_name: fullName, phone }),
      });
      await refreshUser();
      setMsg('Profile updated.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.detail : 'Update failed.');
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/customer/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: curPass, new_password: newPass }),
      });
      setCurPass('');
      setNewPass('');
      setMsg('Password changed successfully.');
    } catch (e) {
      setErr(e instanceof ApiError ? e.errors?.[0]?.message || e.detail : 'Password change failed.');
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/customer/reviews', {
        method: 'POST',
        body: JSON.stringify({
          booking_id: revBookingId || null,
          rating: revRating,
          title: revTitle,
          comment: revComment,
        }),
      });
      setRevTitle('');
      setRevComment('');
      setMsg('Thank you! Your review has been submitted for approval.');
      loadData();
    } catch (e) {
      setErr(e instanceof ApiError ? e.detail : 'Unable to submit review.');
    }
  };

  const contact = siteData?.contact;

  return (
    <div className="min-h-screen bg-slate-50 pt-24 pb-16 safe-px">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Customer Dashboard</p>
            <h1 className="mt-1 text-3xl font-bold text-slate-900">Namaste, {user.full_name}</h1>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'upcoming', label: `Active (${upcoming.length})`, icon: Calendar },
                { id: 'history', label: `Past Trips (${previous.length})`, icon: Bell },
                { id: 'reviews', label: 'Reviews', icon: Star },
                { id: 'profile', label: 'Profile & Password', icon: UserIcon },
                { id: 'support', label: '24x7 Support', icon: LifeBuoy },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  tab === id
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" /> {label}
              </button>
            ))}
          </div>
        </div>

        {msg && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{msg}</div>}
        {err && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{err}</div>}

        {notifications.some((n) => !n.is_read) && (
          <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-800">Trip Updates</p>
            {notifications.filter((n) => !n.is_read).slice(0, 3).map((n) => (
              <div key={n.id} className="flex items-center justify-between gap-4 text-sm border-t border-blue-100 pt-2">
                <div>
                  <span className="font-semibold text-slate-900">{n.title}: </span>
                  <span className="text-slate-700">{n.message}</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/customer/notifications/${n.id}/read`, { method: 'POST' });
                    loadData();
                  }}
                  className="text-xs font-semibold text-blue-700 shrink-0 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            ))}
          </div>
        )}

        {(tab === 'upcoming' || tab === 'history') && (
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7 space-y-4">
              {(tab === 'upcoming' ? upcoming : previous).length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  No bookings found in this section.
                </div>
              ) : (
                (tab === 'upcoming' ? upcoming : previous).map((b) => (
                  <div
                    key={b.id}
                    onClick={() => setSelectedBooking(b)}
                    className={`cursor-pointer rounded-2xl border bg-white p-5 shadow-card transition ${
                      selectedBooking?.id === b.id ? 'border-blue-600 ring-2 ring-blue-600/15' : 'border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <span className="text-xs font-semibold text-blue-700">{b.booking_reference}</span>
                        <h3 className="text-lg font-bold text-slate-900">{b.vehicle?.name}</h3>
                      </div>
                      <StatusBadge status={b.status} />
                    </div>
                    <p className="mt-2.5 text-sm font-medium text-slate-700">
                      {b.pickup_location} → {b.destination_text}
                    </p>
                    <div className="mt-3 flex flex-wrap justify-between text-xs text-slate-500">
                      <span>{b.travel_date} · {b.pickup_time.slice(0, 5)}</span>
                      <span className="text-sm font-bold text-slate-900">
                        {formatMoney(b.quoted_price, b.currency)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="lg:col-span-5">
              {selectedBooking ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4 sticky top-24">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                    <h3 className="text-xl font-bold text-slate-900">{selectedBooking.booking_reference}</h3>
                    <StatusBadge status={selectedBooking.status} />
                  </div>

                  <div className="space-y-2 text-sm text-slate-700">
                    <p><span className="text-slate-500">Trip Type:</span> <span className="capitalize font-medium">{selectedBooking.trip_type}</span></p>
                    <p><span className="text-slate-500">Passengers:</span> <span className="font-medium">{selectedBooking.passengers}</span></p>
                    <p>
                      <span className="text-slate-500">Driver:</span>{' '}
                      <span className="font-medium">
                        {selectedBooking.driver ? selectedBooking.driver.full_name : 'Assigned after confirmation'}
                      </span>
                    </p>
                    {selectedBooking.requirements && (
                      <p><span className="text-slate-500">Notes:</span> {selectedBooking.requirements}</p>
                    )}
                  </div>

                  <div className="border-t border-slate-200 pt-4 space-y-2">
                    <p className="text-xs font-semibold uppercase text-slate-500">Status History</p>
                    {selectedBooking.status_history.map((h) => (
                      <div key={h.id} className="text-xs flex justify-between gap-2">
                        <span className="text-slate-700 capitalize">{h.to_status.replace('_', ' ')} — {h.note}</span>
                        <span className="text-slate-400 shrink-0">{new Date(h.created_at).toLocaleDateString()}</span>
                      </div>
                    ))}
                  </div>

                  {['pending', 'confirmed', 'assigned'].includes(selectedBooking.status) && (
                    <div className="border-t border-slate-200 pt-4 space-y-3">
                      <input
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Cancellation reason (optional)"
                        className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => handleCancel(selectedBooking.id)}
                        className="h-10 w-full rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Cancel Booking
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  Click any booking to inspect driver details, fare, and status history.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'reviews' && (
          <div className="grid gap-6 md:grid-cols-2">
            <form onSubmit={handleReviewSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
              <h2 className="text-xl font-bold text-slate-900">Write a Review</h2>
              <select
                value={revBookingId}
                onChange={(e) => setRevBookingId(e.target.value)}
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              >
                <option value="">General Experience</option>
                {bookings.filter((b) => b.status === 'completed').map((b) => (
                  <option key={b.id} value={b.id}>{b.booking_reference} — {b.vehicle?.name}</option>
                ))}
              </select>
              <div className="flex gap-2">
                {[1, 2, 3, 4, 5].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRevRating(r)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                      revRating >= r ? 'border-amber-400 text-amber-800 bg-amber-50' : 'border-slate-200 text-slate-500'
                    }`}
                  >
                    {r} ★
                  </button>
                ))}
              </div>
              <input
                required
                value={revTitle}
                onChange={(e) => setRevTitle(e.target.value)}
                placeholder="Short review title"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
              />
              <textarea
                required
                rows={4}
                value={revComment}
                onChange={(e) => setRevComment(e.target.value)}
                placeholder="Share your feedback about car cleanliness and driver..."
                className="w-full rounded-xl border border-slate-300 bg-white p-3.5 text-sm text-slate-900"
              />
              <button
                type="submit"
                className="h-11 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800"
              >
                Submit Review
              </button>
            </form>

            <div className="space-y-4">
              {myReviews.map((rev) => (
                <div key={rev.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card space-y-2">
                  <div className="flex justify-between text-xs font-semibold text-amber-600">
                    <span>{'★'.repeat(rev.rating)}</span>
                    <span className="text-slate-500">{rev.is_published ? 'Published' : 'Pending Approval'}</span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{rev.title}</h3>
                  <p className="text-sm text-slate-600">{rev.comment}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'profile' && (
          <div className="grid gap-6 md:grid-cols-2">
            <form onSubmit={handleProfileSave} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
              <h2 className="text-xl font-bold text-slate-900">Your Profile</h2>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full Name"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
              />
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="Mobile Number"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
              />
              <button
                type="submit"
                className="h-11 rounded-xl bg-blue-700 px-6 text-sm font-semibold text-white"
              >
                Save Profile
              </button>
            </form>

            <form onSubmit={handlePasswordChange} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card space-y-4">
              <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                <Lock className="h-5 w-5 text-blue-700" /> Change Password
              </h2>
              <input
                type="password"
                required
                value={curPass}
                onChange={(e) => setCurPass(e.target.value)}
                placeholder="Current password"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
              />
              <input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                aria-label="New password"
                aria-describedby="change-password-hint"
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="New password"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
              />
              <p id="change-password-hint" className="text-xs text-slate-600">At least 8 characters, one uppercase letter, and one special character.</p>
              <button
                type="submit"
                className="h-11 rounded-xl border border-slate-300 px-6 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Update Password
              </button>
            </form>
          </div>
        )}

        {tab === 'support' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-card space-y-4">
            <h2 className="text-2xl font-bold text-slate-900">24x7 Travel Support</h2>
            <p className="text-sm text-slate-600">
              Need help with a pickup change, outstation schedule, or driver contact? Reach our Trichy dispatch desk anytime:
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <a
                href={`tel:${(contact?.phone || '+919385394338').replace(/[^+\d]/g, '')}`}
                aria-label="Call Support"
                title="Call Support"
                className="rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white"
              >
                Call Support
              </a>
              <a
                href={`https://wa.me/${(contact?.whatsapp || '+919385394338').replace(/[^0-9]/g, '')}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white"
              >
                WhatsApp Support
              </a>
              <a
                href={`mailto:${contact?.email || 'bookings@kgrtravels.in'}`}
                className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-800"
              >
                Email Support
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
