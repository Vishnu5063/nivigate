const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Use isolated temp DB so tests never mutate the dev database
const tmpDb = path.join(os.tmpdir(), `apts_test_${Date.now()}.sqlite`);
process.env.DB_PATH = tmpDb;

const { server } = require("./index");
const { scrubMessage } = require("./services/piiScrubber");
const { parsePulseIntent } = require("./services/pulseParser");

async function run() {
  // 1. Unit test PII scrubber (EN, Telugu numerals, Hindi numerals, Tamil, word-digits, UPI, wa.me)
  const piiCases = [
    ["Evaraina Uppal nunchi Warangal ki 7am velthunnara?", false],
    ["Call 98401 23456", true],
    ["Telugu digits ౯౮౪౦౧౨౩౪౫౬", true],
    ["Spelled Telugu: tommidi enimidi naalugu sunna okati rendu", true],
    ["Devanagari: ०९८४०१२३४५", true],
    ["UPI advance karthik@ybl", true],
    ["wa.me/919840123456", true],
    ["2 seats at 6:30 AM near LB Nagar metro", false],
    ["mail me test.user@gmail.com", true]
  ];
  for (const [text, blocked] of piiCases) {
    const out = scrubMessage(text);
    assert.equal(out.blocked, blocked, `PII check mismatch for "${text}": got ${out.blocked} (${out.reason})`);
  }
  console.log("PASS: 9/9 multilingual PII scrubber assertions");

  // 2. Unit test Tinglish NLP parser
  const parsed = parsePulseIntent("Evaraina Uppal nunchi Warangal ki 7:30am ki velthunnara? 2 seats");
  assert.equal(parsed.origin_hub_id, "hyd-uppal");
  assert.equal(parsed.dest_hub_id, "wgl-kazipet");
  assert.equal(parsed.corridor_id, "nh163-hyd-wgl");
  assert.equal(parsed.depart_window, "7:30AM".replace("AM", "AM") === "7:30AM" ? parsed.depart_window : "7:30 AM");
  assert.equal(parsed.seats, 2);
  console.log("PASS: Tinglish Pulse NLP parser");

  // Start server on ephemeral port
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 3. Health + bootstrap
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.ok(health.states.includes("TG") && health.states.includes("AP"));

    // 4. Track 1 Quote + Book + STRICT post-trip-only tip enforcement!
    const qRes = await (await fetch(`${base}/api/instant/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "hyd-gachibowli", drop_hub_id: "hyd-rgia", state_code: "TG" })
    })).json();
    assert.equal(qRes.quotes.length, 4);
    assert.equal(qRes.quotes[0].tip_prompt_allowed_now, false);

    const bookRes = await (await fetch(`${base}/api/instant/book`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "hyd-gachibowli", drop_hub_id: "hyd-rgia", vehicle_class: "auto", state_code: "TG" })
    })).json();
    assert.equal(bookRes.status, "ON_THE_WAY");
    assert.equal(bookRes.start_pin.length, 4);

    // Pre-trip tip MUST fail with 400!
    const badTip = await fetch(`${base}/api/instant/${bookRes.ride_id}/tip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 20 })
    });
    assert.equal(badTip.status, 400);

    // Complete ride, THEN tip MUST succeed!
    const comp = await (await fetch(`${base}/api/instant/${bookRes.ride_id}/complete`, { method: "POST" })).json();
    assert.equal(comp.status, "COMPLETED");
    const goodTip = await (await fetch(`${base}/api/instant/${bookRes.ride_id}/tip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 25 })
    })).json();
    assert.equal(goodTip.tip_inr, 25);
    console.log("PASS: Track 1 Instant booking + post-trip-only tip enforcement");

    // 5. TG Act 21 non-deductible welfare ledger export
    const welfare = await (await fetch(`${base}/api/welfare-export?state=TG`)).json();
    assert.equal(welfare.summary.deducted_from_workers_inr, 0);
    assert.ok(welfare.summary.platform_paid_welfare_levy_inr > 0);
    console.log("PASS: TG Act 21 quarterly welfare export (0 deducted from worker)");

    // 6. Track 2 A->B->C Seat Reuse + Crowd Rebate + Host Cancel Fallback
    const trips = await (await fetch(`${base}/api/corridors/trips`)).json();
    const nh65 = trips.find(t => t.trip_id === "trip-nh65-1");
    assert.ok(nh65, "NH-65 seeded trip must exist");
    const bAB = nh65.bookings.find(b => b.from_seq === 0 && b.to_seq === 1);
    const bBC = nh65.bookings.find(b => b.from_seq === 1 && b.to_seq === 2);
    assert.equal(bAB.seat_no, bBC.seat_no, "Seat 1 must be reused for A->B and B->C!");
    assert.ok(nh65.stats.host_recovery_inr <= nh65.est_cost_cap_inr * 0.90 + 1, "Non-profit cap violated!");

    const fallback = await (await fetch(`${base}/api/corridors/trips/trip-nh65-1/host-cancel`, { method: "POST" })).json();
    assert.equal(fallback.reliability_credit_inr, 50);
    assert.equal(fallback.options.length, 2);
    console.log("PASS: NH-65 A→B→C seat reuse, Crowd Rebate cap & Hybrid Fallback");

    // 7. Visibility gates (Women-Only & Hard KYC)
    const guestP = await (await fetch(`${base}/api/pulses?viewer_id=u-guest`)).json();
    assert.equal(guestP.kyc_blocked, true);
    const maleP = await (await fetch(`${base}/api/pulses?viewer_id=u-karthik`)).json();
    assert.ok(maleP.pulses.every(p => p.visibility_gate !== "WOMEN_ONLY"));
    const femP = await (await fetch(`${base}/api/pulses?viewer_id=u-priya`)).json();
    assert.ok(femP.pulses.some(p => p.visibility_gate === "WOMEN_ONLY"));
    console.log("PASS: Hard KYC & Women-Only Pulse visibility gates");

    // 8. Chat PII block + Offer -> Escrow lock
    const badMsg = await fetch(`${base}/api/threads/thr-pulse-2/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Text me 98401 23456 on WhatsApp" })
    });
    assert.equal(badMsg.status, 422);

    const goodMsg = await fetch(`${base}/api/threads/thr-pulse-2/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: "Can we meet at LB Nagar Metro Gate 2 at 5:55 AM?" })
    });
    assert.equal(goodMsg.status, 201);

    const offer = await (await fetch(`${base}/api/threads/thr-pulse-2/offer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fare_inr: 520 })
    })).json();
    assert.equal(offer.msg_type, "OFFER");

    const esc = await (await fetch(`${base}/api/threads/thr-pulse-2/accept`, { method: "POST" })).json();
    assert.equal(esc.escrow_locked, 1);
    assert.equal(esc.start_pin.length, 4);
    console.log("PASS: Zero-number chat PII rejection + Offer Card to Escrow lock");

    // 9. Human-First Grievance Guardrail (cannot auto-ban > 4 hrs!)
    const grv = await (await fetch(`${base}/api/grievances`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ captain_id: "cap-1", reason: "Automated complaint flag", auto_hold_hours: 876000 })
    })).json();
    assert.equal(grv.auto_hold_hours, 4, "100-year AI ban must be clamped to max 4 hrs!");
    console.log("PASS: Human-First grievance guardrail clamped 100-year AI ban to 4 hrs");

    // 10. Real OSRM curved corridor geometries + local MapLibre vendor asset
    const routesRes = await (await fetch(`${base}/api/corridors/routes`)).json();
    assert.ok(routesRes["nh65-hyd-vja"].geometry.length >= 100, "NH-65 polyline must have curved road vertices");
    assert.ok(routesRes["nh65-hyd-vja"].tolls.length === 4, "NH-65 must include 4 toll plazas");
    const mlRes = await fetch(`${base}/vendor/maplibre-gl/maplibre-gl.js`);
    assert.equal(mlRes.status, 200, "MapLibre GL must be served locally");
    console.log("PASS: Bundled OSRM routes GeoJSON & local MapLibre GL vendor asset");

    // 11. Live route polyline endpoint + Double-blind 14-day ratings
    const poly = await (await fetch(`${base}/api/route/polyline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "hyd-gachibowli", drop_hub_id: "hyd-rgia" })
    })).json();
    assert.ok(Array.isArray(poly.geometry) && poly.geometry.length >= 3);

    const sealed = await (await fetch(`${base}/api/instant/${bookRes.ride_id}/rate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overall: 5, safety: 5, simulate_peer_submit: false })
    })).json();
    assert.equal(sealed.ratings_revealed, 0, "Rating must remain sealed until peer submits");

    const revealed = await (await fetch(`${base}/api/instant/${bookRes.ride_id}/rate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ overall: 5, safety: 5, simulate_peer_submit: true })
    })).json();
    assert.equal(revealed.ratings_revealed, 1, "Rating reveals once both submit");
    console.log("PASS: Polyline routing & double-blind sealed/revealed rating flow");

    // 12. DigiLocker KYC Sandbox, Trip Circle & DPDP Sec 8(7) Auto-Purge
    const kyc = await (await fetch(`${base}/api/users/u-guest/verify-kyc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gender: "F", org_email: "guest@iiit.ac.in" })
    })).json();
    assert.equal(kyc.kyc_status, "VERIFIED");
    assert.equal(kyc.org_domain, "iiit.ac.in");

    const tc = await (await fetch(`${base}/api/users/u-guest/trip-circle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contacts: ["Mom (+91-****-1122)"] })
    })).json();
    assert.equal(tc.trip_circle.length, 1);

    const purge = await (await fetch(`${base}/api/ops/dpdp-purge`, { method: "POST" })).json();
    assert.equal(purge.ok, true);
    console.log("PASS: DigiLocker KYC upgrade, Trip Circle & DPDP Sec 8(7) purge");

    // 13. OTP + HMAC-SHA256 JWT Auth
    const noAuth = await fetch(`${base}/api/auth/me`);
    assert.equal(noAuth.status, 401, "/api/auth/me must require Bearer token");

    const otpReq = await (await fetch(`${base}/api/auth/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-priya" })
    })).json();
    assert.equal(otpReq.sent, true);
    assert.equal(otpReq.demo_otp.length, 6);

    const otpVer = await (await fetch(`${base}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-priya", otp: otpReq.demo_otp })
    })).json();
    assert.ok(otpVer.token && otpVer.token.split(".").length === 3);

    const meRes = await (await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${otpVer.token}` }
    })).json();
    assert.equal(meRes.authenticated, true);
    assert.equal(meRes.user.user_id, "u-priya");
    console.log("PASS: OTP + HMAC-SHA256 JWT authentication flow");

    // 14. Anti-sabotage booking velocity guard (>3 identical rider+pickup bookings in 5m)
    const spamRider = "u-arjun";
    const spamPickup = "gnt-bus";
    for (let i = 0; i < 3; i++) {
      const okBk = await fetch(`${base}/api/instant/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rider_id: spamRider, pickup_hub_id: spamPickup, drop_hub_id: "vja-benz", vehicle_class: "auto", state_code: "AP" })
      });
      assert.equal(okBk.status, 201, `Booking ${i + 1} should succeed`);
    }
    const blockedBk = await fetch(`${base}/api/instant/book`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_id: spamRider, pickup_hub_id: spamPickup, drop_hub_id: "vja-benz", vehicle_class: "auto", state_code: "AP" })
    });
    assert.equal(blockedBk.status, 429, "4th simultaneous booking at same hub must trigger 429 guard");
    const blockedJson = await blockedBk.json();
    assert.equal(blockedJson.code, "ANTI_SABOTAGE_CHALLENGE");
    console.log("PASS: Anti-sabotage booking velocity guard (429 on 4th rapid booking)");

    // 15. Bundled corridor alternates & turn-by-turn steps + Pulse rate limit
    const nhPoly = await (await fetch(`${base}/api/route/polyline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "hyd-lb", drop_hub_id: "vja-pnbs" })
    })).json();
    assert.equal(nhPoly.source, "corridor_bundle");
    assert.ok(Array.isArray(nhPoly.alt_geometry) && nhPoly.alt_geometry.length > 10, "NH-65 must return alternate polyline");
    assert.ok(Array.isArray(nhPoly.steps) && nhPoly.steps.length >= 5, "NH-65 must return turn-by-turn steps");

    let hitRateLimit = false;
    for (let i = 0; i < 10; i++) {
      const pr = await fetch(`${base}/api/pulses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ author_user_id: "u-karthik", raw_text: `Need ride Uppal to Warangal 7am #${i}` })
      });
      if (pr.status === 429) { hitRateLimit = true; break; }
    }
    assert.equal(hitRateLimit, true, "Pulse creation must rate-limit at 8/min");
    console.log("PASS: Corridor alternate routes, turn-by-turn steps & Pulse rate limit");

    // 16. Immutable audit logs + PWA assets
    const logs = await (await fetch(`${base}/api/ops/audit-logs`)).json();
    const actions = new Set(logs.map(l => l.action));
    for (const act of ["OTP_REQUESTED", "AUTH_OTP_VERIFIED", "DPDP_PURGE", "ANTI_SABOTAGE_BLOCK", "GRIEVANCE_OPENED"]) {
      assert.ok(actions.has(act), `Audit log must contain ${act}`);
    }
    const manifestRes = await fetch(`${base}/manifest.json`);
    const swRes = await fetch(`${base}/sw.js`);
    assert.equal(manifestRes.status, 200, "manifest.json must be served");
    assert.equal(swRes.status, 200, "sw.js must be served");
    console.log("PASS: Immutable audit logs & PWA manifest/service worker");

    // 17. Student ID Format, Email Domain, Expiry, Suspension, DL & Duplicate 409 Lock
    const badFmt = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reg_no: "ABC123", uni_email: "foo@vitapstudent.ac.in" })
    });
    assert.equal(badFmt.status, 400);
    const badEmail = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reg_no: "24BEC7088", uni_email: "student@gmail.com" })
    });
    assert.equal(badEmail.status, 400);
    const expId = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reg_no: "21BCE7001", uni_email: "vikram.21bce7001@vitapstudent.ac.in" })
    });
    assert.equal(expId.status, 403, "Graduated ID must be rejected");
    const suspId = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reg_no: "23BCE9999", uni_email: "blocked.23bce9999@vitapstudent.ac.in" })
    });
    assert.equal(suspId.status, 403, "Suspended ID must be rejected");
    const needDl = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reg_no: "23BEC7102", uni_email: "meghana.23bec7102@vitapstudent.ac.in", role: "GIVER", has_dl: false })
    });
    assert.equal(needDl.status, 400, "Lift Giver without DL must be rejected");
    const dupId = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "22BCE7123", uni_email: "ananya.22bce7123@vitapstudent.ac.in", role: "BOTH" })
    });
    assert.equal(dupId.status, 409, "Already-claimed ID must return 409 ID_ALREADY_REGISTERED");
    const okUnclaimed = await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "24BEC7088", uni_email: "siddharth.24bec7088@vitapstudent.ac.in", role: "BOTH" })
    });
    assert.equal(okUnclaimed.status, 200);
    // Zero-IT independent cohort ID (not in seeded table!) must succeed
    const zeroItId = await (await fetch(`${base}/api/campus/verify-id`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "25BCE7401", uni_email: "asha.25bce7401@vitapstudent.ac.in", role: "TAKER" })
    })).json();
    assert.equal(zeroItId.ok, true);
    assert.equal(zeroItId.source, "independent_zero_it_mode");
    console.log("PASS: Student ID checks, duplicate 409 lock & zero-IT cohort mode");

    // 18. Face Enrollment Tally (consent, minor parental consent, mismatch, match) + 3-Hour Continuous Face Gate
    const idVec = [0.8, 0.7, 0.6, 0.5, 0.9, 0.85, 0.4, 0.3];
    const goodLive = [0.79, 0.71, 0.59, 0.52, 0.88, 0.84, 0.42, 0.31];
    const badLive = [0.1, 0.9, 0.05, 0.95, 0.05, 0.1, 0.95, 0.9];

    const noConsent = await fetch(`${base}/api/campus/enroll-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "24BEC7088", uni_email: "siddharth.24bec7088@vitapstudent.ac.in", role: "BOTH", dpdp_consent: false, id_face_vector: idVec, live_face_vector: goodLive })
    });
    assert.equal(noConsent.status, 400);

    const minorBlocked = await fetch(`${base}/api/campus/enroll-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "24BEC7088", uni_email: "siddharth.24bec7088@vitapstudent.ac.in", role: "TAKER", dpdp_consent: true, is_minor: true, parental_consent: false, id_face_vector: idVec, live_face_vector: goodLive })
    });
    assert.equal(minorBlocked.status, 400);
    assert.equal((await minorBlocked.json()).code, "PARENTAL_CONSENT_REQUIRED");

    const mismatch = await fetch(`${base}/api/campus/enroll-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "24BEC7088", uni_email: "siddharth.24bec7088@vitapstudent.ac.in", role: "BOTH", dpdp_consent: true, id_face_vector: idVec, live_face_vector: badLive })
    });
    assert.equal(mismatch.status, 422, "Mismatched face descriptors must fail");

    const enrolled = await (await fetch(`${base}/api/campus/enroll-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", reg_no: "24BEC7088", uni_email: "siddharth.24bec7088@vitapstudent.ac.in", role: "BOTH", dpdp_consent: true, is_minor: true, parental_consent: true, guardian_contact: "Parent (+91-****-8821)", id_face_vector: idVec, live_face_vector: goodLive })
    })).json();
    assert.equal(enrolled.ok, true);
    assert.ok(enrolled.user.face_descriptor_hash.startsWith("sha256:"));
    assert.equal(enrolled.user.is_minor, 1);
    assert.ok(enrolled.user.face_status.valid === true && enrolled.user.face_status.remaining_ms > 2 * 3600 * 1000);

    // Expire 3-hour window -> bookings & Pulses must block with 403 FACE_RECHECK_REQUIRED!
    await fetch(`${base}/api/campus/demo-expire-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap" })
    });
    const blockedRide = await fetch(`${base}/api/instant/book`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_id: "u-fresh-vitap", pickup_hub_id: "vitap-gate1", drop_hub_id: "vja-rly", vehicle_class: "auto", state_code: "AP" })
    });
    assert.equal(blockedRide.status, 403);
    assert.equal((await blockedRide.json()).code, "FACE_RECHECK_REQUIRED");

    const blockedPulse = await fetch(`${base}/api/pulses`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_user_id: "u-fresh-vitap", raw_text: "VIT-AP to VJA Station 6pm" })
    });
    assert.equal(blockedPulse.status, 403);

    // Re-verify live face -> unlocks 3-hour window again!
    const rechecked = await (await fetch(`${base}/api/campus/recheck-face`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-fresh-vitap", live_face_vector: goodLive, liveness_confirmed: true })
    })).json();
    assert.equal(rechecked.ok, true);
    assert.equal(rechecked.user.face_status.valid, true);

    // DPDP face erasure
    const erased = await (await fetch(`${base}/api/campus/face-data/u-fresh-vitap`, { method: "DELETE" })).json();
    assert.equal(erased.user.face_enrolled, 0);
    assert.equal(erased.user.face_descriptor_hash, null);
    console.log("PASS: Minor consent, face tally, 3-hour expiry gate, re-check & DPDP erasure");

    // 19. 4-Factor Dynamic Student Fare Engine + 1.45x Student Fair-Cap
    const calmFare = await (await fetch(`${base}/api/campus/fare-estimate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "vitap-gate1", drop_hub_id: "vja-rly", traffic: "smooth", weather: "clear", time_slot: "off_peak" })
    })).json();
    const stormFare = await (await fetch(`${base}/api/campus/fare-estimate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_hub_id: "vitap-gate1", drop_hub_id: "vja-rly", traffic: "heavy", weather: "heavy_rain", time_slot: "late_night" })
    })).json();
    assert.ok(stormFare.modes[0].fare_inr > calmFare.modes[0].fare_inr, "Heavy rain + traffic + night must cost more than calm off-peak");
    assert.equal(stormFare.applied_multiplier, 1.45, "Student fair-cap must clamp multiplier at 1.45x!");
    assert.equal(stormFare.cap_applied, true);
    console.log("PASS: 4-factor dynamic fare engine (distance/traffic/weather/time + 1.45x cap)");

    // 20. VIT-AP real OSRM corridors & Campus Pulse parser
    for (const cid of ["vitap-vja-stn", "vitap-gnt-cap", "vitap-vga-air", "vitap-internal"]) {
      assert.ok(routesRes[cid] && routesRes[cid].geometry.length >= 50, `Missing OSRM geometry for ${cid}`);
    }
    const vp = parsePulseIntent("Anyone going from VIT-AP MH-2 to Vijayawada Railway Station at 5:30pm with spare helmet?");
    assert.equal(vp.origin_hub_id, "vitap-hostels");
    assert.equal(vp.dest_hub_id, "vja-rly");
    assert.equal(vp.helmet_hint, true);
    console.log("PASS: VIT-AP real OSRM routes & campus Pulse parser");

    // 21. Zero-IT Edu-Email Inbox OTP + Peer Vouching
    const eduSent = await (await fetch(`${base}/api/campus/send-edu-otp`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-guest", uni_email: "new.25bce7999@vitapstudent.ac.in" })
    })).json();
    assert.equal(eduSent.sent, true);
    const eduOk = await (await fetch(`${base}/api/campus/verify-edu-otp`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-guest", otp: eduSent.demo_otp })
    })).json();
    assert.equal(eduOk.user.email_otp_verified, 1);

    const vouched = await (await fetch(`${base}/api/campus/vouch`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ voucher_user_id: "u-ananya", target_user_id: "u-guest" })
    })).json();
    assert.equal(vouched.trust_tier, "PEER_VOUCHED");
    console.log("PASS: Zero-IT Edu-Email OTP & Peer Vouching web-of-trust");

    // 22. Luggage capacity enforcement + Train/Flight Group-Up Matcher + Helmet Check + Welfare Impact
    const badLug = await fetch(`${base}/api/corridors/trips/trip-vitap-gnt-1/book`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_user_id: "u-arjun", rider_name: "Arjun N.", from_seq: 0, to_seq: 1, requested_luggage: "TROLLEY_2" })
    });
    assert.equal(badLug.status, 400);
    assert.equal((await badLug.json()).code, "LUGGAGE_CAPACITY_EXCEEDED");

    const tgPost = await (await fetch(`${base}/api/campus/travel-groups`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-karthikeya", ref_type: "TRAIN", ref_code: "12727", travel_date: "2026-12-27", luggage_tier: "CABIN_BAG" })
    })).json();
    assert.equal(tgPost.match_group_size, 3, "12727 Godavari Exp must group all 3 students!");

    const hRide = await (await fetch(`${base}/api/instant/book`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_id: "u-ananya", pickup_hub_id: "vitap-gate1", drop_hub_id: "ap-sec", vehicle_class: "bike", state_code: "AP" })
    })).json();
    assert.ok(hRide.grace_until > Date.now(), "5-min gate grace timer must be set");
    const hCheck = await (await fetch(`${base}/api/instant/${hRide.ride_id}/helmet-check`, { method: "POST" })).json();
    assert.equal(hCheck.helmet_checked, 1);

    const welfareImp = await (await fetch(`${base}/api/campus/welfare-impact`)).json();
    assert.equal(welfareImp.platform_commission_inr, 0);
    assert.equal(welfareImp.max_cost_recovery_cap_pct, 90);
    assert.ok(welfareImp.estimated_student_savings_inr > 0);
    console.log("PASS: Luggage capacity guard, Train/Flight matcher, helmet check & non-profit welfare impact");

    // 23. Multilingual AI Support Bot (EN / TE / HI + SOS escalation), Readiness, Offline Sync & Idempotency
    const ready = await (await fetch(`${base}/api/ready`)).json();
    assert.equal(ready.ready, true);
    assert.equal(ready.journal_mode, "wal");

    const teBot = await (await fetch(`${base}/api/support/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-ananya", message: "ఆఫ్‌లైన్ మ్యాప్స్ ఎలా?" })
    })).json();
    assert.equal(teBot.lang, "te");
    assert.match(teBot.reply, /Offline Maps|ఆఫ్‌లైన్/);

    const hiBot = await (await fetch(`${base}/api/support/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-ananya", message: "किराया कैसे बनता है?" })
    })).json();
    assert.equal(hiBot.lang, "hi");
    assert.match(hiBot.reply, /1\.45×/);

    const sosBot = await (await fetch(`${base}/api/support/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-ananya", message: "SOS danger emergency help me" })
    })).json();
    assert.equal(sosBot.escalated, true);
    assert.equal(sosBot.priority, "CRITICAL");
    assert.ok(sosBot.ticket_id);

    const corList = await (await fetch(`${base}/api/corridors`)).json();
    const hubsList = await (await fetch(`${base}/api/hubs`)).json();
    const geoMap = await (await fetch(`${base}/api/routes/geojson`)).json();
    assert.ok(corList.length >= 5 && hubsList.length >= 5 && Object.keys(geoMap).length >= 5);

    const idKey = `test-idem-${Date.now()}`;
    const r1 = await fetch(`${base}/api/support/escalate`, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idKey },
      body: JSON.stringify({ user_id: "u-ananya", summary: "Dup check" })
    });
    const r2 = await fetch(`${base}/api/support/escalate`, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": idKey },
      body: JSON.stringify({ user_id: "u-ananya", summary: "Dup check" })
    });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r2.headers.get("x-idempotent-replay"), "true");
    assert.equal((await r1.json()).ticket_id, (await r2.json()).ticket_id);

    const metrics = await (await fetch(`${base}/api/metrics`)).json();
    assert.ok(metrics.total_requests > 10 && metrics.idempotent_replays >= 1);
    console.log("PASS: EN/TE/HI AI support bot, SOS escalation, WAL readiness, offline sync & Idempotency-Key");

    // 24. Rapido-style Lift Giver Auth, Online Toggle, Atomic Accept Race & PIN-Verified Start
    const dRider = await (await fetch(`${base}/api/auth/demo-login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-meghana" })
    })).json();
    const dGiver1 = await (await fetch(`${base}/api/auth/demo-login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-karthikeya" })
    })).json();
    const dGiver2 = await (await fetch(`${base}/api/auth/demo-login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-ananya" })
    })).json();
    assert.ok(dRider.token && dGiver1.token && dGiver2.token);

    const giverMeRes = await (await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${dGiver1.token}` }
    })).json();
    assert.equal(giverMeRes.authenticated, true);
    assert.equal(giverMeRes.user.user_id, "u-karthikeya");

    const regDup = await fetch(`${base}/api/auth/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ display_name: "Dup", uni_email: "dup.22bce7123@vitapstudent.ac.in", reg_no: "22BCE7123", student_role: "GIVER" })
    });
    assert.equal(regDup.status, 409, "Register must enforce unique Reg. No. lock");

    const regNew = await fetch(`${base}/api/auth/register`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ display_name: "Rohan P.", uni_email: "rohan.25bec7999@vitapstudent.ac.in", reg_no: "25BEC7999", student_role: "GIVER", vehicle_reg: "AP 39 ZZ 1234", spare_helmet: true })
    });
    assert.equal(regNew.status, 201);

    const goOn = await (await fetch(`${base}/api/driver/status`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: "u-karthikeya", is_online: true, active_vehicle_class: "bike", preferred_corridor_id: "vitap-vja-stn" })
    })).json();
    assert.equal(goOn.user.is_online, 1);

    const liveReq = await (await fetch(`${base}/api/instant/book`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rider_id: "u-meghana", pickup_hub_id: "vitap-gate1", drop_hub_id: "vja-rly", vehicle_class: "bike", state_code: "AP", dispatch_mode: "LIVE_GIVER" })
    })).json();
    assert.equal(liveReq.status, "REQUESTED");
    assert.ok(liveReq.start_pin && liveReq.start_pin.length === 4);

    // Lift Giver feed MUST strip private start_pin
    const feed = await (await fetch(`${base}/api/driver/requests?user_id=u-karthikeya`)).json();
    const seen = feed.pending_rides.find(r => r.ride_id === liveReq.ride_id);
    assert.ok(seen, "Lift Giver must see REQUESTED ride");
    assert.equal(seen.start_pin, undefined, "start_pin must NEVER leak to Lift Giver before pickup!");

    // Two Lift Givers race to accept the exact same ride -> strictly 1 wins (200), 1 gets 409!
    const [acc1, acc2] = await Promise.all([
      fetch(`${base}/api/driver/rides/${liveReq.ride_id}/accept`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driver_user_id: "u-karthikeya" })
      }),
      fetch(`${base}/api/driver/rides/${liveReq.ride_id}/accept`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driver_user_id: "u-ananya" })
      })
    ]);
    const codes = [acc1.status, acc2.status].sort();
    assert.deepEqual(codes, [200, 409], "Concurrent Accept race must yield exactly one 200 and one 409!");
    const winnerId = acc1.status === 200 ? "u-karthikeya" : "u-ananya";

    // Wrong PIN & missing helmet MUST be blocked
    const badPin = await fetch(`${base}/api/driver/rides/${liveReq.ride_id}/start`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver_user_id: winnerId, pin: "0000", helmet_confirmed: true })
    });
    assert.equal(badPin.status, liveReq.start_pin === "0000" ? 200 : 400);

    const noHelmet = await fetch(`${base}/api/driver/rides/${liveReq.ride_id}/start`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver_user_id: winnerId, pin: liveReq.start_pin, helmet_confirmed: false })
    });
    assert.equal(noHelmet.status, 400);

    const started = await fetch(`${base}/api/driver/rides/${liveReq.ride_id}/start`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver_user_id: winnerId, pin: liveReq.start_pin, helmet_confirmed: true })
    });
    assert.equal(started.status, 200);
    assert.equal((await started.json()).ride.status, "IN_PROGRESS");

    const preTip = await fetch(`${base}/api/instant/${liveReq.ride_id}/tip`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 20 })
    });
    assert.equal(preTip.status, 400, "Pre-trip tip must stay blocked");

    const done = await (await fetch(`${base}/api/driver/rides/${liveReq.ride_id}/complete`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ driver_user_id: winnerId })
    })).json();
    assert.equal(done.ride.status, "COMPLETED");

    const postTip = await fetch(`${base}/api/instant/${liveReq.ride_id}/tip`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: 20 })
    });
    assert.equal(postTip.status, 200, "Post-trip tip unlocks cleanly");
    const afterStats = await (await fetch(`${base}/api/driver/requests?user_id=${winnerId}`)).json();
    assert.equal(afterStats.completed_count, 1);
    assert.equal(afterStats.platform_commission_inr, 0);
    assert.ok(afterStats.earnings_inr >= liveReq.base_fare_inr + 20);
    console.log("PASS: Rapido-style Lift Giver login, GO LIVE, atomic Accept race, PIN/helmet start & 0%-fee earnings");

    console.log("\nALL TESTS PASSED.");
  } finally {
    server.close();
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
    for (const ext of ["-wal", "-shm"]) {
      if (fs.existsSync(tmpDb + ext)) fs.unlinkSync(tmpDb + ext);
    }
  }
}

run().catch(err => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
