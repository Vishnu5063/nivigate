export interface Hub {
  hub_id: string;
  name: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
  safe_features?: string[];
  corridor_id?: string;
}

export interface Corridor {
  id: string;
  code: string;
  name: string;
  highlight?: string;
  solo_cab_rate_km: number;
}

export interface RouteGeo {
  geometry: [number, number][];
  distance_km?: number;
  duration_min?: number;
  steps?: { instruction: string; distance_m?: number }[];
}

export interface FaceStatus {
  status: "ACTIVE" | "EXPIRING_SOON" | "EXPIRED" | "UNENROLLED";
  remaining_ms: number;
  expires_at: number | null;
  valid: boolean;
}

export type RoleMode = "RIDER" | "GIVER";

export interface UserProfile {
  user_id: string;
  display_name: string;
  handle: string;
  gender: string;
  kyc_status: string;
  reg_no?: string;
  uni_email?: string;
  student_role?: "TAKER" | "GIVER" | "BOTH";
  hostel_tag?: string;
  trust_tier?: string;
  semester_valid_until?: string;
  email_otp_verified?: number;
  dl_verified?: number;
  vehicle_reg?: string | null;
  spare_helmet?: number;
  is_online?: number;
  active_vehicle_class?: string;
  preferred_corridor_id?: string;
  safety_rating?: number;
  completed_trips?: number;
  face_enrolled?: number;
  face_status?: FaceStatus;
}

export interface GiverActor {
  user_id: string;
  display_name: string;
  handle: string;
  reg_no?: string;
  hostel_tag?: string;
  trust_tier?: string;
  vehicle_reg?: string | null;
  spare_helmet?: number;
  dl_verified?: number;
  safety_rating?: number;
  completed_trips?: number;
}

export interface InstantRide {
  ride_id: string;
  rider_id: string;
  rider_name?: string;
  captain_id: string;
  state_code: string;
  vehicle_class: string;
  pickup_hub: string;
  drop_hub: string;
  distance_km: number;
  base_fare_inr: number;
  gst_inr: number;
  total_fare_inr: number;
  tip_inr?: number;
  start_pin?: string;
  masked_call_pair?: string;
  insurance_policy?: string;
  status: "REQUESTED" | "ACCEPTED" | "ON_THE_WAY" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  helmet_checked?: number;
  grace_until?: number;
  requested_luggage?: string;
  sos_flagged?: number;
  rider_rating?: number;
  accepted_giver?: GiverActor | null;
  captain?: { name: string; vehicle_no: string; rating?: number } | null;
}

export interface DriverDashboard {
  is_online: boolean;
  pending_rides: InstantRide[];
  active_rides: InstantRide[];
  completed_count: number;
  earnings_inr: number;
  platform_commission_inr: number;
  my_pool_trips: PoolTrip[];
}

export interface PoolTrip {
  trip_id: string;
  corridor_id: string;
  corridor_name: string;
  corridor_code: string;
  vehicle_class: string;
  departure_label: string;
  est_cost_cap_inr: number;
  total_seats: number;
  women_only: number;
  luggage_tier?: string;
  transport_ref?: string;
  host: {
    display_name: string;
    trust_tier?: string;
    spare_helmet?: number;
    hostel_tag?: string;
  };
  stops: { seq_idx: number; code: string; name: string; hub_id: string }[];
  stats: {
    filled_slots: number;
    total_slots: number;
    rebate_total_inr: number;
  };
}

export interface TravelGroup {
  group_id: string;
  user_name: string;
  hostel_tag?: string;
  ref_type: "TRAIN" | "FLIGHT";
  ref_code: string;
  travel_date: string;
  direction: string;
  luggage_tier: string;
  note?: string;
}

export interface FareMode {
  mode: string;
  label: string;
  note?: string;
  fare_inr: number;
  savings_vs_solo_inr?: number;
  is_peer_pool?: boolean;
}

export interface FareEstimate {
  corridor_id?: string | null;
  distance_km: number;
  est_duration_min: number;
  applied_multiplier?: number;
  cap_applied?: boolean;
  weather_live?: { label?: string; condition?: string; temp_c?: number; mult?: number };
  factors?: {
    traffic?: { label?: string; mult?: number };
    weather?: { label?: string; mult?: number };
    time?: { label?: string; mult?: number };
  };
  modes: FareMode[];
}

export interface SupportMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  lang: "en" | "te" | "hi";
  priority?: string;
  ticketId?: string | null;
  queued?: boolean;
  ts: string;
}

export interface WelfareImpact {
  total_students_verified: number;
  active_pool_trips: number;
  shared_seat_bookings: number;
  estimated_student_savings_inr: number;
  estimated_co2_saved_kg: number;
  platform_commission_inr: number;
  max_cost_recovery_cap_pct: number;
}

export interface OfflinePack {
  version: string;
  downloaded_at: string;
  corridor_count: number;
  hub_count: number;
  size_bytes: number;
  corridors: Corridor[];
  routes: Record<string, RouteGeo>;
  hubs: Hub[];
}
