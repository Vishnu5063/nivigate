-- Production Migration: PostgreSQL 16 + PostGIS (AWS Mumbai ap-south-1 / GCP asia-south1)
-- Deploy this schema when graduating from the local Node 22 SQLite MVP to multi-city scale.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE state_rule_profiles (
    state_code                    TEXT PRIMARY KEY,          -- 'TG', 'AP', 'MH', 'KA', ...
    state_name                    TEXT NOT NULL,
    aggregator_licence_no         TEXT,
    bike_taxi_mode                TEXT NOT NULL,             -- 'PERMIT_PSV_ONLY' | 'EV_ONLY' | 'OFF'
    white_plate_carpool           BOOLEAN NOT NULL DEFAULT TRUE,
    max_pool_trips_day            INT NOT NULL DEFAULT 2,
    max_surge_multiplier          NUMERIC(3,2) NOT NULL DEFAULT 1.50,
    min_fare_multiplier           NUMERIC(3,2) NOT NULL DEFAULT 0.75,
    post_trip_tip_only            BOOLEAN NOT NULL DEFAULT TRUE,
    welfare_fee_pct               NUMERIC(4,2) NOT NULL DEFAULT 1.00, -- TG Act 21: 1-2% non-deductible
    welfare_deductible_from_driver BOOLEAN NOT NULL DEFAULT FALSE,
    fuel_cap_per_km               JSONB NOT NULL,
    daily_pass_inr                JSONB NOT NULL,
    languages                     TEXT[] NOT NULL DEFAULT '{"en","te"}'
);

CREATE TABLE users (
    user_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name       TEXT NOT NULL,
    handle             TEXT UNIQUE NOT NULL,
    phone_hash         TEXT NOT NULL,                        -- Salted SHA-256; encrypted raw stored in vault
    gender             TEXT CHECK (gender IN ('F','M','NB','U')),
    kyc_status         TEXT NOT NULL DEFAULT 'PENDING',      -- 'VERIFIED' | 'PENDING'
    org_domain         TEXT,                                 -- e.g., 'tcs.com', 'iiit.ac.in'
    safety_rating      NUMERIC(3,2) DEFAULT 5.00,
    completed_trips    INT DEFAULT 0,
    trip_circle_json   JSONB DEFAULT '[]'::jsonb,
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE corridor_trips (
    trip_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    host_user_id       UUID REFERENCES users(user_id),
    corridor_id        TEXT NOT NULL,
    state_code         TEXT REFERENCES state_rule_profiles(state_code),
    vehicle_class      TEXT NOT NULL,                        -- 'hatchback' | 'sedan' | 'suv' | 'bike'
    plate_type         TEXT NOT NULL CHECK (plate_type IN ('WHITE','YELLOW','GREEN_EV')),
    route_geom         GEOGRAPHY(LINESTRING, 4326) NOT NULL,
    total_seats        INT NOT NULL,
    departure_label    TEXT NOT NULL,
    est_cost_cap_inr   NUMERIC(10,2) NOT NULL,
    women_only         BOOLEAN NOT NULL DEFAULT FALSE,
    status             TEXT NOT NULL DEFAULT 'OPEN',
    created_at         TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_corridor_trips_geom ON corridor_trips USING GIST (route_geom);

CREATE TABLE trip_stops (
    stop_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id            UUID REFERENCES corridor_trips(trip_id) ON DELETE CASCADE,
    seq_idx            INT NOT NULL,
    hub_id             TEXT NOT NULL,
    name               TEXT NOT NULL,
    loc                GEOGRAPHY(POINT, 4326) NOT NULL,
    cum_km             NUMERIC(7,2) NOT NULL,
    cum_toll_inr       NUMERIC(7,2) NOT NULL DEFAULT 0,
    UNIQUE (trip_id, seq_idx)
);

CREATE TABLE seat_inventory (
    trip_id            UUID REFERENCES corridor_trips(trip_id) ON DELETE CASCADE,
    seat_no            INT NOT NULL,
    leg_idx            INT NOT NULL,                         -- 0 = A->B, 1 = B->C, ...
    booking_id         UUID,
    PRIMARY KEY (trip_id, seat_no, leg_idx)
);

CREATE TABLE ride_pulses (
    pulse_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_user_id     UUID REFERENCES users(user_id),
    intent_type        TEXT NOT NULL CHECK (intent_type IN ('SEEKING','OFFERING')),
    raw_text           TEXT NOT NULL,
    origin_label       TEXT NOT NULL,
    dest_label         TEXT NOT NULL,
    origin_pt          GEOGRAPHY(POINT, 4326),
    dest_pt            GEOGRAPHY(POINT, 4326),
    depart_window      TEXT NOT NULL,
    visibility_gate    TEXT NOT NULL CHECK (visibility_gate IN ('ALL_KYC','WOMEN_ONLY','CORP_EDU')),
    expires_at         TIMESTAMPTZ NOT NULL,
    status             TEXT NOT NULL DEFAULT 'ACTIVE'
);

CREATE TABLE chat_threads (
    thread_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pulse_id           UUID REFERENCES ride_pulses(pulse_id),
    user_a_id          UUID REFERENCES users(user_id),
    user_b_id          UUID REFERENCES users(user_id),
    proxy_number_pair  TEXT,                                 -- TRAI 1601 series, T-30m..T+15m only
    escrow_locked      BOOLEAN DEFAULT FALSE,
    start_pin          TEXT,
    insurance_policy   TEXT,
    purge_after        TIMESTAMPTZ NOT NULL                  -- DPDP Act purpose-bound erasure
);

CREATE TABLE welfare_ledger (
    entry_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    state_code         TEXT REFERENCES state_rule_profiles(state_code),
    ride_ref           TEXT NOT NULL,
    captain_id         TEXT NOT NULL,
    gross_fare_inr     NUMERIC(10,2) NOT NULL,
    welfare_levy_inr   NUMERIC(10,2) NOT NULL,               -- Platform-paid; NEVER deducted from captain!
    quarter            TEXT NOT NULL,                        -- e.g., '2026-Q4'
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE grievance_cases (
    case_id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    captain_id         TEXT NOT NULL,
    reason             TEXT NOT NULL,
    auto_hold_hours    INT NOT NULL CHECK (auto_hold_hours <= 4),
    evidence_json      JSONB DEFAULT '{}'::jsonb,
    reviewer_id        TEXT,
    status             TEXT NOT NULL DEFAULT 'OPEN_HUMAN_REVIEW',
    resolution_note    TEXT,
    created_at         TIMESTAMPTZ DEFAULT NOW(),
    resolved_at        TIMESTAMPTZ
);
