# niviGate · VIT-AP University (Amaravati, AP)

[![Live App](https://img.shields.io/badge/Live%20App-nivigate--vitap.onrender.com-0D9488?style=flat&logo=render&logoColor=white)](https://nivigate-vitap.onrender.com)
[![niviGate CI](https://github.com/Vishnu5063/nivigate/actions/workflows/ci.yml/badge.svg)](https://github.com/Vishnu5063/nivigate/actions/workflows/ci.yml)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Vishnu5063/nivigate)
[![License: MIT](https://img.shields.io/badge/License-MIT-0D9488.svg)](./LICENSE)

A runnable full-stack **student-first, non-profit campus ride & carpool platform** built for **VIT-AP University, Amaravati** — styled in **Deep Teal (`#0D9488` / `#0F766E`) + Midnight Slate (`#0F172A`)** (zero yellow), with a companion **Expo (React Native) Android & iOS app** in [`mobile/`](./mobile/README.md).

## Quick Deploy (24/7 HTTPS)

- **Render.com Blueprint (easiest):** Click **Deploy to Render** above (or sign in at [render.com](https://render.com) → **New → Blueprint** → connect **`Vishnu5063/nivigate`**). Render auto-reads [`render.yaml`](./render.yaml) and builds [`Dockerfile`](./Dockerfile) with `/api/ready` health checks and auto-generated `JWT_SECRET`. *(Free plan sleeps when idle; upgrade to Starter for zero-sleep 24/7 uptime.)*
- **Railway / Fly.io:** Connect `Vishnu5063/nivigate`; both auto-detect `Dockerfile` at the repo root.
- **Self-Host VPS (full PostGIS + Redis + Nginx):** Copy `.env.example` → `.env`, set `JWT_SECRET`, and run `docker compose up -d --build`.
- **Google Cloud Run:** Use [`cloudrun.yaml`](./cloudrun.yaml) (`1–20` autoscaling instances × `250` concurrency).

## Production Hardening, Multilingual AI Bot & Offline Maps (v6)

- **Deep Teal + Midnight Slate Brand Theme:** Replaced all yellow (`#f9c80e`) across CSS, favicon, PWA manifest, map toll badges, demo portraits, and mobile icons with WCAG AA **Deep Teal (`#0D9488` / `#0F766E`) + Midnight Slate (`#0F172A`)**.
- **Multilingual AI Customer Support Bot (`server/services/supportBot.js`):** Answers in **English**, **Telugu (`తెలుగు` + Tinglish)**, and **Hindi (`हिन्दी` + Hinglish)** via `/api/support/chat`, with optional `GEMINI_API_KEY` hook and deterministic zero-latency fallback. **SOS / danger / harassment** messages immediately raise a **`CRITICAL` Human Safety Officer ticket** and guide callers to `112` / `181`.
- **Offline Corridor Maps (`public/offlineMaps.js`, `sw.js` `nivigate-v3`):** Download VIT-AP corridor GeoJSON polylines, Safe Meet Hubs, and route metadata while online, with an offline SVG vector route fallback for Inavolu/Thullur dead zones.
- **High-Concurrency & Data Integrity (`server/db/database.js`, `server/services/poolSeedHelper.js`, `server/cluster.js`):**
  - SQLite **WAL** mode (`synchronous = NORMAL`, `busy_timeout = 8000`, hot indexes) + **PostgreSQL/PostGIS (`docker-compose.yml`)** for horizontal scaling.
  - **Atomic `BEGIN IMMEDIATE` seat locking** (re-scans seats inside the write transaction with `AND booking_id IS NULL` row-count verification — zero double-booking).
  - **`Idempotency-Key` replay guard** (`X-Idempotent-Replay: true`) for exact-once bookings & tickets.
  - **Liveness (`/api/health`), Readiness (`/api/ready`), Metrics (`/api/metrics`)**, HTTP keep-alive tuning, and graceful `SIGTERM`/`SIGINT` shutdown.
  - **Verified `npm run loadtest` benchmark:** `1000/1000` simultaneous `2xx` (`0` failed, `494 RPS` single-worker), `50`-racer seat lock (`1` booked `201` / `49` rejected `409`), `100` idempotency replays (`1` DB row / `99` cached replays).
- **Cloud & Docker Deployment:** Includes multi-stage non-root `Dockerfile`, `docker-compose.yml` (Nginx + clustered API + PostGIS + Redis), `nginx.conf` (WebSocket upgrade, gzip, rate limiting), `cloudrun.yaml` (`1–20` autoscaling instances × `250` concurrency), and `.env.example`.

## Independent Zero-IT Community Mode & Student Welfare (v5)

> **Important:** `niviGate` is an **independent student-run community project** (not officially affiliated with VIT-AP University). It never bypasses university IT systems, never scrapes `VTOP`/ERPs, and never uses leaked or unofficial student databases.

- **Edu-Email Inbox OTP (`/api/campus/send-edu-otp`, `/api/campus/verify-edu-otp`):** Verifies active ownership of `@vitapstudent.ac.in` or `@vitap.ac.in` inboxes without touching university IT (demo code shown in UI).
- **Strict Duplicate `Reg. No.` Lock (`HTTP 409 ID_ALREADY_REGISTERED`):** Prevents two accounts from claiming the same student ID (e.g., `22BCE7123` is locked; use `24BEC7088` or any active cohort ID like `25BCE7401` to test onboarding).
- **DPDP Act 2023 Sec 9 Minor Consent Gate:** First-year students under 18 must provide guardian contact details and explicit verifiable consent (`HTTP 400 PARENTAL_CONSENT_REQUIRED` if omitted).
- **Peer Vouching Web-of-Trust (`/api/campus/vouch`):** Ambassador-verified students (`AMBASSADOR_VERIFIED`) or 2 verified peers upgrade `PENDING_PEER_VOUCH` / `EMAIL_VERIFIED` accounts to `PEER_VOUCHED`, with automatic semester expiry (`2027-05-31`).
- **Luggage Capacity Tiers (`BACKPACK_ONLY`, `CABIN_BAG`, `TROLLEY_2`):** Prevents over-packing bikes/hatchbacks (`HTTP 400 LUGGAGE_CAPACITY_EXCEEDED`).
- **Train & Flight Group-Up Matcher (`/api/campus/travel-groups`):** Zero-scraping manual Train/Flight number matching (e.g., `12727`, `6E-7121`) so students arriving at the same time share autos/cabs.
- **Two-Wheeler Safety & Offline UX:** Mandatory pre-start **helmet check** (`/api/instant/:rideId/helmet-check`), **5-minute gate grace timer**, and `localStorage` **Offline Start PIN cache** for low-signal zones around Inavolu/Thullur.
- **Non-Profit Welfare Impact (`/api/campus/welfare-impact`):** Tracks total students served, collective ₹ saved vs solo cabs, estimated CO₂ avoided, and guarantees `₹0` platform commission.

## VIT-AP Campus Features (v4)

- **VIT-AP Student Corridors & Real OSRM Polylines:**
  - `VIT-AP Gate 1 (Inavolu) → Tadepalli / Varadhi → Vijayawada Jn Railway Stn` (`22.4 km`)
  - `VIT-AP Gate 1 → Mangalagiri / AIIMS → Guntur Bus Stand` (`39.3 km`)
  - `VIT-AP Gate 1 → Benz Circle → Gannavaram Airport (VGA)` (`44.5 km`)
  - `VIT-AP Hostels (MH-2 / LH-1) → Central Block (AB-1/AB-2) → AP Secretariat` (`4.0 km`)
  - Weekend home convoy: `Hyderabad ↔ Suryapet ↔ Vijayawada / VIT-AP` (`NH-65`)
- **University ID Card Validation (`server/services/vitapRegistry.js`):** Validates VIT-AP `Reg. No.` format (`22BCE7123`), `@vitapstudent.ac.in` / `@vitap.ac.in` emails, cohort activity window (`≤5 yrs`), demo `GRADUATED_EXPIRED`/`SUSPENDED` blocks, and mandatory DL/RC + spare helmet flag for **Lift Givers**. Uses an adapter backed by a synthetic Zero-IT Community demo list (never connects to VTOP).
- **Side-by-Side Face Tally & DPDP Vault:** Extracts a 64-value normalized luminance descriptor from ID card & live webcam/upload selfie, verifies **mean-centered Pearson correlation (`≥72%`)**, and saves **only a salted SHA-256 hash** (zero raw selfie photos stored on disk) with a 1-tap **Delete My Face Data** control. *(Production requires a passive/active 3D liveness SDK to block printed-photo or screen replay attacks.)*
- **Mandatory 3-Hour Continuous Face Check:** Live topbar countdown pill (`Face ✓ · 2h 59m`) + server-side `checkFreshFace()` guard (`HTTP 403 FACE_RECHECK_REQUIRED`) on booking rides, offering pools, booking seats, and posting Pulses. Includes a randomized liveness prompt and a `Test 3h Expiry` button.
- **4-Factor Dynamic Fair-Fare Engine (`server/services/fareEngine.js`):** `(Base + Distance) × Traffic × Weather × Time of Day`, with live Open-Meteo integration (graceful Amaravati fallback) and a **1.45× Student Fair-Cap**.

## What's Also Included (Foundation)

1. **Track 1 — Instant Rides (Bike Taxi / Auto / Cab Mini / Cab Sedan)**
   - Zero-commission flat daily pass model (Captains keep **100%** of base fare).
   - **Zero dark patterns:** Pre-ride/mid-trip tipping is blocked server-side (`HTTP 400`, MVAG 2025 & MoRTH Aug 2026 compliance / CCPA anti-dark-pattern fix). Voluntary tipping unlocks **only after completion**.
   - 4-digit Start PIN, Trip Circle live URL, ₹5L PA policy placeholder, TRAI 1601 masked call pair, and live **SOS / Route Deviation** alerts streamed to Ops.
   - **Telangana Act 21 of 2026 Compliance:** Automatically records the 1%–2% welfare levy in `welfare_ledger` with `deducted_from_worker = 0` and exports quarterly machine-readable JSON (`/api/welfare-export?state=TG`).

2. **Track 2 — Multi-Stop Corridor Carpooling (`A → B → C` Segment Locking)**
   - Real AP & TG virtual-stop corridors:
     - **NH-65:** Hyderabad (LB Nagar) → Suryapet → Vijayawada (272 km, ₹380 FASTag)
     - **TG-ORR:** Miyapur → Gachibowli / Financial Dist. → RGIA Shamshabad Airport
     - **NH-163:** Uppal → Bhongir (Yadadri) → Warangal
     - **AP-NH16:** Guntur → Mangalagiri (AIIMS / IT Park) → Vijayawada
     - **AP-VIZ:** Rushikonda IT Park → Dwaraka Nagar → Gajuwaka / Anakapalli
   - Interval-based `seat_inventory` unlocks Seat 1 at Hub **B** for a `B → C` rider after the `A → B` rider exits.
   - Hard non-profit **Fuel + Toll Cap** with automatic **Crowd Rebate** (never exceeds 90% of trip cost).
   - **No-Cancel Hybrid Fallback:** Simulating a host cancel at T−30m returns instant Track 1 rescue cab quote + alternate corridor host + ₹50 reliability credit.

3. **Open "Corridor Pulses" Board & Zero-Number Private Chat (Socket.IO)**
   - Natural-language parser supporting **English & Tinglish** (*"Evaraina Uppal nunchi Warangal ki 7:30am ki velthunnara?"*).
   - Server-enforced visibility gates: **Hard DigiLocker KYC**, **Women-Only Circle**, and **Corp/Edu Domain**.
   - Real-time **Multilingual Anti-Leakage PII Scrubber** blocking raw/spaced phone numbers, **Telugu (`౦-౯`) / Devanagari (`०-९`) / Tamil / Kannada numerals**, spelled-out EN/Telugu/Hindi/Tamil word-digits, UPI handles, emails, and `wa.me`/`t.me` links.
   - 1-tap **Cost-Share Offer Card → Escrow Lock** unlocking Start PIN, Trip Circle link, PA cover, and time-boxed TRAI 1601 masked voice.

4. **Track 3 — Relay Off-Peak Parcels & Human-First Captain Charter**
   - Verified sealed parcel queue (mandatory open-box safety checkbox) for off-peak 11 AM–4 PM Captain income.
   - **Human-First Fairness Guardrail:** Any automated complaint hold > 4 hours (e.g., 100-year bot bans) is **clamped server-side to 4 hrs max** and routed to the Human Grievance Officer review queue.

5. **AP/TG Bilingual Toggle (`English` / `తెలుగు`) & Ops Rule Engine**
   - Live rule edits persist to SQLite and broadcast via Socket.IO.

## Run & Test Locally

```bash
cd /home/antigravity/rapido-ap-ts-mvp
npm install
npm test      # Runs 9/9 PII checks, Tinglish parser, API & compliance integration tests
npm start     # Serves app & Socket.IO on http://localhost:3000
```

## Apple Maps-Style Vector Mapping & Quality Upgrades (v2)

- **MapLibre GL 4.7.1 (served locally at `/vendor/maplibre-gl/`)** with custom **Apple Maps Standard (Day)** & **Apple Maps Night (Dark)** style JSON (`public/appleMapsStyle.js`) over keyless **OpenFreeMap** vector tiles: parchment land, cerulean water (Hussain Sagar, Krishna River, Bay of Bengal), sage parks, amber/butter-gold NH/ORR highways, hairline local roads, and **3D building extrusions** when tilted to 45°.
- **Frosted-glass iOS controls:** Quick-jump corridor pills (`AP + TG`, `NH 65`, `ORR`, `NH 163`, `GNT–VJA`, `Vizag`), `3D`/`2D` tilt toggle, Day/Night toggle, Traffic micro-segments, Toll plaza pills (`Panthangi ₹95`, `Korlapahad ₹120`, `Chillakallu ₹90`, `Keesara ₹75`), zoom capsule, and floating bottom sheet with ETA pill callouts.
- **Bundled real OSRM road geometries (`server/config/routes_geojson.json`)** + live `POST /api/route/polyline` resolver for arbitrary Pickup→Drop Instant rides.
- **Live GPS Telemetry & Off-Route Deviation (`POST /api/corridors/:id/simulate-gps`):** Streams coordinates over Socket.IO, moves the glowing vehicle marker along the real highway polyline, and triggers red deviation alerts on the Ops Control Room Apple Map.
- **DigiLocker eKYC Sandbox, Trip Circle, Double-Blind 14-Day Ratings (Overall + Safety separately), Security Headers, and DPDP Act 2023 Sec 8(7) Auto-Purge (`POST /api/ops/dpdp-purge`).**

## v3 Streamlined UI & Hardening Upgrades

- **Consumer-first UI (no compliance tab clutter):** Removed the `Ops & TG/AP Compliance` tab, TG/AP topbar toggles, and green regulatory banner. All compliance engines (TG Act 21 non-deductible welfare ledger, MVAG 2025 post-trip-only tip gate, DPDP Sec 8(7) purge, human-first ≤4h hold clamp) continue running server-side and detect `TG`/`AP` automatically from the selected pickup hub.
- **3 clean views** (synced desktop tabs + mobile PWA bottom bar): **Ride & Pool**, **Pulse Board**, and **Drive & Earn** (with Human-First Appeals queue).
- **Source → Destination picker** with swap button (`⇅`) and **Safe Meet Hub** tags (`Well-lit`, `CCTV`, `Metro Exit`, `24×7 Police`, `Washrooms`, `Fuel Bunk`) shown as chips and map pin popups.
- **Apple Maps Alternate Routes & Turn-by-Turn Directions:** Primary solid blue route + dashed alternate path (e.g., NH-65 vs Miryalaguda/SH-2), interactive route selector chips, expandable `Directions ▾` step list, and repositioned ETA callout clear of the Chillakallu `₹` toll badge.
- **Festive Travel Wave** filter (`Sankranti` / NH-65), **Telugu/English Voice-to-Pulse** (`Web Speech API`), and **Zero-Number WhatsApp Share Card** modal.
- **Installable PWA:** `public/manifest.json` and `public/sw.js` offline shell cache (`nivigate-v2`).
- **Backend Security Hardening:** Sandbox OTP + HMAC-SHA256 JWT auth (`/api/auth/request-otp`, `/api/auth/verify-otp`, `/api/auth/me`), anti-sabotage booking velocity guard (`429 ANTI_SABOTAGE_CHALLENGE`), Pulse (`8/min`) and chat (`30/min`) rate limiting, and immutable SQLite `audit_logs` (`/api/ops/audit-logs`).

## Project Layout

- `server/index.js` — Express 5 + Socket.IO REST API, OTP/JWT auth, velocity & rate guards, audit logs, routing cache, live GPS telemetry
- `server/config/states.js` — AP & Telangana rule profiles (extensible to MH, KA, TN, etc.)
- `server/config/corridors.js` — Real AP & TG virtual-stop hub definitions with `safe_features`
- `server/config/routes_geojson.json` — Real OSRM curved highway polylines, alternate paths, turn-by-turn steps, toll plazas & shields
- `server/services/piiScrubber.js` — Multilingual phone/UPI/link scrubber
- `server/services/pulseParser.js` — English & Tinglish ride-intent parser
- `server/services/poolSeedHelper.js` — ACID segment seat-locking & Crowd Rebate math
- `server/db/database.js` — Zero-dependency Node 22 SQLite persistence (`data/mobility_ap_ts.sqlite`) incl. `audit_logs`
- `server/db/schema_postgis.sql` — Production **PostgreSQL 16 + PostGIS** migration ready for AWS Mumbai (`ap-south-1`)
- `public/` — PWA web UI (`index.html`, `styles.css`, `appleMapsStyle.js`, `appleMapController.js`, `app.js`, `manifest.json`, `sw.js`)

## Next Production Integrations (Before Public Launch)

- Replace SQLite with `server/db/schema_postgis.sql` on PostgreSQL + PostGIS + Redis GEO.
- Plug in **DigiLocker / API Setu** (VAHAN RC + SARATHI DL/PSV verification), **Razorpay Route / UPI Escrow**, **Exotel / TeleCMI / Vobiz** (TRAI 1601 masked voice pool), and an embedded **PA micro-insurance** partner.
- Engage AP & Telangana transport-law counsel for final registration under **TG Act 21 of 2026** & **MVAG 2025**.
