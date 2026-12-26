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

-- =========================================================================
-- v5/v6 Zero-IT Community Mode, Travel Groups, AI Support & Idempotency
-- =========================================================================
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS reg_no               TEXT UNIQUE,
    ADD COLUMN IF NOT EXISTS hostel_tag           TEXT,
    ADD COLUMN IF NOT EXISTS email_otp_verified   BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_minor             BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS parental_consent     BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS guardian_contact     TEXT,
    ADD COLUMN IF NOT EXISTS trust_tier           TEXT NOT NULL DEFAULT 'UNVERIFIED',
    ADD COLUMN IF NOT EXISTS vouched_by_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS semester_valid_until DATE,
    ADD COLUMN IF NOT EXISTS face_hash            TEXT,
    ADD COLUMN IF NOT EXISTS face_expires_at      TIMESTAMPTZ;

ALTER TABLE corridor_trips
    ADD COLUMN IF NOT EXISTS luggage_tier         TEXT NOT NULL DEFAULT 'CABIN_BAG',
    ADD COLUMN IF NOT EXISTS transport_ref        TEXT,
    ADD COLUMN IF NOT EXISTS transport_date       DATE;

CREATE TABLE face_check_logs (
    check_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID REFERENCES users(user_id) ON DELETE CASCADE,
    check_type         TEXT NOT NULL,
    liveness_prompt    TEXT,
    match_score        NUMERIC(4,3),
    result             TEXT NOT NULL,
    mode               TEXT NOT NULL DEFAULT 'liveness_sdk_production',
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE travel_groups (
    group_id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID REFERENCES users(user_id) ON DELETE CASCADE,
    user_name          TEXT NOT NULL,
    hostel_tag         TEXT,
    ref_type           TEXT NOT NULL CHECK (ref_type IN ('TRAIN','FLIGHT')),
    ref_code           TEXT NOT NULL,
    travel_date        DATE NOT NULL,
    hub_id             TEXT NOT NULL,
    direction          TEXT NOT NULL,
    luggage_tier       TEXT NOT NULL DEFAULT 'CABIN_BAG',
    note               TEXT,
    created_at         TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_travel_groups_ref ON travel_groups(ref_code, travel_date);

CREATE TABLE idempotency_keys (
    idem_key           TEXT PRIMARY KEY,
    route              TEXT NOT NULL,
    status_code        INT NOT NULL,
    response_json      JSONB NOT NULL,
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE support_tickets (
    ticket_id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            TEXT NOT NULL,
    priority           TEXT NOT NULL CHECK (priority IN ('LOW','NORMAL','HIGH','CRITICAL')),
    lang               TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en','te','hi')),
    summary            TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'OPEN_HUMAN_REVIEW',
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE support_messages (
    msg_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            TEXT NOT NULL,
    role               TEXT NOT NULL CHECK (role IN ('user','assistant')),
    lang               TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en','te','hi')),
    intent             TEXT,
    engine             TEXT,
    content            TEXT NOT NULL,
    ticket_id          UUID REFERENCES support_tickets(ticket_id) ON DELETE SET NULL,
    created_at         TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_support_msgs_user ON support_messages(user_id, created_at);

CREATE TABLE audit_logs (
    log_id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor              TEXT NOT NULL,
    action             TEXT NOT NULL,
    target             TEXT,
    detail_json        JSONB DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ DEFAULT NOW()
);

