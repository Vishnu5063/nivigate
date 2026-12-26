const path = require("node:path");
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { DEFAULT_STATE_RULES } = require("../config/states");
const { CORRIDORS } = require("../config/corridors");

const DATA_DIR = path.join(__dirname, "..", "..", "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "mobility_ap_ts.sqlite");
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA busy_timeout = 8000;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA temp_store = MEMORY;");
db.exec("PRAGMA cache_size = -16000;");

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS state_rules (
      state_code TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      user_id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      handle TEXT UNIQUE NOT NULL,
      gender TEXT NOT NULL,
      kyc_status TEXT NOT NULL,
      org_domain TEXT,
      safety_rating REAL DEFAULT 4.9,
      completed_trips INTEGER DEFAULT 0,
      city TEXT NOT NULL,
      trip_circle_json TEXT DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS captains (
      captain_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      vehicle_class TEXT NOT NULL,
      vehicle_no TEXT NOT NULL,
      plate_type TEXT NOT NULL,
      state_code TEXT NOT NULL,
      psv_badge_verified INTEGER DEFAULT 1,
      eshram_registered INTEGER DEFAULT 1,
      active_pass_type TEXT,
      pass_active INTEGER DEFAULT 1,
      rating REAL DEFAULT 4.85,
      safety_rating REAL DEFAULT 4.95,
      completed_rides INTEGER DEFAULT 0,
      total_earnings_inr REAL DEFAULT 0,
      parcel_opt_in INTEGER DEFAULT 1,
      status TEXT DEFAULT 'ACTIVE'
    );

    CREATE TABLE IF NOT EXISTS instant_rides (
      ride_id TEXT PRIMARY KEY,
      rider_id TEXT NOT NULL,
      captain_id TEXT NOT NULL,
      state_code TEXT NOT NULL,
      vehicle_class TEXT NOT NULL,
      pickup_hub TEXT NOT NULL,
      drop_hub TEXT NOT NULL,
      distance_km REAL NOT NULL,
      base_fare_inr REAL NOT NULL,
      gst_inr REAL NOT NULL,
      total_fare_inr REAL NOT NULL,
      tip_inr REAL DEFAULT 0,
      start_pin TEXT NOT NULL,
      insurance_policy TEXT NOT NULL,
      trip_circle_url TEXT NOT NULL,
      masked_call_pair TEXT NOT NULL,
      status TEXT NOT NULL,
      rider_rating INTEGER,
      rider_safety_rating INTEGER,
      captain_rated_back INTEGER DEFAULT 0,
      ratings_revealed INTEGER DEFAULT 0,
      sos_flagged INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS corridor_trips (
      trip_id TEXT PRIMARY KEY,
      host_user_id TEXT NOT NULL,
      corridor_id TEXT NOT NULL,
      state_code TEXT NOT NULL,
      vehicle_class TEXT NOT NULL,
      plate_type TEXT NOT NULL,
      total_seats INTEGER NOT NULL,
      departure_label TEXT NOT NULL,
      est_cost_cap_inr REAL NOT NULL,
      women_only INTEGER DEFAULT 0,
      status TEXT DEFAULT 'OPEN',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS trip_stops (
      stop_id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES corridor_trips(trip_id) ON DELETE CASCADE,
      seq_idx INTEGER NOT NULL,
      code TEXT NOT NULL,
      hub_id TEXT NOT NULL,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      cum_km REAL NOT NULL,
      cum_toll_inr REAL NOT NULL,
      UNIQUE (trip_id, seq_idx)
    );

    CREATE TABLE IF NOT EXISTS pool_bookings (
      booking_id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES corridor_trips(trip_id) ON DELETE CASCADE,
      rider_user_id TEXT NOT NULL,
      rider_name TEXT NOT NULL,
      from_seq INTEGER NOT NULL,
      to_seq INTEGER NOT NULL,
      seat_no INTEGER NOT NULL,
      raw_fare_inr REAL NOT NULL,
      final_fare_inr REAL NOT NULL,
      rebate_inr REAL DEFAULT 0,
      solo_cab_ref_inr REAL NOT NULL,
      start_pin TEXT NOT NULL,
      insurance_policy TEXT NOT NULL,
      status TEXT DEFAULT 'CONFIRMED',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS seat_inventory (
      trip_id TEXT NOT NULL REFERENCES corridor_trips(trip_id) ON DELETE CASCADE,
      seat_no INTEGER NOT NULL,
      leg_idx INTEGER NOT NULL,
      booking_id TEXT,
      PRIMARY KEY (trip_id, seat_no, leg_idx)
    );

    CREATE TABLE IF NOT EXISTS ride_pulses (
      pulse_id TEXT PRIMARY KEY,
      author_user_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      author_badge TEXT NOT NULL,
      intent_type TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      origin_label TEXT NOT NULL,
      dest_label TEXT NOT NULL,
      corridor_id TEXT,
      depart_window TEXT NOT NULL,
      day_hint TEXT NOT NULL,
      seats INTEGER DEFAULT 1,
      visibility_gate TEXT NOT NULL,
      expires_label TEXT NOT NULL,
      suggested_fare_inr REAL DEFAULT 140,
      status TEXT DEFAULT 'ACTIVE',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_threads (
      thread_id TEXT PRIMARY KEY,
      pulse_id TEXT NOT NULL REFERENCES ride_pulses(pulse_id) ON DELETE CASCADE,
      peer_name TEXT NOT NULL,
      peer_badge TEXT NOT NULL,
      escrow_locked INTEGER DEFAULT 0,
      offer_fare_inr REAL,
      start_pin TEXT,
      insurance_policy TEXT,
      masked_call_pair TEXT,
      trip_circle_url TEXT,
      purge_after TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      msg_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES chat_threads(thread_id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      msg_type TEXT DEFAULT 'TEXT',
      body TEXT NOT NULL,
      meta_json TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS parcel_orders (
      parcel_id TEXT PRIMARY KEY,
      sender_name TEXT NOT NULL,
      state_code TEXT NOT NULL,
      pickup_hub TEXT NOT NULL,
      drop_hub TEXT NOT NULL,
      item_category TEXT NOT NULL,
      weight_kg REAL NOT NULL,
      open_box_declared INTEGER NOT NULL,
      fee_inr REAL NOT NULL,
      platform_fee_inr REAL NOT NULL,
      carrier_id TEXT,
      status TEXT DEFAULT 'PENDING_PICKUP',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS grievance_cases (
      case_id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL,
      captain_name TEXT NOT NULL,
      state_code TEXT NOT NULL,
      reason TEXT NOT NULL,
      auto_hold_hours INTEGER NOT NULL,
      evidence_summary TEXT NOT NULL,
      captain_appeal_note TEXT,
      status TEXT DEFAULT 'OPEN_HUMAN_REVIEW',
      resolution_note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS welfare_ledger (
      entry_id TEXT PRIMARY KEY,
      state_code TEXT NOT NULL,
      ride_ref TEXT NOT NULL,
      captain_id TEXT NOT NULL,
      gross_fare_inr REAL NOT NULL,
      welfare_levy_inr REAL NOT NULL,
      deducted_from_worker INTEGER DEFAULT 0,
      quarter TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      log_id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT,
      detail_json TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS university_registry (
      reg_no TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      uni_email TEXT UNIQUE NOT NULL,
      gender TEXT NOT NULL,
      school TEXT NOT NULL,
      program TEXT NOT NULL,
      batch_year INTEGER NOT NULL,
      hostel_tag TEXT NOT NULL,
      registry_status TEXT NOT NULL,
      vehicle_reg TEXT,
      vehicle_type TEXT,
      dl_valid INTEGER DEFAULT 0,
      valid_until TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS face_check_logs (
      check_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      check_type TEXT NOT NULL,
      liveness_prompt TEXT,
      match_score REAL,
      result TEXT NOT NULL,
      mode TEXT DEFAULT 'mvp_descriptor_tally',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS travel_groups (
      group_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      hostel_tag TEXT,
      ref_type TEXT NOT NULL,
      ref_code TEXT NOT NULL,
      travel_date TEXT NOT NULL,
      hub_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      luggage_tier TEXT DEFAULT 'CABIN_BAG',
      note TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      idem_key TEXT PRIMARY KEY,
      route TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      msg_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      lang TEXT NOT NULL DEFAULT 'en',
      intent TEXT,
      engine TEXT,
      content TEXT NOT NULL,
      ticket_id TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      ticket_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'NORMAL',
      lang TEXT NOT NULL DEFAULT 'en',
      summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN_HUMAN_REVIEW',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_pool_bookings_trip ON pool_bookings(trip_id, status);
    CREATE INDEX IF NOT EXISTS idx_seat_inv_trip_seat ON seat_inventory(trip_id, seat_no, leg_idx);
    CREATE INDEX IF NOT EXISTS idx_corridor_trips_cor ON corridor_trips(corridor_id, status);
    CREATE INDEX IF NOT EXISTS idx_instant_rides_rider ON instant_rides(rider_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_support_msgs_user ON support_messages(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_travel_groups_ref ON travel_groups(ref_code, travel_date);
  `);

  // Safe additive migrations for pre-existing local SQLite files
  const cols = new Set(db.prepare("PRAGMA table_info(instant_rides)").all().map(c => c.name));
  if (!cols.has("rider_safety_rating")) db.exec("ALTER TABLE instant_rides ADD COLUMN rider_safety_rating INTEGER;");
  if (!cols.has("captain_rated_back")) db.exec("ALTER TABLE instant_rides ADD COLUMN captain_rated_back INTEGER DEFAULT 0;");
  if (!cols.has("ratings_revealed")) db.exec("ALTER TABLE instant_rides ADD COLUMN ratings_revealed INTEGER DEFAULT 0;");
  if (!cols.has("helmet_checked")) db.exec("ALTER TABLE instant_rides ADD COLUMN helmet_checked INTEGER DEFAULT 0;");
  if (!cols.has("grace_until")) db.exec("ALTER TABLE instant_rides ADD COLUMN grace_until INTEGER;");
  if (!cols.has("rider_name")) db.exec("ALTER TABLE instant_rides ADD COLUMN rider_name TEXT;");
  if (!cols.has("accepted_by_user_id")) db.exec("ALTER TABLE instant_rides ADD COLUMN accepted_by_user_id TEXT;");
  if (!cols.has("accepted_at")) db.exec("ALTER TABLE instant_rides ADD COLUMN accepted_at TEXT;");
  if (!cols.has("started_at")) db.exec("ALTER TABLE instant_rides ADD COLUMN started_at TEXT;");
  if (!cols.has("completed_at")) db.exec("ALTER TABLE instant_rides ADD COLUMN completed_at TEXT;");
  if (!cols.has("declined_by_json")) db.exec("ALTER TABLE instant_rides ADD COLUMN declined_by_json TEXT DEFAULT '[]';");
  if (!cols.has("requested_luggage")) db.exec("ALTER TABLE instant_rides ADD COLUMN requested_luggage TEXT DEFAULT 'BACKPACK_ONLY';");
  if (!cols.has("dispatch_mode")) db.exec("ALTER TABLE instant_rides ADD COLUMN dispatch_mode TEXT DEFAULT 'AUTO';");

  const tripCols = new Set(db.prepare("PRAGMA table_info(corridor_trips)").all().map(c => c.name));
  if (!tripCols.has("wave_tag")) db.exec("ALTER TABLE corridor_trips ADD COLUMN wave_tag TEXT;");
  if (!tripCols.has("spare_helmet")) db.exec("ALTER TABLE corridor_trips ADD COLUMN spare_helmet INTEGER DEFAULT 0;");
  if (!tripCols.has("luggage_ok")) db.exec("ALTER TABLE corridor_trips ADD COLUMN luggage_ok INTEGER DEFAULT 1;");
  if (!tripCols.has("luggage_tier")) db.exec("ALTER TABLE corridor_trips ADD COLUMN luggage_tier TEXT DEFAULT 'CABIN_BAG';");
  if (!tripCols.has("transport_ref")) db.exec("ALTER TABLE corridor_trips ADD COLUMN transport_ref TEXT;");
  if (!tripCols.has("transport_date")) db.exec("ALTER TABLE corridor_trips ADD COLUMN transport_date TEXT;");

  const bkCols = new Set(db.prepare("PRAGMA table_info(pool_bookings)").all().map(c => c.name));
  if (!bkCols.has("approval_status")) db.exec("ALTER TABLE pool_bookings ADD COLUMN approval_status TEXT DEFAULT 'CONFIRMED';");

  const userCols = new Set(db.prepare("PRAGMA table_info(users)").all().map(c => c.name));
  const addUserCol = (name, def) => { if (!userCols.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def};`); };
  addUserCol("reg_no", "TEXT");
  addUserCol("uni_email", "TEXT");
  addUserCol("student_role", "TEXT DEFAULT 'TAKER'");
  addUserCol("hostel_tag", "TEXT");
  addUserCol("school_batch", "TEXT");
  addUserCol("id_verified", "INTEGER DEFAULT 0");
  addUserCol("id_verified_at", "TEXT");
  addUserCol("face_enrolled", "INTEGER DEFAULT 0");
  addUserCol("face_descriptor_hash", "TEXT");
  addUserCol("face_verified_at", "INTEGER");
  addUserCol("face_expires_at", "INTEGER");
  addUserCol("vehicle_reg", "TEXT");
  addUserCol("dl_verified", "INTEGER DEFAULT 0");
  addUserCol("spare_helmet", "INTEGER DEFAULT 0");
  addUserCol("dpdp_consent_at", "TEXT");
  addUserCol("email_otp_verified", "INTEGER DEFAULT 0");
  addUserCol("is_minor", "INTEGER DEFAULT 0");
  addUserCol("parental_consent", "INTEGER DEFAULT 0");
  addUserCol("guardian_contact", "TEXT");
  addUserCol("trust_tier", "TEXT DEFAULT 'UNVERIFIED'");
  addUserCol("vouched_by_json", "TEXT DEFAULT '[]'");
  addUserCol("semester_valid_until", "TEXT");
  addUserCol("is_online", "INTEGER DEFAULT 0");
  addUserCol("active_vehicle_class", "TEXT DEFAULT 'bike'");
  addUserCol("preferred_corridor_id", "TEXT DEFAULT 'vitap-vja-stn'");
  addUserCol("last_seen_at", "TEXT");
}

function seedIfEmpty() {
  const stateCount = db.prepare("SELECT COUNT(*) AS cnt FROM state_rules").get().cnt;
  if (stateCount === 0) {
    const ins = db.prepare("INSERT INTO state_rules (state_code, config_json) VALUES (?, ?)");
    for (const [code, cfg] of Object.entries(DEFAULT_STATE_RULES)) {
      ins.run(code, JSON.stringify(cfg));
    }
  }

  const userCount = db.prepare("SELECT COUNT(*) AS cnt FROM users").get().cnt;
  if (userCount === 0) {
    const insU = db.prepare(`INSERT INTO users (user_id, display_name, handle, gender, kyc_status, org_domain, safety_rating, completed_trips, city, trip_circle_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insU.run("u-priya", "Priya Reddy", "@priya_hyd", "F", "VERIFIED", "infosys.com", 4.96, 42, "Hyderabad", JSON.stringify(["Mom (+91-****-2210)", "Sister (+91-****-8831)"]));
    insU.run("u-arjun", "Arjun Nair", "@arjun_vja", "M", "VERIFIED", "klu.edu.in", 4.88, 19, "Vijayawada", JSON.stringify(["Dad (+91-****-4102)"]));
    insU.run("u-sravani", "Sravani K.", "@sravani_viz", "F", "VERIFIED", "tcs.com", 4.94, 31, "Visakhapatnam", JSON.stringify(["Brother (+91-****-7745)"]));
    insU.run("u-karthik", "Karthik Rao", "@karthik_tg", "M", "VERIFIED", "microsoft.com", 4.92, 67, "Hyderabad", JSON.stringify(["Spouse (+91-****-9021)"]));
    insU.run("u-ramesh", "Ramesh Babu", "@ramesh_gnt", "M", "VERIFIED", null, 4.82, 24, "Guntur", JSON.stringify(["Friend (+91-****-5530)"]));
    insU.run("u-guest", "Guest User", "@guest_new", "U", "PENDING", null, 5.0, 0, "Hyderabad", JSON.stringify([]));
  }

  const capCount = db.prepare("SELECT COUNT(*) AS cnt FROM captains").get().cnt;
  if (capCount === 0) {
    const insC = db.prepare(`INSERT INTO captains (captain_id, name, vehicle_class, vehicle_no, plate_type, state_code, psv_badge_verified, eshram_registered, active_pass_type, pass_active, rating, safety_rating, completed_rides, total_earnings_inr, parcel_opt_in, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insC.run("cap-1", "Ravi Teja G.", "bike", "TG 09 FC 4421", "YELLOW", "TG", 1, 1, "₹25/day Bike Pass", 1, 4.88, 4.95, 412, 18420, 1, "ACTIVE");
    insC.run("cap-2", "Venkatesh M.", "auto", "TG 07 UA 9812", "YELLOW", "TG", 1, 1, "₹35/day Auto Pass", 1, 4.91, 4.97, 890, 42150, 1, "ACTIVE");
    insC.run("cap-3", "Suresh Kumar P.", "cab_mini", "TG 08 TA 5510", "YELLOW", "TG", 1, 1, "₹65/day Cab Pass", 1, 4.84, 4.92, 623, 58300, 1, "ACTIVE");
    insC.run("cap-4", "Mahesh Babu D.", "cab_sedan", "AP 16 TV 3098", "YELLOW", "AP", 1, 1, "₹80/day Sedan Pass", 1, 4.93, 4.98, 540, 61200, 1, "ACTIVE");
    insC.run("cap-5", "Padma L.", "bike", "AP 39 BR 7712", "YELLOW", "AP", 1, 1, "₹22/day Bike Pass", 1, 4.96, 4.99, 215, 11900, 1, "ACTIVE");
    insC.run("cap-6", "Nagesh Rao K.", "auto", "AP 31 TH 6640", "YELLOW", "AP", 1, 1, "₹30/day Auto Pass", 1, 4.81, 4.90, 318, 22480, 1, "ACTIVE");
  }

  const tripCount = db.prepare("SELECT COUNT(*) AS cnt FROM corridor_trips").get().cnt;
  if (tripCount === 0) {
    const { createCorridorTripInternal, createPoolBookingInternal } = require("../services/poolSeedHelper");
    // 1. NH-65 HYD -> Suryapet -> Vijayawada (A->B and B->C reusing Seat 1!)
    const t1 = createCorridorTripInternal(db, {
      trip_id: "trip-nh65-1",
      host_user_id: "u-karthik",
      corridor_id: "nh65-hyd-vja",
      state_code: "TG",
      vehicle_class: "sedan",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Tomorrow · 06:00 AM",
      women_only: 0
    });
    createPoolBookingInternal(db, t1, "u-ramesh", "Ramesh B.", 0, 1); // A -> B
    createPoolBookingInternal(db, t1, "u-arjun", "Arjun N.", 1, 2);   // B -> C (REUSES SEAT 1!)
    createPoolBookingInternal(db, t1, "u-priya", "Priya R.", 0, 2);   // A -> C (Seat 2)

    // 2. TG-ORR Miyapur -> Gachibowli -> RGIA Airport
    const t2 = createCorridorTripInternal(db, {
      trip_id: "trip-orr-1",
      host_user_id: "u-priya",
      corridor_id: "tg-orr-it-rgia",
      state_code: "TG",
      vehicle_class: "hatchback",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Today · 05:30 PM",
      women_only: 1
    });
    createPoolBookingInternal(db, t2, "u-sravani", "Sravani K.", 0, 2);

    // 3. VIT-AP -> Mangalagiri -> Guntur
    const t3 = createCorridorTripInternal(db, {
      trip_id: "trip-apcap-1",
      host_user_id: "u-arjun",
      corridor_id: "vitap-gnt-cap",
      state_code: "AP",
      vehicle_class: "sedan",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Tomorrow · 08:15 AM",
      women_only: 0
    });
    createPoolBookingInternal(db, t3, "u-ramesh", "Ramesh B.", 0, 1);

    // 4. VIT-AP -> Benz Circle -> Gannavaram Airport
    createCorridorTripInternal(db, {
      trip_id: "trip-viz-1",
      host_user_id: "u-sravani",
      corridor_id: "vitap-vga-air",
      state_code: "AP",
      vehicle_class: "hatchback",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Tomorrow · 06:45 AM",
      women_only: 1
    });

    // 5. NH-163 Uppal -> Bhongir -> Warangal
    createCorridorTripInternal(db, {
      trip_id: "trip-nh163-1",
      host_user_id: "u-karthik",
      corridor_id: "nh163-hyd-wgl",
      state_code: "TG",
      vehicle_class: "suv",
      plate_type: "WHITE",
      total_seats: 4,
      departure_label: "Saturday · 06:30 AM",
      women_only: 0
    });
  }

  const pulseCount = db.prepare("SELECT COUNT(*) AS cnt FROM ride_pulses").get().cnt;
  if (pulseCount === 0) {
    const insP = db.prepare(`INSERT INTO ride_pulses (pulse_id, author_user_id, author_name, author_handle, author_badge, intent_type, raw_text, origin_label, dest_label, corridor_id, depart_window, day_hint, seats, visibility_gate, expires_label, suggested_fare_inr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insP.run("pulse-1", "u-priya", "Priya R.", "@priya_hyd", "Corp Verified · 4.96★", "SEEKING",
      "Anybody going from Gachibowli to Shamshabad Airport at 6am tomorrow? Prefer Women-Only pool.",
      "Gachibowli / Financial Dist.", "RGIA Shamshabad Airport", "tg-orr-it-rgia", "6:00 AM", "Tomorrow", 1, "WOMEN_ONLY", "06:30 AM", 130);
    insP.run("pulse-2", "u-karthik", "Karthik R.", "@karthik_tg", "DigiLocker ✓ · 4.92★", "OFFERING",
      "Leaving LB Nagar Hyderabad to Vijayawada via Suryapet at 6am tomorrow. 2 spare seats, fuel+toll split only.",
      "Hyderabad (LB Nagar)", "Vijayawada (PNBS)", "nh65-hyd-vja", "6:00 AM", "Tomorrow", 2, "ALL_KYC", "06:30 AM", 540);
    insP.run("pulse-3", "u-arjun", "Arjun N.", "@arjun_vja", "Edu Verified · 4.88★", "SEEKING",
      "Evaraina Uppal nunchi Warangal ki 7:00 AM ki velthunnara? 1 seat kavali.",
      "Uppal Metro", "Warangal / Kazipet", "nh163-hyd-wgl", "7:00 AM", "Tomorrow", 1, "ALL_KYC", "07:30 AM", 260);
    insP.run("pulse-4", "u-sravani", "Sravani K.", "@sravani_viz", "Corp Verified · 4.94★", "OFFERING",
      "Driving Rushikonda IT Park to Anakapalli via Dwaraka Nagar 8am — verified corp/edu colleagues welcome!",
      "Rushikonda IT Park", "Gajuwaka / Anakapalli", "ap-vizag-it", "8:00 AM", "Tomorrow", 2, "CORP_EDU", "08:30 AM", 110);

    const insT = db.prepare(`INSERT INTO chat_threads (thread_id, pulse_id, peer_name, peer_badge, purge_after)
      VALUES (?, ?, ?, ?, datetime('now', '+7 days'))`);
    const insM = db.prepare(`INSERT INTO chat_messages (msg_id, thread_id, sender, msg_type, body)
      VALUES (?, ?, ?, ?, ?)`);
    insT.run("thr-pulse-2", "pulse-2", "Karthik R.", "DigiLocker ✓ · 4.92★");
    insM.run("msg-seed-1", "thr-pulse-2", "peer", "TEXT", "Hi! Pickup at LB Nagar Metro gate or Suryapet Bypass. No need to share mobile numbers — let's lock escrow once confirmed.");
    insT.run("thr-pulse-1", "pulse-1", "Priya R.", "Corp Verified · 4.96★");
    insM.run("msg-seed-2", "thr-pulse-1", "peer", "TEXT", "Hi! Leaving Gachibowli Circle at 5:55 AM (Women-Only hatchback). Interested in sharing the ORR toll?");
  }

  const parcelCount = db.prepare("SELECT COUNT(*) AS cnt FROM parcel_orders").get().cnt;
  if (parcelCount === 0) {
    const insPar = db.prepare(`INSERT INTO parcel_orders (parcel_id, sender_name, state_code, pickup_hub, drop_hub, item_category, weight_kg, open_box_declared, fee_inr, platform_fee_inr, carrier_id, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insPar.run("par-101", "Ananya K.", "TG", "Gachibowli / Financial Dist.", "RGIA Shamshabad Airport", "Documents (Sealed)", 0.4, 1, 95, 11.4, null, "PENDING_PICKUP");
    insPar.run("par-102", "Vamsi M.", "AP", "Guntur Hub", "Vijayawada Benz Circle", "Electronics Charger", 0.8, 1, 70, 8.4, null, "PENDING_PICKUP");
  }

  const gCount = db.prepare("SELECT COUNT(*) AS cnt FROM grievance_cases").get().cnt;
  if (gCount === 0) {
    const insG = db.prepare(`INSERT INTO grievance_cases (case_id, captain_id, captain_name, state_code, reason, auto_hold_hours, evidence_summary, captain_appeal_note, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insG.run("grv-2026-01", "cap-3", "Suresh Kumar P.", "TG", "Passenger alleged mid-trip deboarding (disputed)", 4,
      "GPS trace shows vehicle stopped safely in lit public zone near Madhapur metro; chat log clean.",
      "Passengers were verbally abusive; I asked them to exit near metro gate and dialled control room. Requesting human hearing — do not auto-ban!",
      "OPEN_HUMAN_REVIEW");
  }

  const wCount = db.prepare("SELECT COUNT(*) AS cnt FROM welfare_ledger").get().cnt;
  if (wCount === 0) {
    const insW = db.prepare(`INSERT INTO welfare_ledger (entry_id, state_code, ride_ref, captain_id, gross_fare_inr, welfare_levy_inr, deducted_from_worker, quarter)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    insW.run("wl-1", "TG", "IR-SEED-01", "cap-1", 110, 1.10, 0, "2026-Q4");
    insW.run("wl-2", "TG", "IR-SEED-02", "cap-2", 240, 2.40, 0, "2026-Q4");
    insW.run("wl-3", "AP", "IR-SEED-03", "cap-4", 460, 4.60, 0, "2026-Q4");
  }

  // --- VIT-AP University Registry & Student-First Seeding (idempotent!) ---
  const { SEED_UNIVERSITY_STUDENTS, FACE_SESSION_MS } = require("../services/vitapRegistry");
  const insReg = db.prepare(`INSERT OR IGNORE INTO university_registry
    (reg_no, full_name, uni_email, gender, school, program, batch_year, hostel_tag, registry_status, vehicle_reg, vehicle_type, dl_valid, valid_until)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const s of SEED_UNIVERSITY_STUDENTS) {
    insReg.run(s.reg_no, s.full_name, s.uni_email, s.gender, s.school, s.program, s.batch_year, s.hostel_tag, s.registry_status, s.vehicle_reg, s.vehicle_type, s.dl_valid, s.valid_until);
  }

  const nowMs = Date.now();
  const expMs = nowMs + FACE_SESSION_MS;
  const insStu = db.prepare(`INSERT OR IGNORE INTO users
    (user_id, display_name, handle, gender, kyc_status, org_domain, safety_rating, completed_trips, city, trip_circle_json,
     reg_no, uni_email, student_role, hostel_tag, school_batch, id_verified, id_verified_at, face_enrolled, face_descriptor_hash, face_verified_at, face_expires_at, vehicle_reg, dl_verified, spare_helmet, dpdp_consent_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  insStu.run("u-ananya", "Ananya Reddy", "@22bce7123", "F", "VERIFIED", "vitapstudent.ac.in", 4.97, 28, "Amaravati (VIT-AP)",
    JSON.stringify(["Amma (+91-****-2210)", "LH-1 Warden Desk"]),
    "22BCE7123", "ananya.22bce7123@vitapstudent.ac.in", "BOTH", "LH-1", "SCOPE · 2022",
    1, new Date(nowMs).toISOString(), 1, "sha256:demo-ananya-desc", nowMs, expMs, "AP 39 AB 4421", 1, 1, new Date(nowMs).toISOString());
  insStu.run("u-karthikeya", "Karthikeya Varma", "@23bce7045", "M", "VERIFIED", "vitapstudent.ac.in", 4.94, 41, "Amaravati (VIT-AP)",
    JSON.stringify(["Roommate (+91-****-5412)", "VIT-AP Security Gate"]),
    "23BCE7045", "karthikeya.23bce7045@vitapstudent.ac.in", "GIVER", "MH-2", "SCOPE · 2023",
    1, new Date(nowMs).toISOString(), 1, "sha256:demo-karthikeya-desc", nowMs, expMs, "AP 16 CD 9921", 1, 1, new Date(nowMs).toISOString());
  insStu.run("u-meghana", "Meghana Sai", "@23bec7102", "F", "VERIFIED", "vitapstudent.ac.in", 4.95, 16, "Amaravati (VIT-AP)",
    JSON.stringify(["Dad (+91-****-7809)"]),
    "23BEC7102", "meghana.23bec7102@vitapstudent.ac.in", "TAKER", "LH-2", "SENSE · 2023",
    1, new Date(nowMs).toISOString(), 1, "sha256:demo-meghana-desc", nowMs, expMs, null, 0, 0, new Date(nowMs).toISOString());
  insStu.run("u-fresh-vitap", "New Student (Unverified)", "@new_vitap", "U", "PENDING", null, 5.0, 0, "Amaravati (VIT-AP)",
    JSON.stringify([]),
    null, null, "TAKER", "Register ID", "VIT-AP", 0, null, 0, null, null, null, null, 0, 0, null);

  // Ensure legacy seeded verified accounts also have an active 3h demo face session on upgrades
  db.prepare(`UPDATE users SET face_enrolled = 1, id_verified = 1, face_verified_at = COALESCE(face_verified_at, ?), face_expires_at = COALESCE(face_expires_at, ?)
    WHERE user_id IN ('u-priya', 'u-karthik', 'u-arjun', 'u-sravani', 'u-ramesh') AND face_enrolled = 0`).run(nowMs, expMs);

  // Seed VIT-AP campus trips once
  const hasVitapTrip = db.prepare("SELECT COUNT(*) AS cnt FROM corridor_trips WHERE corridor_id = 'vitap-vja-stn'").get().cnt;
  if (hasVitapTrip === 0) {
    const { createCorridorTripInternal, createPoolBookingInternal } = require("../services/poolSeedHelper");
    const tv1 = createCorridorTripInternal(db, {
      trip_id: "trip-vitap-vja-1",
      host_user_id: "u-karthikeya",
      corridor_id: "vitap-vja-stn",
      state_code: "AP",
      vehicle_class: "hatchback",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Today · 05:30 PM (Train Wave)",
      women_only: 0
    });
    db.prepare("UPDATE corridor_trips SET wave_tag = 'train_wave', spare_helmet = 0, luggage_ok = 1 WHERE trip_id = ?").run(tv1);
    createPoolBookingInternal(db, tv1, "u-ananya", "Ananya R.", 0, 1);
    createPoolBookingInternal(db, tv1, "u-meghana", "Meghana S.", 1, 2);

    const tv2 = createCorridorTripInternal(db, {
      trip_id: "trip-vitap-vga-1",
      host_user_id: "u-ananya",
      corridor_id: "vitap-vga-air",
      state_code: "AP",
      vehicle_class: "sedan",
      plate_type: "WHITE",
      total_seats: 3,
      departure_label: "Tomorrow · 06:00 AM (Flight Pool)",
      women_only: 1
    });
    db.prepare("UPDATE corridor_trips SET wave_tag = 'women_night', spare_helmet = 1, luggage_ok = 1 WHERE trip_id = ?").run(tv2);

    const tv3 = createCorridorTripInternal(db, {
      trip_id: "trip-vitap-gnt-1",
      host_user_id: "u-karthikeya",
      corridor_id: "vitap-gnt-cap",
      state_code: "AP",
      vehicle_class: "bike",
      plate_type: "WHITE",
      total_seats: 1,
      departure_label: "Tomorrow · 08:00 AM",
      women_only: 0
    });
    db.prepare("UPDATE corridor_trips SET wave_tag = 'class_wave', spare_helmet = 1, luggage_ok = 0 WHERE trip_id = ?").run(tv3);
  }

  // Seed VIT-AP student pulses once
  const hasVitapPulse = db.prepare("SELECT COUNT(*) AS cnt FROM ride_pulses WHERE pulse_id = 'pulse-vitap-1'").get().cnt;
  if (hasVitapPulse === 0) {
    const insP = db.prepare(`INSERT OR IGNORE INTO ride_pulses (pulse_id, author_user_id, author_name, author_handle, author_badge, intent_type, raw_text, origin_label, dest_label, corridor_id, depart_window, day_hint, seats, visibility_gate, expires_label, suggested_fare_inr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insP.run("pulse-vitap-1", "u-ananya", "Ananya R.", "@22bce7123", "VIT-AP ID ✓ · Face 3h ✓ · LH-1", "OFFERING",
      "Leaving VIT-AP Gate 1 to Vijayawada Railway Station at 5:30 PM tomorrow (Women-Only car). 2 seats open, trolley luggage OK!",
      "VIT-AP Gate 1", "Vijayawada Rly Stn", "vitap-vja-stn", "5:30 PM", "Tomorrow", 2, "WOMEN_ONLY", "06:00 PM", 95);
    insP.run("pulse-vitap-2", "u-karthikeya", "Karthikeya V.", "@23bce7045", "VIT-AP ID ✓ · Face 3h ✓ · MH-2", "OFFERING",
      "Going from VIT-AP MH-2 to Guntur via Mangalagiri at 8am tomorrow — 1 bike pillion with spare helmet!",
      "VIT-AP Hostels (MH/LH)", "Guntur Hub", "vitap-gnt-cap", "8:00 AM", "Tomorrow", 1, "ALL_KYC", "08:30 AM", 85);
    insP.run("pulse-vitap-3", "u-meghana", "Meghana S.", "@23bec7102", "VIT-AP ID ✓ · Face 3h ✓ · LH-2", "SEEKING",
      "Anyone going from VIT-AP Gate 1 to Gannavaram Airport at 6am tomorrow? Sharing cab fare with 1 suitcase.",
      "VIT-AP Gate 1", "Gannavaram Airport (VGA)", "vitap-vga-air", "6:00 AM", "Tomorrow", 1, "CORP_EDU", "06:30 AM", 190);
    const insT = db.prepare(`INSERT OR IGNORE INTO chat_threads (thread_id, pulse_id, peer_name, peer_badge, purge_after)
      VALUES (?, ?, ?, ?, datetime('now', '+7 days'))`);
    const insM = db.prepare(`INSERT OR IGNORE INTO chat_messages (msg_id, thread_id, sender, msg_type, body)
      VALUES (?, ?, ?, ?, ?)`);
    insT.run("thr-pulse-vitap-2", "pulse-vitap-2", "Karthikeya V.", "VIT-AP ID ✓ · Face 3h ✓ · MH-2");
    insM.run("msg-vitap-1", "thr-pulse-vitap-2", "peer", "TEXT", "Hey! I leave MH-2 gate sharp at 8:00 AM with a spare helmet. Let's keep numbers private and confirm on Offer Card.");
  }

  // Zero-IT trust tiers, luggage tiers & semester validity backfill (idempotent)
  const { SEMESTER_VALID_UNTIL } = require("../services/vitapRegistry");
  db.prepare(`UPDATE users SET email_otp_verified = 1, trust_tier = 'AMBASSADOR_VERIFIED', semester_valid_until = COALESCE(semester_valid_until, ?)
    WHERE user_id IN ('u-ananya', 'u-karthikeya', 'u-meghana') AND trust_tier = 'UNVERIFIED'`).run(SEMESTER_VALID_UNTIL);
  db.prepare(`UPDATE users SET trust_tier = 'EMAIL_VERIFIED', semester_valid_until = COALESCE(semester_valid_until, ?)
    WHERE user_id IN ('u-priya', 'u-karthik', 'u-arjun', 'u-sravani', 'u-ramesh') AND trust_tier = 'UNVERIFIED'`).run(SEMESTER_VALID_UNTIL);
  db.prepare("UPDATE corridor_trips SET luggage_tier = 'BACKPACK_ONLY' WHERE vehicle_class = 'bike'").run();
  db.prepare("UPDATE corridor_trips SET luggage_tier = 'TROLLEY_2' WHERE vehicle_class IN ('sedan', 'suv')").run();
  db.prepare("UPDATE corridor_trips SET luggage_tier = 'CABIN_BAG' WHERE vehicle_class = 'hatchback'").run();

  const tgCount = db.prepare("SELECT COUNT(*) AS cnt FROM travel_groups").get().cnt;
  if (tgCount === 0) {
    const insTG = db.prepare(`INSERT INTO travel_groups (group_id, user_id, user_name, hostel_tag, ref_type, ref_code, travel_date, hub_id, direction, luggage_tier, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    insTG.run("tg-1", "u-ananya", "Ananya Reddy", "LH-1", "TRAIN", "12727", "2026-12-27", "vja-rly", "FROM_CAMPUS", "CABIN_BAG", "Leaving Gate 1 at 4:45 PM for Godavari Exp");
    insTG.run("tg-2", "u-meghana", "Meghana Sai", "LH-2", "TRAIN", "12727", "2026-12-27", "vja-rly", "FROM_CAMPUS", "CABIN_BAG", "Want to split auto/cab from Gate 1");
    insTG.run("tg-3", "u-karthikeya", "Karthikeya Varma", "MH-2", "FLIGHT", "6E-7121", "2026-12-28", "vga-airport", "FROM_CAMPUS", "TROLLEY_2", "Sharing sedan boot space to VGA Airport");
  }
}

initSchema();
seedIfEmpty();

module.exports = { db, DB_PATH };
