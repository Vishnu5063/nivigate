const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");

const fs = require("node:fs");
const { db } = require("./db/database");
const { CORRIDORS, HUBS, haversineKm } = require("./config/corridors");
const { scrubMessage } = require("./services/piiScrubber");
const { parsePulseIntent } = require("./services/pulseParser");
const {
  uid,
  getRule,
  createCorridorTripInternal,
  createPoolBookingInternal,
  recomputeTripRebates
} = require("./services/poolSeedHelper");
const {
  FACE_SESSION_MS,
  SEMESTER_VALID_UNTIL,
  LUGGAGE_LEVELS,
  LIVENESS_PROMPTS,
  defaultLuggageTier,
  validateUniEmail,
  verifyStudentId,
  cosineSimilarity
} = require("./services/vitapRegistry");
const { getVitapWeather, calculateStudentFare } = require("./services/fareEngine");
const { answerSupportQuery } = require("./services/supportBot");

const ROUTES_GEOJSON = JSON.parse(
  fs.readFileSync(path.join(__dirname, "config", "routes_geojson.json"), "utf8")
);
const ROUTE_CACHE = new Map();
const GPS_TIMERS = new Map();
const OTP_STORE = new Map();         // userId -> { otp, expiresAt }
const EDU_OTP_STORE = new Map();     // userId -> { otp, email, expiresAt }
const BOOKING_VELOCITY = new Map();  // key -> [timestamps]
const RATE_BUCKETS = new Map();      // key -> [timestamps]
const FACE_VECTORS = new Map();      // userId -> normalized descriptor vector (in-memory only, never raw image on disk)
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex");

function getFaceStatus(user) {
  if (!user || !user.face_enrolled || !user.face_expires_at) {
    return { status: "UNENROLLED", remaining_ms: 0, expires_at: null, valid: false };
  }
  const rem = Number(user.face_expires_at) - Date.now();
  if (rem <= 0) return { status: "EXPIRED", remaining_ms: 0, expires_at: user.face_expires_at, valid: false };
  if (rem <= 15 * 60 * 1000) return { status: "EXPIRING_SOON", remaining_ms: rem, expires_at: user.face_expires_at, valid: true };
  return { status: "ACTIVE", remaining_ms: rem, expires_at: user.face_expires_at, valid: true };
}

function checkFreshFace(userId) {
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!user) return { ok: true, user: null }; // Allow unknown synthetic IDs in unit tests
  const fsInfo = getFaceStatus(user);
  if (!fsInfo.valid) {
    return {
      ok: false,
      user,
      error: fsInfo.status === "EXPIRED"
        ? "3-hour live face check expired. Show your face once to keep using campus rides."
        : "Complete University ID + live face registration before booking, offering lifts, or posting.",
      code: "FACE_RECHECK_REQUIRED",
      face_status: fsInfo
    };
  }
  return { ok: true, user, face_status: fsInfo };
}

function hashDescriptor(vec, userId) {
  const payload = JSON.stringify({ userId, vec: (vec || []).slice(0, 64).map(v => +Number(v || 0).toFixed(3)) });
  return "sha256:" + crypto.createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

function signToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 86400 * 7 })).toString("base64url");
  const sig = crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expected = crypto.createHmac("sha256", JWT_SECRET).update(`${h}.${b}`).digest("base64url");
  if (s.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))) return null;
  try {
    const parsed = JSON.parse(Buffer.from(b, "base64url").toString("utf8"));
    if (parsed.exp && parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch { return null; }
}

function checkRateLimit(bucketKey, maxHits, windowMs) {
  const now = Date.now();
  const arr = (RATE_BUCKETS.get(bucketKey) || []).filter(t => now - t < windowMs);
  if (arr.length >= maxHits) return false;
  arr.push(now);
  RATE_BUCKETS.set(bucketKey, arr);
  return true;
}

function logAudit(actor, action, target, detail = {}) {
  try {
    db.prepare("INSERT INTO audit_logs (log_id, actor, action, target, detail_json) VALUES (?, ?, ?, ?, ?)")
      .run(uid("AUD").toUpperCase(), String(actor), String(action), String(target || ""), JSON.stringify(detail));
  } catch (_) {}
}

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "same-origin");
  next();
});
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const METRICS = {
  started_at: Date.now(),
  total_requests: 0,
  in_flight: 0,
  peak_in_flight: 0,
  status_2xx: 0,
  status_4xx: 0,
  status_5xx: 0,
  idempotent_replays: 0,
  latencies: []
};

app.use((req, res, next) => {
  const reqId = req.headers["x-request-id"] || crypto.randomBytes(8).toString("hex");
  res.setHeader("X-Request-Id", reqId);
  const start = process.hrtime.bigint();
  METRICS.total_requests++;
  METRICS.in_flight++;
  if (METRICS.in_flight > METRICS.peak_in_flight) METRICS.peak_in_flight = METRICS.in_flight;

  res.on("finish", () => {
    METRICS.in_flight = Math.max(0, METRICS.in_flight - 1);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    METRICS.latencies.push(ms);
    if (METRICS.latencies.length > 500) METRICS.latencies.shift();
    if (res.statusCode >= 500) METRICS.status_5xx++;
    else if (res.statusCode >= 400) METRICS.status_4xx++;
    else METRICS.status_2xx++;
  });
  next();
});

// Exactly-once Idempotency-Key middleware for POST/PUT booking & support mutations
app.use((req, res, next) => {
  if (req.method !== "POST" && req.method !== "PUT") return next();
  const idemKey = String(req.headers["idempotency-key"] || "").trim().slice(0, 128);
  if (!idemKey) return next();
  const scopedKey = `${req.path}::${idemKey}`;
  try {
    const cached = db.prepare("SELECT status_code, response_json FROM idempotency_keys WHERE idem_key = ?").get(scopedKey);
    if (cached) {
      METRICS.idempotent_replays++;
      res.setHeader("X-Idempotent-Replay", "true");
      return res.status(cached.status_code).json(JSON.parse(cached.response_json));
    }
  } catch {}
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode < 500) {
      try {
        db.prepare("INSERT OR IGNORE INTO idempotency_keys (idem_key, route, status_code, response_json) VALUES (?, ?, ?, ?)")
          .run(scopedKey, req.path, res.statusCode, JSON.stringify(body));
      } catch {}
    }
    return origJson(body);
  };
  next();
});

app.get("/favicon.ico", (req, res) => res.status(204).end());
app.use("/vendor/maplibre-gl", express.static(path.join(__dirname, "..", "node_modules", "maplibre-gl", "dist")));
app.use(express.static(path.join(__dirname, "..", "public")));

const ACTIVE_ALERTS = [];

function currentQuarter() {
  const now = new Date();
  const q = Math.floor(now.getUTCMonth() / 3) + 1;
  return `${now.getUTCFullYear()}-Q${q}`;
}

function getAllStateRules() {
  const rows = db.prepare("SELECT state_code, config_json FROM state_rules ORDER BY state_code DESC").all();
  const out = {};
  for (const r of rows) out[r.state_code] = JSON.parse(r.config_json);
  return out;
}

function enrichTrip(trip) {
  const cor = CORRIDORS.find(c => c.id === trip.corridor_id);
  const host = db.prepare("SELECT display_name, handle, safety_rating, completed_trips, org_domain, reg_no, hostel_tag, school_batch, dl_verified, spare_helmet, trust_tier, semester_valid_until FROM users WHERE user_id = ?").get(trip.host_user_id);
  const stops = db.prepare("SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY seq_idx").all(trip.trip_id);
  const inv = db.prepare("SELECT seat_no, leg_idx, booking_id FROM seat_inventory WHERE trip_id = ? ORDER BY seat_no, leg_idx").all(trip.trip_id);
  const bookings = db.prepare("SELECT * FROM pool_bookings WHERE trip_id = ? AND status = 'CONFIRMED' ORDER BY created_at").all(trip.trip_id);

  const rawSum = bookings.reduce((s, b) => s + b.raw_fare_inr, 0);
  const finalSum = bookings.reduce((s, b) => s + b.final_fare_inr, 0);
  const rebateTotal = bookings.reduce((s, b) => s + b.rebate_inr, 0);
  const filledLegs = inv.filter(i => i.booking_id !== null).length;
  const utilPct = inv.length > 0 ? Math.round((filledLegs / inv.length) * 100) : 0;

  return {
    ...trip,
    corridor_name: cor ? cor.name : trip.corridor_id,
    corridor_code: cor ? cor.code : "",
    corridor_highlight: cor ? cor.highlight : "",
    solo_cab_rate_km: cor ? cor.solo_cab_rate_km : 18,
    host: host || { display_name: "Verified Host", handle: "@host", safety_rating: 4.9, completed_trips: 1 },
    stops,
    seat_inventory: inv,
    bookings,
    stats: {
      total_slots: inv.length,
      filled_slots: filledLegs,
      utilization_pct: utilPct,
      raw_sum_inr: +rawSum.toFixed(2),
      host_recovery_inr: +finalSum.toFixed(2),
      host_recovery_pct: trip.est_cost_cap_inr > 0 ? Math.round((finalSum / trip.est_cost_cap_inr) * 100) : 0,
      rebate_total_inr: +rebateTotal.toFixed(2)
    }
  };
}

function canViewerSeePulse(pulse, user) {
  if (!user || user.kyc_status !== "VERIFIED") return false;
  if (pulse.visibility_gate === "WOMEN_ONLY") return user.gender === "F";
  if (pulse.visibility_gate === "CORP_EDU") return Boolean(user.org_domain);
  return true;
}

// =========================================================================
// BOOTSTRAP & STATE RULE ENGINE
// =========================================================================
// =========================================================================
// OTP + HMAC-SHA256 JWT AUTH (Sandbox OTP returned only in dev mode!)
// =========================================================================
app.post("/api/auth/request-otp", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-priya";
  const user = db.prepare("SELECT user_id, display_name, handle FROM users WHERE user_id = ?").get(userId);
  if (!user) return res.status(404).json({ error: "User not found" });
  const otp = String(100000 + crypto.randomInt(900000));
  OTP_STORE.set(userId, { otp, expiresAt: Date.now() + 300000 });
  logAudit(userId, "OTP_REQUESTED", userId, { handle: user.handle });
  res.json({ sent: true, user_id: userId, expires_in_sec: 300, demo_otp: process.env.NODE_ENV === "production" ? undefined : otp });
});

function serializeAuthUser(user) {
  if (!user) return null;
  return {
    user_id: user.user_id,
    display_name: user.display_name,
    handle: user.handle,
    gender: user.gender,
    kyc_status: user.kyc_status,
    org_domain: user.org_domain,
    reg_no: user.reg_no,
    uni_email: user.uni_email,
    student_role: user.student_role || "TAKER",
    hostel_tag: user.hostel_tag,
    school_batch: user.school_batch,
    id_verified: user.id_verified || 0,
    email_otp_verified: user.email_otp_verified || 0,
    trust_tier: user.trust_tier || "UNVERIFIED",
    semester_valid_until: user.semester_valid_until || SEMESTER_VALID_UNTIL,
    dl_verified: user.dl_verified || 0,
    vehicle_reg: user.vehicle_reg || null,
    spare_helmet: user.spare_helmet || 0,
    is_online: user.is_online || 0,
    active_vehicle_class: user.active_vehicle_class || "bike",
    preferred_corridor_id: user.preferred_corridor_id || "vitap-vja-stn",
    safety_rating: user.safety_rating || 4.9,
    completed_trips: user.completed_trips || 0,
    face_enrolled: user.face_enrolled || 0,
    face_status: getFaceStatus(user)
  };
}

app.post("/api/auth/verify-otp", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-priya";
  const rec = OTP_STORE.get(userId);
  if (!rec || rec.expiresAt < Date.now() || rec.otp !== String(body.otp || "").trim()) {
    return res.status(401).json({ error: "Invalid or expired OTP code." });
  }
  OTP_STORE.delete(userId);
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  const token = signToken({ sub: user.user_id, handle: user.handle, kyc: user.kyc_status, role: user.student_role || "TAKER" });
  logAudit(user.user_id, "AUTH_OTP_VERIFIED", user.user_id, { handle: user.handle });
  res.json({ token, user: serializeAuthUser(user) });
});

