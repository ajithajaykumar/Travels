const storageKey = 'kgr-booking-history';
const recentLimit = 20;

export const bookingHistorySignInPath = '/login?from=booking-history';
export const bookingHistoryRegisterPath = '/register?from=booking-history';

export interface SavedBooking {
  reference: string;
  travelDate: string;
}

export function getSavedBookings(): SavedBooking[] {
  try {
    const entries: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]');
    if (!Array.isArray(entries)) return [];
    return entries.filter((entry): entry is SavedBooking => (
      entry && typeof entry.reference === 'string' && typeof entry.travelDate === 'string'
    )).slice(0, recentLimit);
  } catch {
    return [];
  }
}

export function rememberBooking(booking: SavedBooking): void {
  try {
    const older = getSavedBookings().filter(({ reference }) => reference !== booking.reference);
    window.localStorage.setItem(storageKey, JSON.stringify([booking, ...older].slice(0, recentLimit)));
  } catch {
    // The tracking reference remains available even when browser storage is disabled.
  }
}

export function trackingPath(reference: string): string {
  return `/track?ref=${encodeURIComponent(reference)}`;
}
