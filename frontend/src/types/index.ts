export type UserRole = 'customer' | 'admin' | 'super_admin';

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  email_verified: boolean;
  mfa_enabled: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface Vehicle {
  id: string;
  slug: string;
  name: string;
  category: string;
  tagline: string;
  passenger_capacity: number;
  luggage_capacity: number;
  hourly_rate: string;
  daily_rate: string;
  airport_flat_rate: string;
  per_km_rate: string;
  ac_surcharge: string;
  osrm_per_km_rate: string | null;
  is_available: boolean;
  featured: boolean;
  image_url: string;
  gallery_urls: string[];
  specs: {
    powertrain?: string;
    cabin?: string;
    amenities?: string[];
  };
  sort_order: number;
}

export interface Destination {
  id: string;
  slug: string;
  name: string;
  region: string;
  distance_km: number;
  estimated_duration: string;
  starting_price: string;
  summary: string;
  image_url: string;
  is_active: boolean;
  sort_order: number;
}

export interface Driver {
  id: string;
  full_name: string;
  phone?: string;
  license_number?: string;
  languages: string;
  experience_years: number;
  status: 'available' | 'on_trip' | 'off_duty';
  avatar_url?: string | null;
}

export interface PricingRule {
  id: string;
  name: string;
  trip_type: 'local' | 'outstation' | 'airport';
  multiplier: string;
  min_hours: number;
  night_surcharge_pct: string;
  cancellation_window_hours: number;
  is_active: boolean;
}

export type BookingStatus =
  | 'pending'
  | 'confirmed'
  | 'assigned'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'rejected';

export interface BookingStatusHistoryItem {
  id: string;
  from_status: string | null;
  to_status: BookingStatus;
  note: string | null;
  created_at: string;
}

export interface Booking {
  id: string;
  booking_reference: string;
  customer_id: string | null;
  vehicle_id: string;
  driver_id: string | null;
  destination_id: string | null;
  trip_type: 'local' | 'outstation' | 'airport';
  pickup_location: string;
  destination_text: string;
  travel_date: string;
  return_date: string | null;
  pickup_time: string;
  passengers: number;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  requirements: string | null;
  quoted_price: string | null;
  currency: string;
  status: BookingStatus;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  vehicle?: Vehicle | null;
  driver?: Driver | null;
  status_history: BookingStatusHistoryItem[];
}

export interface Review {
  id: string;
  author_name: string;
  author_title: string;
  rating: number;
  title: string;
  comment: string;
  is_published: boolean;
  created_at: string;
}

export interface ContactInfo {
  phone: string;
  whatsapp: string;
  email: string;
  instagram: string;
  instagram_handle: string;
  headquarters: string;
  locations?: string[];
}

export interface HomepageContent {
  brand_name: string;
  hero_eyebrow: string;
  hero_headline: string;
  hero_subheadline: string;
  experiences: Array<{
    title: string;
    subtitle: string;
    image: string;
  }>;
}

export interface PublicBootstrap {
  vehicles: Vehicle[];
  destinations: Destination[];
  reviews: Review[];
  pricing_rules: PricingRule[];
  contact: ContactInfo;
  content: HomepageContent;
  currency: string;
  cancellation_window_hours: number;
  booking_reference_email_available?: boolean;
  location_search_available?: boolean;
}

export interface NotificationItem {
  id: string;
  recipient_role: string;
  title: string;
  message: string;
  category: string;
  is_read: boolean;
  related_booking_id: string | null;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  ip_address: string | null;
  details: Record<string, unknown>;
  created_at: string;
}