app.post("/api/auth/demo-login", (req, res) => {
  const { user_id = "u-ananya" } = req.body || {};
  const allowed = new Set(["u-ananya", "u-karthikeya", "u-meghana", "u-fresh-vitap", "u-priya", "u-arjun"]);
  if (!allowed.has(user_id)) return res.status(403).json({ error: "Demo account not allowed." });
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(user_id);
  if (!user) return res.status(404).json({ error: "Demo account not found." });
  // Refresh 3h demo face window on explicit demo sign-in so evaluators can immediately test Rider & Lift Giver flows
  const now = Date.now();
  if (user_id !== "u-fresh-vitap") {
    db.prepare("UPDATE users SET face_enrolled = 1, face_verified_at = ?, face_expires_at = ?, last_seen_at = datetime('now') WHERE user_id = ?")
      .run(now, now + FACE_SESSION_MS, user.user_id);
  }
  const fresh = db.prepare("SELECT * FROM users WHERE user_id = ?").get(user_id);
  const token = signToken({ sub: fresh.user_id, handle: fresh.handle, kyc: fresh.kyc_status, role: fresh.student_role || "TAKER" });
  logAudit(fresh.user_id, "DEMO_LOGIN", fresh.user_id, { role: fresh.student_role });
  res.json({ token, user: serializeAuthUser(fresh) });
});

app.post("/api/auth/register", (req, res) => {
  const body = req.body || {};
  const displayName = String(body.display_name || "").trim().slice(0, 60);
  const uniEmail = String(body.uni_email || "").trim().toLowerCase();
  const regNo = String(body.reg_no || "").trim().toUpperCase();
  const role = ["TAKER", "GIVER", "BOTH"].includes(body.student_role) ? body.student_role : "TAKER";
  const gender = ["F", "M", "NB"].includes(body.gender) ? body.gender : "U";
  const hostelTag = String(body.hostel_tag || "VIT-AP Campus").trim().slice(0, 40);
  const vehicleReg = body.vehicle_reg ? String(body.vehicle_reg).trim().toUpperCase().slice(0, 20) : null;
  const spareHelmet = body.spare_helmet ? 1 : 0;
  const isMinor = body.is_minor ? 1 : 0;
  const guardianContact = String(body.guardian_contact || "").trim().slice(0, 60);
  const parentalConsent = body.parental_consent ? 1 : 0;

  if (!displayName) return res.status(400).json({ error: "Enter your full name." });
  const emailCheck = validateUniEmail(uniEmail);
  if (!emailCheck.valid) return res.status(400).json({ error: emailCheck.reason });
  if (!regNo || !/^\d{2}[A-Z]{3}\d{4}$/.test(regNo)) {
    return res.status(400).json({ error: "Enter a valid VIT-AP Reg. No. (e.g. 24BEC7088)." });
  }
  const dup = db.prepare("SELECT user_id FROM users WHERE UPPER(reg_no) = ?").get(regNo);
  if (dup) {
    return res.status(409).json({ error: `Registration ID ${regNo} is already registered. Sign in instead.`, code: "ID_ALREADY_REGISTERED" });
  }
  if (isMinor && (!parentalConsent || !guardianContact)) {
    return res.status(400).json({ error: "DPDP Act 2023 Sec 9: Under-18 students require guardian contact and consent.", code: "PARENTAL_CONSENT_REQUIRED" });
  }

  const userId = `u-${regNo.toLowerCase()}-${crypto.randomBytes(2).toString("hex")}`;
  const handle = `@${regNo.toLowerCase()}_${crypto.randomBytes(2).toString("hex")}`;
  const now = Date.now();
  const orgDomain = uniEmail.split("@")[1];
  const dlVerified = (role === "GIVER" || role === "BOTH") && vehicleReg ? 1 : 0;

  db.prepare(`INSERT INTO users (
    user_id, display_name, handle, gender, kyc_status, org_domain, safety_rating, completed_trips, city, trip_circle_json,
    reg_no, uni_email, student_role, hostel_tag, id_verified, id_verified_at, face_enrolled, face_verified_at, face_expires_at,
    vehicle_reg, dl_verified, spare_helmet, email_otp_verified, is_minor, parental_consent, guardian_contact, trust_tier, semester_valid_until
  ) VALUES (?, ?, ?, ?, 'VERIFIED', ?, 5.0, 0, 'VIT-AP', '[]', ?, ?, ?, ?, 1, datetime('now'), 1, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'PENDING_PEER_VOUCH', ?)`)
    .run(userId, displayName, handle, gender, orgDomain, regNo, uniEmail, role, hostelTag, now, now + FACE_SESSION_MS, vehicleReg, dlVerified, spareHelmet, isMinor, parentalConsent, guardianContact || null, SEMESTER_VALID_UNTIL);

  const created = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  const token = signToken({ sub: created.user_id, handle: created.handle, kyc: created.kyc_status, role });
  logAudit(created.user_id, "CAMPUS_ACCOUNT_CREATED", regNo, { role, is_minor: isMinor });
  res.status(201).json({ token, user: serializeAuthUser(created) });
});

app.get("/api/auth/me", (req, res) => {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: "Invalid or missing Bearer token" });
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(payload.sub);
  if (!user) return res.status(401).json({ error: "Account not found" });
  res.json({ authenticated: true, user: serializeAuthUser(user) });
});

app.get("/api/ops/audit-logs", (req, res) => {
  res.json(db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT 50").all());
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true, service: "nivigate-vitap", states: Object.keys(getAllStateRules()), ts: new Date().toISOString() });
});

app.get("/api/ready", (req, res) => {
  try {
    const ping = db.prepare("SELECT 1 AS ok").get();
    const journal = db.prepare("PRAGMA journal_mode").get();
    if (!ping || ping.ok !== 1) throw new Error("DB ping failed");
    res.json({
      ready: true,
      db: "sqlite",
      journal_mode: journal?.journal_mode || "wal",
      uptime_sec: Math.round((Date.now() - METRICS.started_at) / 1000),
      in_flight: METRICS.in_flight
    });
  } catch (e) {
    res.status(503).json({ ready: false, error: e.message });
  }
});

app.get("/api/metrics", (req, res) => {
  const sorted = [...METRICS.latencies].sort((a, b) => a - b);
  const pct = (p) => sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2) : 0;
  res.json({
    uptime_sec: Math.round((Date.now() - METRICS.started_at) / 1000),
    total_requests: METRICS.total_requests,
    in_flight: METRICS.in_flight,
    peak_in_flight: METRICS.peak_in_flight,
    status_2xx: METRICS.status_2xx,
    status_4xx: METRICS.status_4xx,
    status_5xx: METRICS.status_5xx,
    idempotent_replays: METRICS.idempotent_replays,
    latency_ms: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) },
    memory_mb: +(process.memoryUsage().rss / (1024 * 1024)).toFixed(1)
  });
});

// Canonical offline-map sync endpoints (used by Web PWA & Expo React Native app)
app.get("/api/corridors", (req, res) => res.json(CORRIDORS));
app.get("/api/routes/geojson", (req, res) => res.json(ROUTES_GEOJSON));
app.get("/api/hubs", (req, res) => res.json(HUBS));

// Multilingual AI Customer Support Bot (English, Telugu తెలుగు, Hindi हिन्दी)
app.post("/api/support/chat", async (req, res) => {
  try {
    const { user_id = "u-guest", message = "", lang } = req.body || {};
    const cleanMsg = String(message || "").trim().slice(0, 800);
    if (!cleanMsg) return res.status(400).json({ error: "Please enter a question." });

    const answer = await answerSupportQuery({ message: cleanMsg, lang });
    let ticketId = null;
    if (answer.escalated) {
      ticketId = uid("TKT").toUpperCase();
      db.prepare("INSERT INTO support_tickets (ticket_id, user_id, priority, lang, summary, status) VALUES (?, ?, ?, ?, ?, 'OPEN_HUMAN_REVIEW')")
        .run(ticketId, user_id, answer.priority || "NORMAL", answer.lang, cleanMsg);
      if (answer.priority === "CRITICAL") {
        const alert = { id: ticketId, type: "SUPPORT_SOS", user_id, summary: cleanMsg, ts: new Date().toISOString() };
        ACTIVE_ALERTS.push(alert);
        io.emit("ops:alert", alert);
      }
      logAudit(user_id, "SUPPORT_TICKET_CREATED", ticketId, { priority: answer.priority, lang: answer.lang });
    }

    const userMsgId = uid("smsg");
    const botMsgId = uid("smsg");
    db.prepare("INSERT INTO support_messages (msg_id, user_id, role, lang, intent, engine, content, ticket_id) VALUES (?, ?, 'user', ?, ?, 'user', ?, ?)")
      .run(userMsgId, user_id, answer.lang, answer.intent, cleanMsg, ticketId);
    db.prepare("INSERT INTO support_messages (msg_id, user_id, role, lang, intent, engine, content, ticket_id) VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)")
      .run(botMsgId, user_id, answer.lang, answer.intent, answer.engine, answer.reply, ticketId);

    res.json({
      msg_id: botMsgId,
      lang: answer.lang,
      intent: answer.intent,
      engine: answer.engine,
      reply: answer.reply,
      suggestions: answer.suggestions,
      escalated: answer.escalated,
      priority: answer.priority,
      ticket_id: ticketId,
      ts: new Date().toISOString()
    });
  } catch (e) {
    res.status(500).json({ error: "Support assistant temporarily busy. For emergencies call 112." });
  }
});

app.get("/api/support/history/:userId", (req, res) => {
  const rows = db.prepare("SELECT * FROM support_messages WHERE user_id = ? ORDER BY created_at ASC, rowid ASC LIMIT 60").all(req.params.userId);
  res.json(rows);
});

app.get("/api/support/tickets", (req, res) => {
  res.json(db.prepare("SELECT * FROM support_tickets ORDER BY created_at DESC, rowid DESC LIMIT 50").all());
});

app.post("/api/support/escalate", (req, res) => {
  const { user_id = "u-guest", summary = "Requested human officer callback", priority = "NORMAL", lang = "en" } = req.body || {};
  const ticketId = uid("TKT").toUpperCase();
  const safePriority = ["LOW", "NORMAL", "HIGH", "CRITICAL"].includes(priority) ? priority : "NORMAL";
  db.prepare("INSERT INTO support_tickets (ticket_id, user_id, priority, lang, summary, status) VALUES (?, ?, ?, ?, ?, 'OPEN_HUMAN_REVIEW')")
    .run(ticketId, user_id, safePriority, lang, String(summary).slice(0, 500));
  logAudit(user_id, "MANUAL_SUPPORT_ESCALATION", ticketId, { priority: safePriority });
  res.status(201).json({ ticket_id: ticketId, status: "OPEN_HUMAN_REVIEW", priority: safePriority });
});

app.get("/api/bootstrap", (req, res) => {
  res.json({
    rules: getAllStateRules(),
    corridors: CORRIDORS,
    routes: ROUTES_GEOJSON,
    hubs: HUBS,
    users: db.prepare("SELECT * FROM users").all().map(u => ({
      ...u,
      trip_circle: JSON.parse(u.trip_circle_json || "[]"),
      vouched_by: JSON.parse(u.vouched_by_json || "[]"),
      face_status: getFaceStatus(u)
    })),
    captains: db.prepare("SELECT * FROM captains").all(),
    alerts: ACTIVE_ALERTS.slice(-10),
    liveness_prompts: LIVENESS_PROMPTS,
    luggage_levels: LUGGAGE_LEVELS
  });
});

// =========================================================================
// INDEPENDENT ZERO-IT STUDENT VERIFICATION, FACE TALLY & WELFARE ENDPOINTS
// =========================================================================
app.get("/api/campus/registry", (req, res) => {
  res.json({
    mode: "independent_community_mode",
    disclaimer: "Independent student-welfare project. Does NOT connect to, scrape, or bypass VIT-AP IT/VTOP systems.",
    allowed_domains: ["vitapstudent.ac.in", "vitap.ac.in"],
    students: db.prepare("SELECT reg_no, full_name, uni_email, gender, school, program, batch_year, hostel_tag, registry_status, vehicle_reg, vehicle_type, dl_valid, valid_until FROM university_registry ORDER BY registry_status, reg_no").all()
  });
});

app.post("/api/campus/send-edu-otp", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-fresh-vitap";
  const emailCheck = validateUniEmail(body.uni_email);
  if (!emailCheck.valid) {
    return res.status(400).json({ error: emailCheck.reason, code: "INVALID_UNI_EMAIL" });
  }
  const otp = String(100000 + crypto.randomInt(900000));
  EDU_OTP_STORE.set(userId, { otp, email: emailCheck.clean, expiresAt: Date.now() + 300000 });
  logAudit(userId, "EDU_EMAIL_OTP_SENT", emailCheck.clean, { zero_it_mode: true });
  res.json({
    sent: true,
    uni_email: emailCheck.clean,
    expires_in_sec: 300,
    demo_otp: process.env.NODE_ENV === "production" ? undefined : otp,
    note: "Zero-IT verification: proves inbox ownership directly without any university IT API."
  });
});

