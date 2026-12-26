/**
 * AP & Telangana State Rule Profiles (grounded in Dec 2026 Indian regulatory framework).
 * Extensible: future states (MH, KA, TN, CH, AS) can be added as config/DB rows with zero code deploys.
 */

const DEFAULT_STATE_RULES = {
  TG: {
    state_code: "TG",
    state_name: "Telangana",
    region_label: "Hyderabad · Warangal · Nizamabad · Karimnagar",
    licence_regime: "MVAG 2025 Baseline + TG Act 21 of 2026 (Gig Workers Rules, G.O.Ms.No.18, 14 Nov 2026)",
    aggregator_licence_no: "TG-AGG-PILOT-2026-001",
    bike_taxi_mode: "PERMIT_PSV_ONLY", // Private white-plate bikes barred from paid taxiing; requires commercial RC + PSV badge in TG
    white_plate_carpool: true,          // Cost-sharing only (zero profit ceiling); supports "Cyberabad Moves 2026"
    max_pool_trips_day: 2,              // Hard ceiling to stay clearly non-commercial
    max_surge_multiplier: 1.50,         // Conservative cap vs MVAG 2.0x ceiling
    min_fare_multiplier: 0.75,
    post_trip_tip_only: true,           // MoRTH Aug 2026 directive / CCPA dark-pattern compliance
    welfare_fee_pct: 1.0,               // TG Act 21: 1%-2% levy borne by platform (NEVER deducted from worker payout!)
    welfare_deductible_from_driver: false,
    require_quarterly_worker_export: true,
    cancel_fee_cap_inr: 100,
    airport_cancel_multiplier: 1.0,
    require_women_only_option: true,
    fuel_cap_per_km: { hatchback: 6.5, sedan: 8.0, suv: 10.0, bike: 2.2 },
    daily_pass_inr: { bike: 25, auto: 35, cab_mini: 65, cab_sedan: 85 },
    instant_fares: {
      bike:      { label: "Bike Taxi", base: 20, base_km: 2, per_km: 6.5, per_min: 0.8, capacity: 1, plate_note: "Commercial RC + PSV Badge" },
      auto:      { label: "Auto",      base: 30, base_km: 2, per_km: 12.0, per_min: 1.0, capacity: 3, plate_note: "Metered Permit Auto" },
      cab_mini:  { label: "Cab Mini",  base: 50, base_km: 3, per_km: 14.5, per_min: 1.2, capacity: 4, plate_note: "Yellow-Plate Cab" },
      cab_sedan: { label: "Cab Sedan", base: 65, base_km: 3, per_km: 17.5, per_min: 1.5, capacity: 4, plate_note: "Yellow-Plate Sedan" }
    },
    languages: ["en", "te", "hi"],
    grievance_sla_hours: 24,
    max_auto_hold_hours: 4
  },
  AP: {
    state_code: "AP",
    state_name: "Andhra Pradesh",
    region_label: "Vijayawada · Guntur · Visakhapatnam · Tirupati",
    licence_regime: "MVAG 2025 Central Baseline + AP Transport Dept Auto/Cab Rules",
    aggregator_licence_no: "AP-AGG-PILOT-2026-001",
    bike_taxi_mode: "PERMIT_CHECK_ENABLED", // Verify local RTO permit; private bike paid taxi requires Clause 23 notification
    white_plate_carpool: true,              // Strictly non-commercial cost-sharing only
    max_pool_trips_day: 2,
    max_surge_multiplier: 1.50,
    min_fare_multiplier: 0.70,
    post_trip_tip_only: true,
    welfare_fee_pct: 1.0,                   // Reserve escrow under Code on Social Security (Nov 2025)
    welfare_deductible_from_driver: false,
    require_quarterly_worker_export: false,
    cancel_fee_cap_inr: 100,
    airport_cancel_multiplier: 1.0,
    require_women_only_option: true,
    fuel_cap_per_km: { hatchback: 6.5, sedan: 8.0, suv: 10.0, bike: 2.2 },
    daily_pass_inr: { bike: 22, auto: 30, cab_mini: 60, cab_sedan: 80 },
    instant_fares: {
      bike:      { label: "Bike Taxi", base: 18, base_km: 2, per_km: 6.0, per_min: 0.7, capacity: 1, plate_note: "Permit Verified" },
      auto:      { label: "Auto",      base: 28, base_km: 2, per_km: 11.5, per_min: 0.9, capacity: 3, plate_note: "AP Auto Permit" },
      cab_mini:  { label: "Cab Mini",  base: 48, base_km: 3, per_km: 14.0, per_min: 1.1, capacity: 4, plate_note: "Yellow-Plate Cab" },
      cab_sedan: { label: "Cab Sedan", base: 60, base_km: 3, per_km: 16.5, per_min: 1.4, capacity: 4, plate_note: "Yellow-Plate Sedan" }
    },
    languages: ["en", "te"],
    grievance_sla_hours: 24,
    max_auto_hold_hours: 4
  }
};

module.exports = { DEFAULT_STATE_RULES };