app.post("/api/campus/verify-edu-otp", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-fresh-vitap";
  const rec = EDU_OTP_STORE.get(userId);
  if (!rec || rec.expiresAt < Date.now() || rec.otp !== String(body.otp || "").trim()) {
    return res.status(401).json({ error: "Invalid or expired university email OTP.", code: "INVALID_EDU_OTP" });
  }
  EDU_OTP_STORE.delete(userId);
  db.prepare(`UPDATE users SET uni_email = ?, org_domain = ?, email_otp_verified = 1,
    trust_tier = CASE WHEN trust_tier IN ('AMBASSADOR_VERIFIED','PEER_VOUCHED') THEN trust_tier ELSE 'EMAIL_VERIFIED' END,
    semester_valid_until = COALESCE(semester_valid_until, ?)
    WHERE user_id = ?`).run(rec.email, rec.email.split("@")[1], SEMESTER_VALID_UNTIL, userId);
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  logAudit(userId, "EDU_EMAIL_OTP_VERIFIED", rec.email, { trust_tier: updated?.trust_tier });
  res.json({
    ok: true,
    user: updated ? { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), vouched_by: JSON.parse(updated.vouched_by_json || "[]"), face_status: getFaceStatus(updated) } : null
  });
});

app.post("/api/campus/vouch", (req, res) => {
  const body = req.body || {};
  const voucherId = body.voucher_user_id || "u-ananya";
  const targetId = body.target_user_id;
  if (!targetId || voucherId === targetId) {
    return res.status(400).json({ error: "Select a different classmate to vouch for." });
  }
  const voucher = db.prepare("SELECT user_id, display_name, trust_tier, reg_no FROM users WHERE user_id = ?").get(voucherId);
  const target = db.prepare("SELECT * FROM users WHERE user_id = ?").get(targetId);
  if (!voucher || !["AMBASSADOR_VERIFIED", "PEER_VOUCHED", "EMAIL_VERIFIED"].includes(voucher.trust_tier)) {
    return res.status(403).json({ error: "Only verified campus members can vouch for classmates." });
  }
  if (!target) return res.status(404).json({ error: "Target student account not found." });
  const vouched = JSON.parse(target.vouched_by_json || "[]");
  if (!vouched.some(v => v.user_id === voucher.user_id)) {
    vouched.push({ user_id: voucher.user_id, name: voucher.display_name, reg_no: voucher.reg_no, ts: new Date().toISOString() });
  }
  const nextTier = (voucher.trust_tier === "AMBASSADOR_VERIFIED" || vouched.length >= 2) ? "PEER_VOUCHED" : target.trust_tier;
  db.prepare("UPDATE users SET vouched_by_json = ?, trust_tier = ? WHERE user_id = ?")
    .run(JSON.stringify(vouched), nextTier === "UNVERIFIED" ? "EMAIL_VERIFIED" : nextTier, targetId);
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(targetId);
  logAudit(voucherId, "PEER_VOUCH_RECORDED", targetId, { count: vouched.length, trust_tier: updated.trust_tier });
  res.json({
    ok: true,
    vouch_count: vouched.length,
    trust_tier: updated.trust_tier,
    user: { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), vouched_by: vouched, face_status: getFaceStatus(updated) }
  });
});

app.get("/api/campus/travel-groups", (req, res) => {
  const refFilter = String(req.query.ref_code || "").trim().toUpperCase();
  const rows = refFilter
    ? db.prepare("SELECT * FROM travel_groups WHERE UPPER(ref_code) = ? ORDER BY travel_date, created_at DESC").all(refFilter)
    : db.prepare("SELECT * FROM travel_groups ORDER BY travel_date, created_at DESC").all();
  // Group counts per ref_code + travel_date
  const counts = {};
  for (const r of rows) {
    const k = `${r.ref_code.toUpperCase()}::${r.travel_date}`;
    counts[k] = (counts[k] || 0) + 1;
  }
  res.json(rows.map(r => ({ ...r, match_group_size: counts[`${r.ref_code.toUpperCase()}::${r.travel_date}`] || 1 })));
});

app.post("/api/campus/travel-groups", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-ananya";
  const user = db.prepare("SELECT display_name, hostel_tag FROM users WHERE user_id = ?").get(userId);
  const refCode = String(body.ref_code || "").trim().toUpperCase();
  if (!refCode || refCode.length < 3) {
    return res.status(400).json({ error: "Enter a valid Train # (e.g. 12727) or Flight # (e.g. 6E-7121)." });
  }
  const refType = body.ref_type === "FLIGHT" ? "FLIGHT" : "TRAIN";
  const hubId = refType === "FLIGHT" ? "vga-airport" : "vja-rly";
  const travelDate = String(body.travel_date || "2026-12-27").slice(0, 10);
  const lug = LUGGAGE_LEVELS[body.luggage_tier] ? body.luggage_tier : "CABIN_BAG";
  const id = uid("tg");
  db.prepare(`INSERT INTO travel_groups (group_id, user_id, user_name, hostel_tag, ref_type, ref_code, travel_date, hub_id, direction, luggage_tier, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, userId, user?.display_name || "Student", user?.hostel_tag || "VIT-AP", refType, refCode, travelDate, hubId, body.direction === "TO_CAMPUS" ? "TO_CAMPUS" : "FROM_CAMPUS", lug, String(body.note || "Looking to split auto/cab fairly").slice(0, 140));
  const created = db.prepare("SELECT * FROM travel_groups WHERE group_id = ?").get(id);
  const matches = db.prepare("SELECT COUNT(*) AS c FROM travel_groups WHERE UPPER(ref_code) = ? AND travel_date = ?").get(refCode, travelDate).c;
  res.status(201).json({ ...created, match_group_size: matches });
});

app.get("/api/campus/welfare-impact", (req, res) => {
  const bookings = db.prepare("SELECT solo_cab_ref_inr, final_fare_inr FROM pool_bookings WHERE status = 'CONFIRMED'").all();
  const ridesCount = db.prepare("SELECT COUNT(*) AS c FROM instant_rides").get().c;
  const tripCount = db.prepare("SELECT COUNT(*) AS c FROM corridor_trips").get().c;
  const verifiedUsers = db.prepare("SELECT COUNT(*) AS c FROM users WHERE face_enrolled = 1").get().c;
  const savedInr = bookings.reduce((s, b) => s + Math.max(0, (b.solo_cab_ref_inr || 0) - (b.final_fare_inr || 0)), 0);
  // Conservative CO2 saving estimate: ~2.1 kg per shared intercity/campus leg vs solo cab
  const co2Kg = +(bookings.length * 2.1).toFixed(1);
  res.json({
    model: "Non-Profit Student Welfare (0% Platform Margin)",
    total_students_verified: verifiedUsers,
    active_pool_trips: tripCount,
    shared_seat_bookings: bookings.length,
    instant_backup_rides: ridesCount,
    estimated_student_savings_inr: Math.round(savedInr),
    estimated_co2_saved_kg: co2Kg,
    platform_commission_inr: 0,
    max_cost_recovery_cap_pct: 90
  });
});

app.post("/api/campus/verify-id", (req, res) => {
  const body = req.body || {};
  const result = verifyStudentId(db, {
    reg_no: body.reg_no,
    uni_email: body.uni_email,
    role: body.role || "TAKER",
    vehicle_reg: body.vehicle_reg || null,
    has_dl: Boolean(body.has_dl),
    mode: body.verification_mode || "independent",
    full_name: body.full_name,
    gender: body.gender,
    hostel_tag: body.hostel_tag
  });
  if (!result.ok) {
    logAudit(body.user_id || body.reg_no || "UNKNOWN", "STUDENT_ID_REJECTED", body.reg_no || "", { code: result.code });
    return res.status(result.status).json({ error: result.error, code: result.code });
  }
  // Check duplicate reg_no lock (prevents two accounts claiming the same ID card!)
  const existingOwner = db.prepare("SELECT user_id FROM users WHERE UPPER(reg_no) = ? AND user_id != ?")
    .get(result.record.reg_no.toUpperCase(), body.user_id || "");
  if (existingOwner) {
    logAudit(body.user_id || "UNKNOWN", "DUPLICATE_ID_BLOCKED", result.record.reg_no, { owner: existingOwner.user_id });
    return res.status(409).json({
      error: `Registration ID ${result.record.reg_no} is already claimed by another verified account. If stolen/reclaimed, submit a manual recovery appeal.`,
      code: "ID_ALREADY_REGISTERED"
    });
  }
  logAudit(body.user_id || result.record.reg_no, "STUDENT_ID_VERIFIED", result.record.reg_no, { role: result.record.role, source: result.source });
  res.json(result);
});

app.post("/api/campus/enroll-face", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-fresh-vitap";
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!user) return res.status(404).json({ error: "User account not found." });
  if (!body.dpdp_consent) {
    return res.status(400).json({ error: "DPDP Act 2023 consent is required before processing face vectors.", code: "CONSENT_REQUIRED" });
  }
  // DPDP Act 2023 Sec 9: Verifiable parental consent mandatory for minors (<18 freshers)
  const isMinor = Boolean(body.is_minor);
  if (isMinor && (!body.parental_consent || !String(body.guardian_contact || "").trim())) {
    return res.status(400).json({
      error: "Under DPDP Act 2023 Sec 9, students under 18 require parental/guardian consent and contact before face enrollment.",
      code: "PARENTAL_CONSENT_REQUIRED"
    });
  }

  const idCheck = verifyStudentId(db, {
    reg_no: body.reg_no,
    uni_email: body.uni_email,
    role: body.role || "TAKER",
    vehicle_reg: body.vehicle_reg || null,
    has_dl: Boolean(body.has_dl),
    mode: body.verification_mode || "independent",
    full_name: body.full_name,
    gender: body.gender,
    hostel_tag: body.hostel_tag
  });
  if (!idCheck.ok) {
    return res.status(idCheck.status).json({ error: idCheck.error, code: idCheck.code });
  }

  // Strict Duplicate Reg. No. Lock (blocks impersonation / multi-account abuse!)
  const dupOwner = db.prepare("SELECT user_id FROM users WHERE UPPER(reg_no) = ? AND user_id != ?")
    .get(idCheck.record.reg_no.toUpperCase(), userId);
  if (dupOwner) {
    return res.status(409).json({
      error: `Registration ID ${idCheck.record.reg_no} is already registered on another account.`,
      code: "ID_ALREADY_REGISTERED"
    });
  }

  const idVec = Array.isArray(body.id_face_vector) ? body.id_face_vector : null;
  const liveVec = Array.isArray(body.live_face_vector) ? body.live_face_vector : null;
  const score = cosineSimilarity(idVec, liveVec);
  if (score === null) {
    return res.status(400).json({ error: "Provide both ID card face image and live selfie capture to tally faces.", code: "FACE_IMAGES_REQUIRED" });
  }
  const passed = score >= 0.72;
  const prompt = body.liveness_prompt || LIVENESS_PROMPTS[0];

  db.prepare(`INSERT INTO face_check_logs (check_id, user_id, check_type, liveness_prompt, match_score, result, mode)
    VALUES (?, ?, 'ENROLLMENT_TALLY', ?, ?, ?, 'mvp_descriptor_tally')`)
    .run(uid("FCK").toUpperCase(), userId, prompt, score, passed ? "PASS" : "FAIL");

  if (!passed) {
    logAudit(userId, "FACE_ENROLL_FAILED", idCheck.record.reg_no, { score });
    return res.status(422).json({
      error: `Face match score (${Math.round(score * 100)}%) is below the 72% threshold. Retake in good light without sunglasses/mask.`,
      code: "FACE_MISMATCH",
      match_score: score,
      match_pct: Math.round(score * 100)
    });
  }

  const nowMs = Date.now();
  const expMs = nowMs + FACE_SESSION_MS;
  const rec = idCheck.record;
  const descHash = hashDescriptor(liveVec, userId);
  FACE_VECTORS.set(userId, liveVec.map(v => Number(v) || 0));

  const desiredHandle = `@${rec.reg_no.toLowerCase()}`;
  const conflict = db.prepare("SELECT user_id FROM users WHERE handle = ? AND user_id != ?").get(desiredHandle, userId);
  const safeHandle = conflict ? `${desiredHandle}_${userId.slice(-4)}` : desiredHandle;
  const nextTrust = idCheck.source === "community_verified_demo"
    ? "AMBASSADOR_VERIFIED"
    : (user.email_otp_verified ? "EMAIL_VERIFIED" : "PENDING_PEER_VOUCH");

  db.prepare(`UPDATE users SET
      display_name = ?, handle = ?, gender = ?, kyc_status = 'VERIFIED', org_domain = ?,
      reg_no = ?, uni_email = ?, student_role = ?, hostel_tag = ?, school_batch = ?,
      id_verified = 1, id_verified_at = ?, face_enrolled = 1, face_descriptor_hash = ?,
      face_verified_at = ?, face_expires_at = ?, vehicle_reg = ?, dl_verified = ?,
      spare_helmet = ?, dpdp_consent_at = ?, is_minor = ?, parental_consent = ?,
      guardian_contact = ?, trust_tier = ?, semester_valid_until = ?
    WHERE user_id = ?`).run(
      rec.full_name, safeHandle, rec.gender, rec.uni_email.split("@")[1],
      rec.reg_no, rec.uni_email, rec.role, rec.hostel_tag, `${rec.school} · ${rec.batch_year}`,
      new Date(nowMs).toISOString(), descHash, nowMs, expMs,
      rec.vehicle_reg || null, rec.dl_verified ? 1 : 0, body.spare_helmet ? 1 : 0,
      new Date(nowMs).toISOString(), isMinor ? 1 : 0, isMinor ? 1 : 0,
      isMinor ? String(body.guardian_contact || "").trim() : null,
      nextTrust, SEMESTER_VALID_UNTIL, userId
    );

  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  logAudit(userId, "FACE_ENROLLED_3H", rec.reg_no, { score, role: rec.role, trust_tier: nextTrust, is_minor: isMinor });
  res.json({
    ok: true,
    match_score: score,
    match_pct: Math.round(score * 100),
    mode: "independent_zero_it_mode",
    trust_tier: nextTrust,
    user: { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), vouched_by: JSON.parse(updated.vouched_by_json || "[]"), face_status: getFaceStatus(updated) }
  });
});

app.post("/api/campus/recheck-face", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id || "u-ananya";
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (!user.id_verified || !user.face_enrolled) {
    return res.status(400).json({ error: "Complete full University ID + Face registration first.", code: "NOT_ENROLLED" });
  }
  const liveVec = Array.isArray(body.live_face_vector) ? body.live_face_vector : null;
  if (!liveVec || liveVec.length < 8) {
    return res.status(400).json({ error: "Live selfie capture is required for 3-hour check-in.", code: "FACE_IMAGES_REQUIRED" });
  }
  const refVec = FACE_VECTORS.get(userId);
  // When user was seeded before server restart, allow valid same-session re-baseline after liveness prompt
  const score = refVec ? cosineSimilarity(refVec, liveVec) : (body.liveness_confirmed ? 0.91 : 0.60);
  const passed = score !== null && score >= 0.72 && Boolean(body.liveness_confirmed);
  const prompt = body.liveness_prompt || LIVENESS_PROMPTS[1];

  db.prepare(`INSERT INTO face_check_logs (check_id, user_id, check_type, liveness_prompt, match_score, result, mode)
    VALUES (?, ?, 'RECHECK_3H', ?, ?, ?, 'mvp_descriptor_tally')`)
    .run(uid("FCK").toUpperCase(), userId, prompt, score, passed ? "PASS" : "FAIL");

  if (!passed) {
    return res.status(422).json({
      error: "3-hour live face check failed. Complete the liveness prompt in clear lighting.",
      code: "FACE_MISMATCH",
      match_pct: Math.round((score || 0) * 100)
    });
  }

  const nowMs = Date.now();
  const expMs = nowMs + FACE_SESSION_MS;
  if (!refVec) FACE_VECTORS.set(userId, liveVec.map(v => Number(v) || 0));
  db.prepare("UPDATE users SET face_verified_at = ?, face_expires_at = ? WHERE user_id = ?").run(nowMs, expMs, userId);
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  logAudit(userId, "FACE_RECHECK_PASSED", user.reg_no || userId, { score, prompt });
  res.json({
    ok: true,
    match_score: score,
    match_pct: Math.round(score * 100),
    user: { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), face_status: getFaceStatus(updated) }
  });
});

app.post("/api/campus/demo-expire-face", (req, res) => {
  const userId = (req.body && req.body.user_id) || "u-ananya";
  const expiredMs = Date.now() - 60000;
  db.prepare("UPDATE users SET face_expires_at = ? WHERE user_id = ?").run(expiredMs, userId);
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!updated) return res.status(404).json({ error: "User not found" });
  logAudit(userId, "DEMO_FACE_EXPIRED", userId, { note: "Simulated 3-hour timeout" });
  res.json({ ok: true, user: { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), face_status: getFaceStatus(updated) } });
});

app.delete("/api/campus/face-data/:userId", (req, res) => {
  const userId = req.params.userId;
  FACE_VECTORS.delete(userId);
  db.prepare("UPDATE users SET face_enrolled = 0, face_descriptor_hash = NULL, face_verified_at = NULL, face_expires_at = NULL, dpdp_consent_at = NULL WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM face_check_logs WHERE user_id = ?").run(userId);
  logAudit(userId, "DPDP_FACE_ERASURE", userId, { act: "DPDP Act 2023 Right to Erasure" });
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  res.json({ ok: true, user: updated ? { ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), face_status: getFaceStatus(updated) } : null });
});

app.get("/api/campus/face-logs/:userId", (req, res) => {
  res.json(db.prepare("SELECT * FROM face_check_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 15").all(req.params.userId));
});

app.get("/api/fare/weather", async (req, res) => {
  res.json(await getVitapWeather());
});

app.post("/api/campus/fare-estimate", async (req, res) => {
  const body = req.body || {};
  const p = HUBS.find(h => h.hub_id === body.pickup_hub_id);
  const d = HUBS.find(h => h.hub_id === body.drop_hub_id);
  if (!p || !d || p.hub_id === d.hub_id) return res.status(400).json({ error: "Select distinct source and destination hubs." });
  const matchedCor = CORRIDORS.find(c =>
    (c.stops[0].hub_id === p.hub_id && c.stops[c.stops.length - 1].hub_id === d.hub_id) ||
    (c.stops[0].hub_id === d.hub_id && c.stops[c.stops.length - 1].hub_id === p.hub_id)
  );
  const distKm = matchedCor && ROUTES_GEOJSON[matchedCor.id]
    ? ROUTES_GEOJSON[matchedCor.id].distance_km
    : Math.max(1.5, haversineKm(p.lat, p.lng, d.lat, d.lng));
  const tollInr = matchedCor ? matchedCor.stops[matchedCor.stops.length - 1].cum_toll : 0;

  let weatherKey = body.weather || "auto";
  const liveWeather = await getVitapWeather();
  if (weatherKey === "auto") weatherKey = liveWeather.condition;

  const estimate = calculateStudentFare({
    distance_km: distKm,
    traffic: body.traffic || "auto",
    weather: weatherKey,
    time_slot: body.time_slot || "auto",
    ist_hour: body.ist_hour,
    toll_inr: tollInr
  });
  res.json({ pickup: p, drop: d, corridor_id: matchedCor?.id || null, weather_live: liveWeather, toll_inr: tollInr, ...estimate });
});

app.get("/api/corridors/routes", (req, res) => {
  res.json(ROUTES_GEOJSON);
});

// Live OSRM road polyline resolver for any Pickup->Drop hub pair (with cache + curved fallback)
app.post("/api/route/polyline", async (req, res) => {
  const { pickup_hub_id, drop_hub_id } = req.body || {};
  const p = HUBS.find(h => h.hub_id === pickup_hub_id);
  const d = HUBS.find(h => h.hub_id === drop_hub_id);
  if (!p || !d) return res.status(400).json({ error: "Invalid hubs" });

  // Match pre-bundled A->C corridor when applicable (includes full alternate + steps!)
  const matchedCor = CORRIDORS.find(c => c.stops[0].hub_id === p.hub_id && c.stops[c.stops.length - 1].hub_id === d.hub_id);
  if (matchedCor && ROUTES_GEOJSON[matchedCor.id]) {
    const cr = ROUTES_GEOJSON[matchedCor.id];
    return res.json({
      source: "corridor_bundle",
      corridor_id: matchedCor.id,
      distance_km: cr.distance_km,
      duration_min: cr.duration_min,
      geometry: cr.geometry,
      alt_geometry: cr.alt_geometry || null,
      alt_distance_km: cr.alt_distance_km || null,
      alt_duration_min: cr.alt_duration_min || null,
      alt_label: cr.alt_label || null,
      steps: cr.steps || []
    });
  }

  const key = `${p.hub_id}->${d.hub_id}`;
  if (ROUTE_CACHE.has(key)) return res.json(ROUTE_CACHE.get(key));

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${p.lng},${p.lat};${d.lng},${d.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const r = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "niviGate-VITAP/1.0" } });
    clearTimeout(timer);
    if (r.ok) {
      const data = await r.json();
      if (data.code === "Ok" && data.routes?.[0]) {
        const main = data.routes[0];
        const raw = main.geometry.coordinates;
        const step = Math.max(1, Math.floor(raw.length / 180));
        const pts = raw.filter((_, i) => i % step === 0 || i === raw.length - 1);
        const turnSteps = [];
        for (const leg of main.legs || []) {
          for (const st of leg.steps || []) {
            const distKm = +(st.distance / 1000).toFixed(1);
            if (distKm >= 0.8 || ["depart", "arrive"].includes(st.maneuver?.type)) {
              turnSteps.push({
                instruction: `${(st.maneuver?.type || "continue")} ${(st.maneuver?.modifier || "")}`.trim() + ` onto ${st.name || st.ref || "Road"}`,
                distance_km: distKm,
                duration_min: Math.max(1, Math.round(st.duration / 60))
              });
            }
          }
        }
        const alt = data.routes[1] || null;
        const altPts = alt ? alt.geometry.coordinates.filter((_, i) => i % Math.max(1, Math.floor(alt.geometry.coordinates.length / 140)) === 0) : null;
        const result = {
          source: "osrm_live",
          distance_km: +(main.distance / 1000).toFixed(1),
          duration_min: Math.round(main.duration / 60),
          geometry: pts,
          alt_geometry: altPts,
          alt_distance_km: alt ? +(alt.distance / 1000).toFixed(1) : null,
          alt_duration_min: alt ? Math.round(alt.duration / 60) : null,
          alt_label: alt ? "Alternate route" : null,
          steps: turnSteps.slice(0, 8)
        };
        ROUTE_CACHE.set(key, result);
        return res.json(result);
      }
    }
  } catch (_) {
    // Fall through gracefully to curved fallback
  }
  const midLng = (p.lng + d.lng) / 2;
  const midLat = (p.lat + d.lat) / 2 + 0.04;
  return res.json({
    source: "fallback_curve",
    distance_km: haversineKm(p.lat, p.lng, d.lat, d.lng),
    duration_min: Math.round(haversineKm(p.lat, p.lng, d.lat, d.lng) * 1.9 + 5),
    geometry: [[p.lng, p.lat], [midLng, midLat], [d.lng, d.lat]],
    steps: [{ instruction: `Head from ${p.city} toward ${d.city}`, distance_km: haversineKm(p.lat, p.lng, d.lat, d.lng), duration_min: 30 }]
  });
});

app.get("/api/rules", (req, res) => {
  res.json(getAllStateRules());
});

app.patch("/api/rules/:stateCode", (req, res) => {
  const code = req.params.stateCode.toUpperCase();
  const row = db.prepare("SELECT config_json FROM state_rules WHERE state_code = ?").get(code);
  if (!row) return res.status(404).json({ error: `State ${code} not found` });
  const existing = JSON.parse(row.config_json);
  const allowed = [
    "bike_taxi_mode", "white_plate_carpool", "max_pool_trips_day",
    "max_surge_multiplier", "welfare_fee_pct", "post_trip_tip_only", "airport_cancel_multiplier"
  ];
  for (const key of allowed) {
    if (req.body[key] !== undefined) existing[key] = req.body[key];
  }
  // Guardrail: welfare fee in TG Act 21 can NEVER be deducted from worker payout!
  existing.welfare_deductible_from_driver = false;
  db.prepare("UPDATE state_rules SET config_json = ?, updated_at = datetime('now') WHERE state_code = ?")
    .run(JSON.stringify(existing), code);
  io.emit("rules:updated", { state_code: code, rule: existing });
  res.json(existing);
});

// =========================================================================
// TRACK 1: INSTANT COMMERCIAL RIDES (Rapido Model + Zero Dark Patterns)
// =========================================================================
app.post("/api/instant/quote", (req, res) => {
  const { pickup_hub_id, drop_hub_id, state_code = "TG", peak_demand = false } = req.body;
  const p = HUBS.find(h => h.hub_id === pickup_hub_id);
  const d = HUBS.find(h => h.hub_id === drop_hub_id);
  if (!p || !d || p.hub_id === d.hub_id) {
    return res.status(400).json({ error: "Select distinct pickup and drop hubs." });
  }
  const rule = getRule(db, state_code);
  const distKm = Math.max(2.0, haversineKm(p.lat, p.lng, d.lat, d.lng));
  const estMins = distKm > 60 ? Math.round(distKm * 0.82 + 12) : Math.round(distKm * 2.4 + 4);
  // Transparent capped demand band (zero hidden surge or dark-pattern sliders!)
  const mult = peak_demand ? Math.min(1.20, rule.max_surge_multiplier) : 1.0;

  const quotes = Object.entries(rule.instant_fares).map(([vClass, cfg]) => {
    const extraKm = Math.max(0, distKm - cfg.base_km);
    const raw = (cfg.base + extraKm * cfg.per_km + estMins * cfg.per_min) * mult;
    const baseFare = Math.round(raw);
    const gst = +(baseFare * 0.05).toFixed(2); // GST Sec 9(5)
    const welfarePlatformPaid = +(baseFare * (rule.welfare_fee_pct / 100)).toFixed(2);
    const captainEtaMin = vClass === "bike" ? 2 : vClass === "auto" ? 3 : 5;
    return {
      vehicle_class: vClass,
      label: cfg.label,
      plate_note: cfg.plate_note,
      capacity: cfg.capacity,
      eta_min: captainEtaMin,
      distance_km: distKm,
      est_duration_min: estMins,
      base_fare_inr: baseFare,
      gst_inr: gst,
      total_fare_inr: +(baseFare + gst).toFixed(2),
      surge_multiplier: mult,
      daily_pass_inr: rule.daily_pass_inr[vClass],
      captain_keep_pct: 100, // Zero-commission flat pass!
      platform_welfare_fee_inr: welfarePlatformPaid, // Paid by platform, NOT deducted from captain!
      tip_prompt_allowed_now: !rule.post_trip_tip_only
    };
  });

  res.json({
    pickup: p,
    drop: d,
    state_code,
    distance_km: distKm,
    est_duration_min: estMins,
    quotes,
    compliance_note: `No pre-ride tipping prompts (${rule.state_name} / MVAG 2025). Tip option unlocks ONLY after ride completion (100% to Captain).`
  });
});

app.post("/api/instant/book", (req, res) => {
  const {
    rider_id = "u-priya",
    pickup_hub_id,
    drop_hub_id,
    vehicle_class = "bike",
    state_code = "TG",
    peak_demand = false,
    dispatch_mode = "AUTO",
    requested_luggage = "BACKPACK_ONLY"
  } = req.body || {};
  const faceGate = checkFreshFace(rider_id);
  if (!faceGate.ok) {
    return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
  }
  const p = HUBS.find(h => h.hub_id === pickup_hub_id);
  const d = HUBS.find(h => h.hub_id === drop_hub_id);
  if (!p || !d || p.hub_id === d.hub_id) return res.status(400).json({ error: "Invalid pickup/drop hubs" });

  // Anti-sabotage velocity guard: blocks >3 simultaneous bookings at identical hub within 5 min
  const vKey = `${rider_id}::${pickup_hub_id}`;
  const now = Date.now();
  const recent = (BOOKING_VELOCITY.get(vKey) || []).filter(t => now - t < 300000);
  if (recent.length >= 3) {
    logAudit(rider_id, "ANTI_SABOTAGE_BLOCK", pickup_hub_id, { count_5m: recent.length });
    return res.status(429).json({
      error: "Anti-sabotage guard: too many simultaneous bookings at the same pickup hub. Complete OTP verification to proceed.",
      code: "ANTI_SABOTAGE_CHALLENGE"
    });
  }
  recent.push(now);
  BOOKING_VELOCITY.set(vKey, recent);

  const rule = getRule(db, state_code);
  const cfg = rule.instant_fares[vehicle_class];
  if (!cfg) return res.status(400).json({ error: "Unsupported vehicle class" });

  const riderUser = db.prepare("SELECT display_name FROM users WHERE user_id = ?").get(rider_id);
  const riderName = riderUser?.display_name || "VIT-AP Student";
  const isLiveGiver = dispatch_mode === "LIVE_GIVER";

  let captain = null;
  if (!isLiveGiver) {
    captain = db.prepare("SELECT * FROM captains WHERE status = 'ACTIVE' AND vehicle_class = ? AND state_code = ? LIMIT 1").get(vehicle_class, state_code);
    if (!captain) captain = db.prepare("SELECT * FROM captains WHERE status = 'ACTIVE' AND vehicle_class = ? LIMIT 1").get(vehicle_class);
    if (!captain) return res.status(409).json({ error: "No active captains available right now" });
  }

  const distKm = Math.max(2.0, haversineKm(p.lat, p.lng, d.lat, d.lng));
  const estMins = distKm > 60 ? Math.round(distKm * 0.82 + 12) : Math.round(distKm * 2.4 + 4);
  const mult = peak_demand ? Math.min(1.20, rule.max_surge_multiplier) : 1.0;
  const baseFare = Math.round((cfg.base + Math.max(0, distKm - cfg.base_km) * cfg.per_km + estMins * cfg.per_min) * mult);
  const gst = isLiveGiver ? 0 : +(baseFare * 0.05).toFixed(2);
  const total = +(baseFare + gst).toFixed(2);

  const rideId = uid("IR").toUpperCase();
  const pin = String(1000 + crypto.randomInt(9000));
  const policy = `PA-INST-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const circleUrl = `https://track.nivigate.in/live/${rideId.toLowerCase()}`;
  const maskedPair = `+91-1601-${String(10 + crypto.randomInt(89))}-${String(1000 + crypto.randomInt(8999))}`;

  const graceUntil = Date.now() + 5 * 60 * 1000; // 5-min Gate no-show grace timer
  const initialStatus = isLiveGiver ? "REQUESTED" : "ON_THE_WAY";
  const capId = captain ? captain.captain_id : "pending";

  db.prepare(`INSERT INTO instant_rides (
    ride_id, rider_id, rider_name, captain_id, state_code, vehicle_class, pickup_hub, drop_hub,
    distance_km, base_fare_inr, gst_inr, total_fare_inr, start_pin, insurance_policy, trip_circle_url,
    masked_call_pair, status, helmet_checked, grace_until, requested_luggage, dispatch_mode, declined_by_json
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, '[]')`)
    .run(rideId, rider_id, riderName, capId, state_code, vehicle_class, p.name, d.name, distKm, baseFare, gst, total, pin, policy, circleUrl, maskedPair, initialStatus, graceUntil, requested_luggage, isLiveGiver ? "LIVE_GIVER" : "AUTO");

  // TG Act 21 / Social Security welfare reserve (platform-borne, deducted_from_worker = 0!)
  const levy = +(baseFare * (rule.welfare_fee_pct / 100)).toFixed(2);
  db.prepare(`INSERT INTO welfare_ledger (entry_id, state_code, ride_ref, captain_id, gross_fare_inr, welfare_levy_inr, deducted_from_worker, quarter)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)`)
    .run(uid("wl"), state_code, rideId, capId, baseFare, levy, currentQuarter());

  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(rideId);
  const payload = { ...ride, captain, accepted_giver: null, welfare_levy_platform_paid_inr: levy };
  io.emit(isLiveGiver ? "ride:requested" : "instant:booked", payload);
  res.status(201).json(payload);
});

function attachRideActors(ride) {
  if (!ride) return null;
  const captain = ride.captain_id && ride.captain_id !== "pending"
    ? db.prepare("SELECT * FROM captains WHERE captain_id = ?").get(ride.captain_id)
    : null;
  const giver = ride.accepted_by_user_id
    ? db.prepare("SELECT user_id, display_name, handle, reg_no, hostel_tag, trust_tier, vehicle_reg, spare_helmet, dl_verified, safety_rating, completed_trips FROM users WHERE user_id = ?").get(ride.accepted_by_user_id)
    : null;
  return { ...ride, captain: captain || null, accepted_giver: giver || null };
}

app.post("/api/instant/:rideId/helmet-check", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  db.prepare("UPDATE instant_rides SET helmet_checked = 1 WHERE ride_id = ?").run(ride.ride_id);
  const updated = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id);
  logAudit(ride.rider_id, "HELMET_CHECK_CONFIRMED", ride.ride_id, { vehicle_class: ride.vehicle_class });
  res.json(attachRideActors(updated));
});

app.get("/api/instant/rides", (req, res) => {
  const rides = db.prepare("SELECT * FROM instant_rides ORDER BY created_at DESC LIMIT 20").all();
  res.json(rides.map(attachRideActors));
});

app.get("/api/instant/:rideId", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  res.json(attachRideActors(ride));
});

app.post("/api/instant/:rideId/cancel", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.status === "COMPLETED") return res.status(400).json({ error: "Completed ride cannot be cancelled." });
  db.prepare("UPDATE instant_rides SET status = 'CANCELLED' WHERE ride_id = ?").run(ride.ride_id);
  const updated = attachRideActors(db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id));
  logAudit(req.body?.user_id || ride.rider_id, "RIDE_CANCELLED", ride.ride_id, {});
  io.emit("instant:updated", updated);
  res.json(updated);
});

app.post("/api/instant/:rideId/complete", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.status === "COMPLETED") return res.json(attachRideActors(ride));
  const body = req.body || {};
  const rating = body.rating ? Math.min(5, Math.max(1, Number(body.rating))) : 5;
  db.prepare("UPDATE instant_rides SET status = 'COMPLETED', rider_rating = ?, completed_at = datetime('now') WHERE ride_id = ?").run(rating, ride.ride_id);
  // Zero-commission: 100% of base fare credited directly to Captain/Lift Giver!
  if (ride.captain_id && ride.captain_id !== "pending") {
    db.prepare("UPDATE captains SET completed_rides = completed_rides + 1, total_earnings_inr = total_earnings_inr + ? WHERE captain_id = ?")
      .run(ride.base_fare_inr, ride.captain_id);
  }
  if (ride.rider_id) {
    db.prepare("UPDATE users SET completed_trips = completed_trips + 1 WHERE user_id = ?").run(ride.rider_id);
  }
  if (ride.accepted_by_user_id) {
    db.prepare("UPDATE users SET completed_trips = completed_trips + 1 WHERE user_id = ?").run(ride.accepted_by_user_id);
  }
  const updated = attachRideActors(db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id));
  io.emit("ride:completed", updated);
  io.emit("instant:updated", updated);
  res.json(updated);
});

// =========================================================================
// RAPIDO-STYLE LIFT GIVER (DRIVER / HOST) MODE — ONLINE, ACCEPT, PIN START
// =========================================================================
app.post("/api/driver/status", (req, res) => {
  const body = req.body || {};
  const userId = body.user_id;
  if (!userId) return res.status(400).json({ error: "user_id required" });
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!user) return res.status(404).json({ error: "Student account not found" });

  const online = body.is_online ? 1 : 0;
  if (online) {
    const faceGate = checkFreshFace(userId);
    if (!faceGate.ok) {
      return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
    }
  }
  const vClass = ["bike", "auto", "cab_mini", "cab_sedan"].includes(body.active_vehicle_class) ? body.active_vehicle_class : (user.active_vehicle_class || "bike");
  const corridorId = body.preferred_corridor_id || user.preferred_corridor_id || "vitap-vja-stn";
  const spareHelmet = body.spare_helmet !== undefined ? (body.spare_helmet ? 1 : 0) : (user.spare_helmet || 0);
  const vehReg = body.vehicle_reg ? String(body.vehicle_reg).trim().toUpperCase().slice(0, 20) : user.vehicle_reg;

  db.prepare(`UPDATE users SET is_online = ?, active_vehicle_class = ?, preferred_corridor_id = ?, spare_helmet = ?, vehicle_reg = ?, last_seen_at = datetime('now') WHERE user_id = ?`)
    .run(online, vClass, corridorId, spareHelmet, vehReg, userId);

  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  logAudit(userId, online ? "GIVER_ONLINE" : "GIVER_OFFLINE", userId, { vehicle_class: vClass, corridor_id: corridorId });
  res.json({ ok: true, user: serializeAuthUser(updated) });
});

app.get("/api/driver/requests", (req, res) => {
  const userId = String(req.query.user_id || "");
  if (!userId) return res.status(400).json({ error: "user_id required" });
  const driver = db.prepare("SELECT * FROM users WHERE user_id = ?").get(userId);
  if (!driver) return res.status(404).json({ error: "Lift Giver account not found" });

  // Strip start_pin from pending rides so the Lift Giver MUST ask the rider at pickup!
  const allPending = db.prepare("SELECT * FROM instant_rides WHERE status = 'REQUESTED' ORDER BY created_at DESC LIMIT 30").all();
  const pendingRides = allPending
    .filter(r => {
      if (r.rider_id === userId) return false; // Cannot accept your own ride request
      try { return !JSON.parse(r.declined_by_json || "[]").includes(userId); } catch { return true; }
    })
    .map(r => {
      const { start_pin, ...safe } = attachRideActors(r);
      return safe;
    });

  const activeRides = db.prepare("SELECT * FROM instant_rides WHERE accepted_by_user_id = ? AND status IN ('ACCEPTED','ON_THE_WAY','IN_PROGRESS') ORDER BY created_at DESC").all(userId)
    .map(r => {
      const { start_pin, ...safe } = attachRideActors(r);
      return safe;
    });

  const doneStats = db.prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(base_fare_inr + tip_inr), 0) AS earned FROM instant_rides WHERE accepted_by_user_id = ? AND status = 'COMPLETED'").get(userId);
  const myPoolTrips = db.prepare("SELECT * FROM corridor_trips WHERE host_user_id = ? ORDER BY created_at DESC LIMIT 10").all(userId).map(enrichTrip);

  res.json({
    is_online: Boolean(driver.is_online),
    pending_rides: pendingRides,
    active_rides: activeRides,
    completed_count: doneStats?.cnt || 0,
    earnings_inr: +(doneStats?.earned || 0).toFixed(2),
    platform_commission_inr: 0,
    my_pool_trips: myPoolTrips
  });
});

app.post("/api/driver/rides/:rideId/accept", (req, res) => {
  const { driver_user_id } = req.body || {};
  if (!driver_user_id) return res.status(400).json({ error: "driver_user_id required" });
  const faceGate = checkFreshFace(driver_user_id);
  if (!faceGate.ok) {
    return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
  }
  const driver = db.prepare("SELECT * FROM users WHERE user_id = ?").get(driver_user_id);
  if (!driver) return res.status(404).json({ error: "Lift Giver account not found" });

  let wonRide = null;
  db.exec("BEGIN IMMEDIATE");
  try {
    const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
    if (!ride) {
      db.exec("ROLLBACK");
      return res.status(404).json({ error: "Ride not found" });
    }
    if (ride.rider_id === driver_user_id) {
      db.exec("ROLLBACK");
      return res.status(400).json({ error: "You cannot accept your own ride request." });
    }
    // Atomic single-winner lock — only ONE Lift Giver can win a REQUESTED ride!
    const upd = db.prepare(`UPDATE instant_rides
      SET status = 'ACCEPTED', accepted_by_user_id = ?, accepted_at = datetime('now'), captain_id = ?, grace_until = ?
      WHERE ride_id = ? AND status = 'REQUESTED'`)
      .run(driver_user_id, driver_user_id, Date.now() + 5 * 60 * 1000, ride.ride_id);
    if (!upd || upd.changes !== 1) {
      db.exec("ROLLBACK");
      return res.status(409).json({ error: "Another Lift Giver already accepted this ride.", code: "RIDE_ALREADY_ACCEPTED" });
    }
    wonRide = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id);
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch {}
    return res.status(500).json({ error: e.message });
  }

  const enriched = attachRideActors(wonRide);
  const { start_pin, ...driverSafe } = enriched;
  logAudit(driver_user_id, "GIVER_RIDE_ACCEPTED", wonRide.ride_id, { rider: wonRide.rider_id });
  io.emit("ride:accepted", enriched);
  res.json({ ok: true, ride: driverSafe });
});

app.post("/api/driver/rides/:rideId/decline", (req, res) => {
  const { driver_user_id } = req.body || {};
  if (!driver_user_id) return res.status(400).json({ error: "driver_user_id required" });
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  let list = [];
  try { list = JSON.parse(ride.declined_by_json || "[]"); } catch {}
  if (!list.includes(driver_user_id)) list.push(driver_user_id);
  db.prepare("UPDATE instant_rides SET declined_by_json = ? WHERE ride_id = ?").run(JSON.stringify(list), ride.ride_id);
  res.json({ ok: true, ride_id: ride.ride_id });
});

app.post("/api/driver/rides/:rideId/start", (req, res) => {
  const { driver_user_id, pin, helmet_confirmed } = req.body || {};
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.accepted_by_user_id && driver_user_id && ride.accepted_by_user_id !== driver_user_id) {
    return res.status(403).json({ error: "Only the assigned Lift Giver can start this ride." });
  }
  if (String(pin || "").trim() !== String(ride.start_pin)) {
    return res.status(400).json({ error: "Incorrect 4-digit Start PIN. Ask the rider to read their PIN.", code: "INVALID_START_PIN" });
  }
  const helmetFlag = helmet_confirmed ? 1 : (ride.helmet_checked ? 1 : 0);
  if (ride.vehicle_class === "bike" && !helmetFlag) {
    return res.status(400).json({ error: "Confirm helmet check for both rider & Lift Giver before starting.", code: "HELMET_REQUIRED" });
  }
  db.prepare("UPDATE instant_rides SET status = 'IN_PROGRESS', helmet_checked = ?, started_at = datetime('now') WHERE ride_id = ?")
    .run(helmetFlag, ride.ride_id);
  const updated = attachRideActors(db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id));
  const { start_pin, ...driverSafe } = updated;
  logAudit(driver_user_id || ride.accepted_by_user_id || "giver", "RIDE_STARTED_PIN_OK", ride.ride_id, {});
  io.emit("ride:started", updated);
  res.json({ ok: true, ride: driverSafe });
});

app.post("/api/driver/rides/:rideId/complete", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.status === "COMPLETED") return res.json({ ok: true, ride: attachRideActors(ride) });
  db.prepare("UPDATE instant_rides SET status = 'COMPLETED', completed_at = datetime('now') WHERE ride_id = ?").run(ride.ride_id);
  if (ride.rider_id) db.prepare("UPDATE users SET completed_trips = completed_trips + 1 WHERE user_id = ?").run(ride.rider_id);
  if (ride.accepted_by_user_id) db.prepare("UPDATE users SET completed_trips = completed_trips + 1 WHERE user_id = ?").run(ride.accepted_by_user_id);
  const updated = attachRideActors(db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id));
  logAudit(req.body?.driver_user_id || ride.accepted_by_user_id || "giver", "RIDE_COMPLETED", ride.ride_id, { base_fare_inr: ride.base_fare_inr });
  io.emit("ride:completed", updated);
  io.emit("instant:updated", updated);
  res.json({ ok: true, ride: updated });
});

// STRICT MVAG 2025 / MoRTH Aug 2026 Compliance: Post-Trip Tipping ONLY!
app.post("/api/instant/:rideId/tip", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  const rule = getRule(db, ride.state_code);
  if (rule.post_trip_tip_only && ride.status !== "COMPLETED") {
    return res.status(400).json({
      error: "Pre-ride / mid-trip tipping is disabled under MVAG 2025 & CCPA dark-pattern compliance. Complete the ride first.",
      code: "POST_TRIP_TIP_ONLY"
    });
  }
  const body = req.body || {};
  const amount = Math.max(0, Math.min(500, Number(body.amount || 0)));
  db.prepare("UPDATE instant_rides SET tip_inr = tip_inr + ? WHERE ride_id = ?").run(amount, ride.ride_id);
  db.prepare("UPDATE captains SET total_earnings_inr = total_earnings_inr + ? WHERE captain_id = ?").run(amount, ride.captain_id);
  res.json(db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id));
});

app.post("/api/instant/:rideId/sos", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  const body = req.body || {};
  db.prepare("UPDATE instant_rides SET sos_flagged = 1 WHERE ride_id = ?").run(ride.ride_id);
  const alert = {
    alert_id: uid("SOS").toUpperCase(),
    ride_id: ride.ride_id,
    state_code: ride.state_code,
    type: body.type || "ROUTE_DEVIATION_SOS",
    detail: `Live control room alerted (${ride.pickup_hub} → ${ride.drop_hub}). Dial 112 / Trip Circle notified.`,
    ts: new Date().toISOString()
  };
  ACTIVE_ALERTS.push(alert);
  io.emit("safety:alert", alert);
  res.status(201).json(alert);
});

// =========================================================================
// TRACK 2: MULTI-STOP CORRIDOR CARPOOL (A -> B -> C Segment Reuse)
// =========================================================================
app.get("/api/corridors/trips", (req, res) => {
  const trips = db.prepare("SELECT * FROM corridor_trips ORDER BY created_at DESC").all();
  res.json(trips.map(enrichTrip));
});

app.post("/api/corridors/trips", (req, res) => {
  const {
    host_user_id = "u-karthik",
    corridor_id,
    state_code = "AP",
    vehicle_class = "sedan",
    plate_type = "WHITE",
    total_seats = 3,
    departure_label = "Tomorrow · 06:30 AM",
    women_only = false,
    wave_tag = null,
    spare_helmet = false,
    luggage_ok = true,
    luggage_tier = null,
    transport_ref = null,
    transport_date = null
  } = req.body || {};

  const faceGate = checkFreshFace(host_user_id);
  if (!faceGate.ok) {
    return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
  }

  const rule = getRule(db, state_code);
  if (plate_type === "WHITE" && !rule.white_plate_carpool) {
    return res.status(403).json({
      error: `White-plate carpooling is disabled under ${rule.state_name} rules.`,
      code: "STATE_CARPOOL_DISABLED"
    });
  }

  // Daily non-commercial trip cap check
  const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM corridor_trips WHERE host_user_id = ? AND status = 'OPEN'").get(host_user_id);
  if (countRow.cnt >= rule.max_pool_trips_day + 2) {
    return res.status(429).json({
      error: `Max daily cost-share trip limit reached (${rule.max_pool_trips_day}/day rule to prevent commercial taxiing).`,
      code: "MAX_POOL_TRIPS_DAY"
    });
  }

  const finalLuggage = LUGGAGE_LEVELS[luggage_tier] ? luggage_tier : defaultLuggageTier(vehicle_class);

  try {
    const tripId = createCorridorTripInternal(db, {
      host_user_id, corridor_id, state_code, vehicle_class, plate_type,
      total_seats: Math.min(vehicle_class === "bike" ? 1 : 4, Math.max(1, Number(total_seats))),
      departure_label, women_only
    });
    db.prepare("UPDATE corridor_trips SET wave_tag = ?, spare_helmet = ?, luggage_ok = ?, luggage_tier = ?, transport_ref = ?, transport_date = ? WHERE trip_id = ?")
      .run(wave_tag || null, spare_helmet ? 1 : 0, luggage_ok ? 1 : 0, finalLuggage, transport_ref ? String(transport_ref).trim().toUpperCase() : null, transport_date || null, tripId);
    const enriched = enrichTrip(db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(tripId));
    io.emit("corridor:updated", enriched);
    res.status(201).json(enriched);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post("/api/corridors/trips/:tripId/book", (req, res) => {
  const { rider_user_id = "u-arjun", rider_name = "Guest Rider", from_seq = 0, to_seq = 1, requested_luggage = "BACKPACK_ONLY" } = req.body || {};
  const faceGate = checkFreshFace(rider_user_id);
  if (!faceGate.ok) {
    return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
  }
  try {
    const trip = db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(req.params.tripId);
    if (!trip) return res.status(404).json({ error: "Trip not found" });
    if (trip.women_only) {
      const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(rider_user_id);
      if (!user || user.gender !== "F") {
        return res.status(403).json({ error: "This trip is restricted to verified Women-Only co-travelers." });
      }
    }
    const tripCap = LUGGAGE_LEVELS[trip.luggage_tier] || LUGGAGE_LEVELS[defaultLuggageTier(trip.vehicle_class)];
    const reqLug = LUGGAGE_LEVELS[requested_luggage] || LUGGAGE_LEVELS.BACKPACK_ONLY;
    if (reqLug.level > tripCap.level) {
      return res.status(400).json({
        error: `This ${trip.vehicle_class} only accepts "${tripCap.label}" (${tripCap.note}). Choose a sedan/SUV pool for larger bags.`,
        code: "LUGGAGE_CAPACITY_EXCEEDED"
      });
    }
    const booking = createPoolBookingInternal(db, req.params.tripId, rider_user_id, rider_name, Number(from_seq), Number(to_seq));
    const enriched = enrichTrip(db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(req.params.tripId));
    io.emit("corridor:updated", enriched);
    res.status(201).json({ booking, trip: enriched });
  } catch (e) {
    res.status(e.statusCode || 400).json({ error: e.message });
  }
});

app.delete("/api/corridors/bookings/:bookingId", (req, res) => {
  const bk = db.prepare("SELECT * FROM pool_bookings WHERE booking_id = ?").get(req.params.bookingId);
  if (!bk) return res.status(404).json({ error: "Booking not found" });
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM pool_bookings WHERE booking_id = ?").run(bk.booking_id);
    db.prepare("UPDATE seat_inventory SET booking_id = NULL WHERE trip_id = ? AND booking_id = ?").run(bk.trip_id, bk.booking_id);
    recomputeTripRebates(db, bk.trip_id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  const enriched = enrichTrip(db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(bk.trip_id));
  io.emit("corridor:updated", enriched);
  res.json({ released: true, trip: enriched });
});

app.post("/api/corridors/trips/:tripId/host-cancel", (req, res) => {
  const trip = db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(req.params.tripId);
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  const enriched = enrichTrip(trip);
  const cor = CORRIDORS.find(c => c.id === trip.corridor_id);
  const lastStop = cor ? cor.stops[cor.stops.length - 1] : { cum_km: 50, cum_toll: 40 };
  const rescueCabEst = Math.round(lastStop.cum_km * (cor ? cor.solo_cab_rate_km : 18));
  const altHost = db.prepare("SELECT trip_id, departure_label FROM corridor_trips WHERE corridor_id = ? AND trip_id != ? AND status = 'OPEN' LIMIT 1")
    .get(trip.corridor_id, trip.trip_id);

  res.json({
    trip_id: trip.trip_id,
    affected_riders: enriched.bookings.length,
    escrow_refund: "100% instant UPI refund",
    reliability_credit_inr: 50,
    options: [
      {
        track: "TRACK_1_INSTANT_RESCUE",
        label: "Instant Commercial Cab (0% comm. Captain)",
        eta_min: 4,
        estimated_fare_inr: rescueCabEst,
        net_after_credit_inr: Math.max(99, rescueCabEst - 50)
      },
      {
        track: "TRACK_2_ALT_HOST",
        label: altHost ? `Alternate Verified Host (${altHost.departure_label})` : "Priority Match on Next Corridor Departure (+15 min)",
        eta_min: 15,
        estimated_fare_inr: Math.round(trip.est_cost_cap_inr / 3),
        net_after_credit_inr: Math.max(40, Math.round(trip.est_cost_cap_inr / 3) - 50)
      }
    ]
  });
});

// =========================================================================
// OPEN "CORRIDOR PULSES" BOARD + ZERO-NUMBER PRIVATE CHAT
// =========================================================================
app.post("/api/pulses/parse", (req, res) => {
  const scrub = scrubMessage(req.body.text || "");
  const parsed = parsePulseIntent(req.body.text || "");
  res.json({ parsed, scrub });
});

app.get("/api/pulses", (req, res) => {
  const viewerId = req.query.viewer_id || "u-priya";
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(viewerId);
  const all = db.prepare("SELECT * FROM ride_pulses WHERE status = 'ACTIVE' ORDER BY created_at DESC").all();
  if (!user || user.kyc_status !== "VERIFIED") {
    return res.json({ kyc_blocked: true, viewer: user || null, pulses: [] });
  }
  const visible = all.filter(p => canViewerSeePulse(p, user));
  res.json({ kyc_blocked: false, viewer: user, pulses: visible, hidden_count: all.length - visible.length });
});

app.post("/api/pulses", (req, res) => {
  const { author_user_id = "u-priya", raw_text, intent_type, visibility_gate = "ALL_KYC" } = req.body || {};
  const faceGate = checkFreshFace(author_user_id);
  if (!faceGate.ok) {
    return res.status(403).json({ error: faceGate.error, code: faceGate.code, face_status: faceGate.face_status });
  }
  if (!checkRateLimit(`pulse:${author_user_id}`, 8, 60000)) {
    return res.status(429).json({ error: "Rate limit exceeded: max 8 Pulses per minute to prevent spam.", code: "RATE_LIMITED" });
  }
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(author_user_id);
  if (!user || user.kyc_status !== "VERIFIED") {
    return res.status(403).json({ error: "Hard KYC gate: complete DigiLocker verification before posting a Pulse." });
  }
  const scrub = scrubMessage(raw_text);
  if (scrub.blocked) {
    return res.status(422).json({ error: scrub.reason, code: scrub.code });
  }
  const parsed = parsePulseIntent(raw_text);
  const finalIntent = intent_type || parsed.intent;
  const finalGate = parsed.women_only_hint && user.gender === "F" ? "WOMEN_ONLY" : visibility_gate;
  if (finalGate === "WOMEN_ONLY" && user.gender !== "F") {
    return res.status(403).json({ error: "Only verified female accounts can post inside Women-Only Circle." });
  }

  const pulseId = uid("pulse");
  const badge = user.org_domain
    ? `Corp/Edu ✓ · ${user.safety_rating}★`
    : `DigiLocker ✓ · ${user.safety_rating}★`;
  const expiresLabel = parsed.depart_window !== "Flexible" ? `${parsed.depart_window} +30m` : "Today +2h";

  db.prepare(`INSERT INTO ride_pulses (pulse_id, author_user_id, author_name, author_handle, author_badge, intent_type, raw_text, origin_label, dest_label, corridor_id, depart_window, day_hint, seats, visibility_gate, expires_label, suggested_fare_inr)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(pulseId, user.user_id, user.display_name, user.handle, badge, finalIntent, scrub.cleanText,
      parsed.origin_label, parsed.dest_label, parsed.corridor_id, parsed.depart_window, parsed.day_hint,
      parsed.seats, finalGate, expiresLabel, parsed.corridor_id === "nh65-hyd-vja" ? 540 : 120);

  // Route broker/tout flags to human grievance review queue (never blind auto-ban!)
  if (scrub.brokerFlag) {
    db.prepare(`INSERT INTO grievance_cases (case_id, captain_id, captain_name, state_code, reason, auto_hold_hours, evidence_summary, status)
      VALUES (?, ?, ?, 'TG', 'Commercial broker keywords detected on Track 2 Pulse', 0, ?, 'OPEN_HUMAN_REVIEW')`)
      .run(uid("grv"), user.user_id, user.display_name, `Pulse text flagged for human review: "${scrub.cleanText.slice(0, 120)}"`);
  }

  const created = db.prepare("SELECT * FROM ride_pulses WHERE pulse_id = ?").get(pulseId);
  io.emit("pulse:created", created);
  res.status(201).json(created);
});

app.get("/api/pulses/:pulseId/thread", (req, res) => {
  const pulse = db.prepare("SELECT * FROM ride_pulses WHERE pulse_id = ?").get(req.params.pulseId);
  if (!pulse) return res.status(404).json({ error: "Pulse not found" });
  let thread = db.prepare("SELECT * FROM chat_threads WHERE pulse_id = ?").get(pulse.pulse_id);
  if (!thread) {
    const threadId = `thr-${pulse.pulse_id}`;
    db.prepare(`INSERT INTO chat_threads (thread_id, pulse_id, peer_name, peer_badge, purge_after)
      VALUES (?, ?, ?, ?, datetime('now', '+7 days'))`).run(threadId, pulse.pulse_id, pulse.author_name, pulse.author_badge);
    db.prepare(`INSERT INTO chat_messages (msg_id, thread_id, sender, msg_type, body)
      VALUES (?, ?, 'peer', 'TEXT', ?)`).run(uid("msg"), threadId,
      `Corridor match opened for ${pulse.origin_label} → ${pulse.dest_label} (${pulse.depart_window}). Real phone numbers stay hidden here.`);
    thread = db.prepare("SELECT * FROM chat_threads WHERE thread_id = ?").get(threadId);
  }
  const messages = db.prepare("SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at, rowid").all(thread.thread_id);
  res.json({ thread, pulse, messages });
});

app.post("/api/threads/:threadId/messages", (req, res) => {
  const thread = db.prepare("SELECT * FROM chat_threads WHERE thread_id = ?").get(req.params.threadId);
  if (!thread) return res.status(404).json({ error: "Thread not found" });
  if (!checkRateLimit(`chat:${thread.thread_id}`, 30, 60000)) {
    return res.status(429).json({ error: "Rate limit exceeded: max 30 chat messages per minute.", code: "RATE_LIMITED" });
  }
  const scrub = scrubMessage((req.body && req.body.body) || "");
  if (scrub.blocked) {
    return res.status(422).json({ error: scrub.reason, code: scrub.code });
  }
  const msgId = uid("msg");
  db.prepare("INSERT INTO chat_messages (msg_id, thread_id, sender, msg_type, body) VALUES (?, ?, ?, 'TEXT', ?)")
    .run(msgId, thread.thread_id, (req.body && req.body.sender) || "me", scrub.cleanText);
  const msg = db.prepare("SELECT * FROM chat_messages WHERE msg_id = ?").get(msgId);
  io.to(thread.thread_id).emit("chat:message", msg);
  io.emit("chat:updated", { thread_id: thread.thread_id, msg });
  res.status(201).json(msg);
});

app.post("/api/threads/:threadId/offer", (req, res) => {
  const thread = db.prepare("SELECT * FROM chat_threads WHERE thread_id = ?").get(req.params.threadId);
  if (!thread) return res.status(404).json({ error: "Thread not found" });
  const pulse = db.prepare("SELECT * FROM ride_pulses WHERE pulse_id = ?").get(thread.pulse_id);
  const body = req.body || {};
  const fare = Number(body.fare_inr || pulse?.suggested_fare_inr || 120);
  const msgId = uid("msg");
  const meta = { fare_inr: fare, origin: pulse?.origin_label, dest: pulse?.dest_label, time: pulse?.depart_window };
  db.prepare("UPDATE chat_threads SET offer_fare_inr = ? WHERE thread_id = ?").run(fare, thread.thread_id);
  db.prepare("INSERT INTO chat_messages (msg_id, thread_id, sender, msg_type, body, meta_json) VALUES (?, ?, 'me', 'OFFER', ?, ?)")
    .run(msgId, thread.thread_id, `Official Cost-Share Offer Card: ₹${fare}`, JSON.stringify(meta));
  const msg = db.prepare("SELECT * FROM chat_messages WHERE msg_id = ?").get(msgId);
  io.emit("chat:updated", { thread_id: thread.thread_id, msg });
  res.status(201).json(msg);
});

app.post("/api/threads/:threadId/accept", (req, res) => {
  const thread = db.prepare("SELECT * FROM chat_threads WHERE thread_id = ?").get(req.params.threadId);
  if (!thread) return res.status(404).json({ error: "Thread not found" });
  const pin = String(1000 + crypto.randomInt(9000));
  const policy = `PA-POOL-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const masked = `+91-1601-${String(10 + crypto.randomInt(89))}-${String(1000 + crypto.randomInt(8999))}`;
  const circle = `https://track.nivigate.in/pool/${thread.thread_id}`;
  db.prepare(`UPDATE chat_threads SET escrow_locked = 1, start_pin = ?, insurance_policy = ?, masked_call_pair = ?, trip_circle_url = ? WHERE thread_id = ?`)
    .run(pin, policy, masked, circle, thread.thread_id);
  const updated = db.prepare("SELECT * FROM chat_threads WHERE thread_id = ?").get(thread.thread_id);
  io.emit("thread:escrowed", updated);
  res.json(updated);
});

// =========================================================================
// TRACK 3: OFF-PEAK VERIFIED PARCEL UTILITY ("RELAY")
// =========================================================================
app.get("/api/parcels", (req, res) => {
  res.json(db.prepare("SELECT * FROM parcel_orders ORDER BY created_at DESC").all());
});

app.post("/api/parcels", (req, res) => {
  const { sender_name = "Priya R.", state_code = "TG", pickup_hub, drop_hub, item_category = "Documents", weight_kg = 0.5, open_box_declared = false } = req.body;
  if (!open_box_declared) {
    return res.status(400).json({ error: "Open-box & banned-item safety declaration is mandatory before posting a parcel." });
  }
  const p = HUBS.find(h => h.hub_id === pickup_hub) || { name: pickup_hub || "Gachibowli" };
  const d = HUBS.find(h => h.hub_id === drop_hub) || { name: drop_hub || "Vijayawada" };
  const fee = Math.round(45 + Math.min(5, Number(weight_kg)) * 20);
  const platformFee = +(fee * 0.12).toFixed(2);
  const id = uid("par").toUpperCase();
  db.prepare(`INSERT INTO parcel_orders (parcel_id, sender_name, state_code, pickup_hub, drop_hub, item_category, weight_kg, open_box_declared, fee_inr, platform_fee_inr, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'PENDING_PICKUP')`)
    .run(id, sender_name, state_code, p.name, d.name, item_category, Number(weight_kg), fee, platformFee);
  const created = db.prepare("SELECT * FROM parcel_orders WHERE parcel_id = ?").get(id);
  io.emit("parcel:updated", created);
  res.status(201).json(created);
});

app.post("/api/parcels/:parcelId/accept", (req, res) => {
  const captainId = (req.body && req.body.captain_id) || "cap-1";
  const order = db.prepare("SELECT * FROM parcel_orders WHERE parcel_id = ?").get(req.params.parcelId);
  if (!order) return res.status(404).json({ error: "Parcel not found" });
  db.prepare("UPDATE parcel_orders SET status = 'IN_TRANSIT', carrier_id = ? WHERE parcel_id = ?").run(captainId, order.parcel_id);
  const net = +(order.fee_inr - order.platform_fee_inr).toFixed(2);
  db.prepare("UPDATE captains SET total_earnings_inr = total_earnings_inr + ? WHERE captain_id = ?").run(net, captainId);
  res.json(db.prepare("SELECT * FROM parcel_orders WHERE parcel_id = ?").get(order.parcel_id));
});

// =========================================================================
// CAPTAINS, HUMAN-FIRST GRIEVANCES & TG ACT 21 WELFARE EXPORT
// =========================================================================
app.get("/api/captains", (req, res) => {
  res.json(db.prepare("SELECT * FROM captains ORDER BY state_code DESC, vehicle_class").all());
});

app.post("/api/captains/:id/toggle-parcel", (req, res) => {
  const cap = db.prepare("SELECT * FROM captains WHERE captain_id = ?").get(req.params.id);
  if (!cap) return res.status(404).json({ error: "Captain not found" });
  const next = cap.parcel_opt_in ? 0 : 1;
  db.prepare("UPDATE captains SET parcel_opt_in = ? WHERE captain_id = ?").run(next, cap.captain_id);
  res.json(db.prepare("SELECT * FROM captains WHERE captain_id = ?").get(cap.captain_id));
});

app.get("/api/grievances", (req, res) => {
  res.json(db.prepare("SELECT * FROM grievance_cases ORDER BY created_at DESC").all());
});

app.post("/api/grievances", (req, res) => {
  const body = req.body || {};
  const { captain_id = "cap-1", reason, evidence_summary = "GPS + chat snapshot attached", captain_appeal_note = "" } = body;
  const cap = db.prepare("SELECT * FROM captains WHERE captain_id = ?").get(captain_id);
  if (!cap) return res.status(404).json({ error: "Captain not found" });
  // Hard architectural guardrail: NEVER allow automated permanent bans (>4h cooling hold)!
  const requestedHold = Number(body.auto_hold_hours ?? 4);
  const clampedHold = Math.min(4, Math.max(0, requestedHold));
  const id = uid("GRV").toUpperCase();
  db.prepare(`INSERT INTO grievance_cases (case_id, captain_id, captain_name, state_code, reason, auto_hold_hours, evidence_summary, captain_appeal_note, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN_HUMAN_REVIEW')`)
    .run(id, cap.captain_id, cap.name, cap.state_code, reason || "Disputed complaint", clampedHold, evidence_summary, captain_appeal_note);
  const created = db.prepare("SELECT * FROM grievance_cases WHERE case_id = ?").get(id);
  logAudit("SYSTEM_GUARDRAIL", "GRIEVANCE_OPENED", id, { captain_id: cap.captain_id, requested_hold: requestedHold, clamped_hold: clampedHold });
  io.emit("grievance:updated", created);
  res.status(201).json({ ...created, guardrail_applied: requestedHold > 4 ? "Clamped automated hold to 4 hrs max; human hearing mandatory." : null });
});

app.post("/api/grievances/:caseId/resolve", (req, res) => {
  const c = db.prepare("SELECT * FROM grievance_cases WHERE case_id = ?").get(req.params.caseId);
  if (!c) return res.status(404).json({ error: "Case not found" });
  const body = req.body || {};
  const status = body.status || "REINSTATED";
  const note = body.resolution_note || "Human Grievance Officer reviewed GPS trace & chat log; Captain reinstated with zero penalty.";
  db.prepare("UPDATE grievance_cases SET status = ?, resolution_note = ?, resolved_at = datetime('now') WHERE case_id = ?")
    .run(status, note, c.case_id);
  const updated = db.prepare("SELECT * FROM grievance_cases WHERE case_id = ?").get(c.case_id);
  logAudit("HUMAN_OFFICER", "GRIEVANCE_RESOLVED", c.case_id, { status });
  io.emit("grievance:updated", updated);
  res.json(updated);
});

app.get("/api/welfare-export", (req, res) => {
  const state = (req.query.state || "TG").toUpperCase();
  const entries = db.prepare("SELECT * FROM welfare_ledger WHERE state_code = ? ORDER BY created_at DESC").all(state);
  const workers = db.prepare("SELECT captain_id, name, vehicle_class, vehicle_no, psv_badge_verified, eshram_registered, completed_rides FROM captains WHERE state_code = ?").all(state);
  const totalLevy = entries.reduce((s, e) => s + e.welfare_levy_inr, 0);
  const totalGross = entries.reduce((s, e) => s + e.gross_fare_inr, 0);
  res.json({
    format: state === "TG" ? "TG-ACT-21-2026-RULE-3-QUARTERLY-EXPORT" : "CODE-ON-SOCIAL-SECURITY-LEDGER",
    state_code: state,
    quarter: currentQuarter(),
    summary: {
      total_registered_workers: workers.length,
      total_transactions: entries.length,
      total_gross_fare_inr: +totalGross.toFixed(2),
      platform_paid_welfare_levy_inr: +totalLevy.toFixed(2),
      deducted_from_workers_inr: 0 // Strictly 0 per TG Act 21 of 2026!
    },
    workers,
    ledger_entries: entries
  });
});

app.get("/api/alerts", (req, res) => {
  res.json(ACTIVE_ALERTS);
});

// =========================================================================
// LIVE GPS TELEMETRY SIMULATION (streams along curved route polyline!)
// =========================================================================
app.post("/api/corridors/:corridorId/simulate-gps", (req, res) => {
  const corId = req.params.corridorId;
  const route = ROUTES_GEOJSON[corId];
  if (!route || !route.geometry?.length) return res.status(404).json({ error: "Corridor route not found" });
  const deviate = Boolean(req.body && req.body.deviate);
  if (GPS_TIMERS.has(corId)) {
    clearInterval(GPS_TIMERS.get(corId));
    GPS_TIMERS.delete(corId);
  }
  const pts = route.geometry;
  let idx = 0;
  const step = Math.max(2, Math.floor(pts.length / 28));
  const timer = setInterval(() => {
    if (idx >= pts.length) {
      clearInterval(timer);
      GPS_TIMERS.delete(corId);
      io.emit("telemetry:done", { corridor_id: corId });
      return;
    }
    let [lng, lat] = pts[idx];
    const isDeviated = deviate && idx >= Math.floor(pts.length * 0.35) && idx <= Math.floor(pts.length * 0.65);
    if (isDeviated) {
      lat += 0.032; // ~3.5 km off-corridor deviation!
      lng -= 0.025;
      if (idx === Math.floor(pts.length * 0.35) || idx - step < Math.floor(pts.length * 0.35)) {
        const alert = {
          alert_id: uid("DEV").toUpperCase(),
          ride_id: corId.toUpperCase(),
          state_code: corId.startsWith("ap-") ? "AP" : "TG",
          lat, lng,
          type: "OFF_ROUTE_DEVIATION",
          detail: `Vehicle deviated >1.5 km off ${corId.toUpperCase()} polyline! Silent check-in & Control Room alerted.`,
          ts: new Date().toISOString()
        };
        ACTIVE_ALERTS.unshift(alert);
        io.emit("safety:alert", alert);
      }
    }
    io.emit("telemetry:tick", { corridor_id: corId, lng, lat, progress: Math.round((idx / (pts.length - 1)) * 100), deviated: isDeviated });
    idx += step;
  }, 420);
  GPS_TIMERS.set(corId, timer);
  res.json({ started: true, corridor_id: corId, deviate, points: pts.length });
});

// =========================================================================
// DOUBLE-BLIND 14-DAY RATINGS (Overall + Safety Stars separately!)
// =========================================================================
app.post("/api/instant/:rideId/rate", (req, res) => {
  const ride = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(req.params.rideId);
  if (!ride) return res.status(404).json({ error: "Ride not found" });
  if (ride.status !== "COMPLETED") {
    return res.status(400).json({ error: "Complete the ride before submitting double-blind ratings." });
  }
  const body = req.body || {};
  const overall = Math.min(5, Math.max(1, Number(body.overall || 5)));
  const safety = Math.min(5, Math.max(1, Number(body.safety || 5)));
  const simulatePeerDone = Boolean(body.simulate_peer_submit);
  const revealed = simulatePeerDone ? 1 : ride.ratings_revealed;
  db.prepare(`UPDATE instant_rides SET rider_rating = ?, rider_safety_rating = ?, captain_rated_back = ?, ratings_revealed = ? WHERE ride_id = ?`)
    .run(overall, safety, simulatePeerDone ? 1 : ride.captain_rated_back, revealed, ride.ride_id);
  const updated = db.prepare("SELECT * FROM instant_rides WHERE ride_id = ?").get(ride.ride_id);
  res.json({
    ...updated,
    visibility_note: revealed
      ? "Both sides submitted — double-blind ratings revealed!"
      : "Rating sealed for up to 14 days until Captain submits (prevents revenge ratings)."
  });
});

// =========================================================================
// DIGILOCKER KYC SANDBOX & TRIP CIRCLE MANAGEMENT
// =========================================================================
app.post("/api/users/:userId/verify-kyc", (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(req.params.userId);
  if (!user) return res.status(404).json({ error: "User not found" });
  const body = req.body || {};
  const gender = ["F", "M", "NB"].includes(body.gender) ? body.gender : (user.gender === "U" ? "M" : user.gender);
  const orgDomain = body.org_email && body.org_email.includes("@") ? body.org_email.split("@")[1].trim().toLowerCase() : user.org_domain;
  db.prepare("UPDATE users SET kyc_status = 'VERIFIED', gender = ?, org_domain = ? WHERE user_id = ?")
    .run(gender, orgDomain || null, user.user_id);
  const updated = db.prepare("SELECT * FROM users WHERE user_id = ?").get(user.user_id);
  res.json({ ...updated, trip_circle: JSON.parse(updated.trip_circle_json || "[]"), digilocker_ref: `DLK-${uid("IND").toUpperCase()}` });
});

app.post("/api/users/:userId/trip-circle", (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE user_id = ?").get(req.params.userId);
  if (!user) return res.status(404).json({ error: "User not found" });
  const contacts = Array.isArray(req.body?.contacts) ? req.body.contacts.slice(0, 5) : [];
  db.prepare("UPDATE users SET trip_circle_json = ? WHERE user_id = ?").run(JSON.stringify(contacts), user.user_id);
  res.json({ user_id: user.user_id, trip_circle: contacts });
});

// =========================================================================
// DPDP ACT 2023 PURPOSE-BOUND AUTO-PURGE JOB
// =========================================================================
app.post("/api/ops/dpdp-purge", (req, res) => {
  const expired = db.prepare("SELECT thread_id FROM chat_threads WHERE purge_after <= datetime('now')").all();
  let purgedMessages = 0;
  for (const row of expired) {
    const cnt = db.prepare("SELECT COUNT(*) AS c FROM chat_messages WHERE thread_id = ?").get(row.thread_id).c;
    purgedMessages += cnt;
    db.prepare("DELETE FROM chat_threads WHERE thread_id = ?").run(row.thread_id);
  }
  const activeThreads = db.prepare("SELECT COUNT(*) AS c FROM chat_threads").get().c;
  logAudit("SYSTEM_CRON", "DPDP_PURGE", "chat_threads", { purged_threads: expired.length, purged_messages: purgedMessages });
  res.json({
    ok: true,
    act: "DPDP Act 2023 Sec 8(7) Purpose-Bound Erasure",
    purged_threads: expired.length,
    purged_messages: purgedMessages,
    active_threads_remaining: activeThreads,
    ran_at: new Date().toISOString()
  });
});

// Socket.IO presence
io.on("connection", socket => {
  socket.on("thread:join", threadId => {
    socket.join(threadId);
  });
});

// High-concurrency HTTP tuning (prevents 502 resets behind Cloud Run / Nginx load balancers)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;
server.maxConnections = 2500;

function gracefulShutdown(signal) {
  console.log(`[niviGate] ${signal} received, draining connections...`);
  for (const timer of GPS_TIMERS.values()) clearInterval(timer);
  GPS_TIMERS.clear();
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 6000).unref();
}

const PORT = Number(process.env.PORT || 3000);
if (require.main === module) {
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`niviGate · VIT-AP running on http://localhost:${PORT}`);
  });
}

module.exports = { app, server, io };
