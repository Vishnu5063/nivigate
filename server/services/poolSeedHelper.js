const crypto = require("node:crypto");
const { CORRIDORS } = require("../config/corridors");
const { DEFAULT_STATE_RULES } = require("../config/states");

function uid(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString("hex")}`;
}

function getRule(db, stateCode) {
  const row = db.prepare("SELECT config_json FROM state_rules WHERE state_code = ?").get(stateCode);
  return row ? JSON.parse(row.config_json) : DEFAULT_STATE_RULES.TG;
}

function createCorridorTripInternal(db, params) {
  const cor = CORRIDORS.find(c => c.id === params.corridor_id);
  if (!cor) throw new Error("Unknown corridor");
  const rule = getRule(db, params.state_code);
  const rateKm = rule.fuel_cap_per_km[params.vehicle_class] ?? 8.0;
  const lastStop = cor.stops[cor.stops.length - 1];
  const estCostCap = +(lastStop.cum_km * rateKm + lastStop.cum_toll).toFixed(2);
  const tripId = params.trip_id || uid("trip");

  db.prepare(`INSERT INTO corridor_trips (trip_id, host_user_id, corridor_id, state_code, vehicle_class, plate_type, total_seats, departure_label, est_cost_cap_inr, women_only, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`)
    .run(tripId, params.host_user_id, cor.id, params.state_code, params.vehicle_class, params.plate_type || "WHITE",
      params.total_seats, params.departure_label, estCostCap, params.women_only ? 1 : 0);

  const insStop = db.prepare(`INSERT INTO trip_stops (stop_id, trip_id, seq_idx, code, hub_id, name, city, state, cum_km, cum_toll_inr)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const s of cor.stops) {
    insStop.run(uid("stop"), tripId, s.seq, s.code, s.hub_id, s.name, s.city, s.state, s.cum_km, s.cum_toll);
  }

  const insInv = db.prepare(`INSERT INTO seat_inventory (trip_id, seat_no, leg_idx, booking_id) VALUES (?, ?, ?, NULL)`);
  const numLegs = cor.stops.length - 1;
  for (let seat = 1; seat <= params.total_seats; seat++) {
    for (let leg = 0; leg < numLegs; leg++) {
      insInv.run(tripId, seat, leg);
    }
  }
  return tripId;
}

/**
 * Recompute capped leg fares and apply automatic Crowd Rebate so the sum across ALL confirmed
 * bookings on a trip NEVER exceeds 90% of actual fuel + toll trip cost (legally non-commercial!).
 */
function recomputeTripRebates(db, tripId) {
  const trip = db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(tripId);
  if (!trip) return { totalRaw: 0, totalFinal: 0, rebateTotal: 0, scale: 1 };
  const rows = db.prepare("SELECT * FROM pool_bookings WHERE trip_id = ? AND status = 'CONFIRMED'").all(tripId);
  const rawSum = rows.reduce((s, r) => s + r.raw_fare_inr, 0);
  const hardCeiling = trip.est_cost_cap_inr * 0.90;
  const scale = rawSum > hardCeiling && rawSum > 0 ? hardCeiling / rawSum : 1;

  const upd = db.prepare("UPDATE pool_bookings SET final_fare_inr = ?, rebate_inr = ? WHERE booking_id = ?");
  let totalFinal = 0;
  for (const r of rows) {
    const fin = +(r.raw_fare_inr * scale).toFixed(2);
    const reb = +(r.raw_fare_inr - fin).toFixed(2);
    upd.run(fin, reb, r.booking_id);
    totalFinal += fin;
  }
  return {
    totalRaw: +rawSum.toFixed(2),
    totalFinal: +totalFinal.toFixed(2),
    rebateTotal: +(rawSum - totalFinal).toFixed(2),
    scale: +scale.toFixed(4)
  };
}

function createPoolBookingInternal(db, tripId, riderUserId, riderName, fromSeq, toSeq) {
  const trip = db.prepare("SELECT * FROM corridor_trips WHERE trip_id = ?").get(tripId);
  if (!trip) throw new Error("Trip not found");
  if (fromSeq >= toSeq) throw new Error("Invalid direction: origin must precede destination");

  const stops = db.prepare("SELECT * FROM trip_stops WHERE trip_id = ? ORDER BY seq_idx").all(tripId);
  const sFrom = stops.find(s => s.seq_idx === fromSeq);
  const sTo = stops.find(s => s.seq_idx === toSeq);
  if (!sFrom || !sTo) throw new Error("Stop index out of range");

  const reqLegs = [];
  for (let k = fromSeq; k < toSeq; k++) reqLegs.push(k);

  const rule = getRule(db, trip.state_code);
  const cor = CORRIDORS.find(c => c.id === trip.corridor_id);
  const rateKm = rule.fuel_cap_per_km[trip.vehicle_class] ?? 8.0;
  const legKm = +(sTo.cum_km - sFrom.cum_km).toFixed(2);
  const legToll = +(sTo.cum_toll_inr - sFrom.cum_toll_inr).toFixed(2);
  const divisor = Math.max(2, Math.min(3, trip.total_seats));
  const rawFare = +((legKm * rateKm + legToll) / divisor).toFixed(2);
  const soloCab = +(legKm * (cor ? cor.solo_cab_rate_km : 18) + legToll).toFixed(2);

  const bookingId = uid("bk");
  const startPin = String(1000 + crypto.randomInt(9000));
  const policy = `PA-APTS-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  db.exec("BEGIN IMMEDIATE");
  try {
    // Re-scan seat inventory INSIDE the exclusive write transaction (prevents multi-worker double booking)
    let assignedSeat = null;
    for (let seat = 1; seat <= trip.total_seats; seat++) {
      const rows = db.prepare("SELECT leg_idx, booking_id FROM seat_inventory WHERE trip_id = ? AND seat_no = ? AND leg_idx >= ? AND leg_idx < ?")
        .all(tripId, seat, fromSeq, toSeq);
      if (rows.length === reqLegs.length && rows.every(r => r.booking_id === null)) {
        assignedSeat = seat;
        break;
      }
    }
    if (assignedSeat === null) {
      const err = new Error("No contiguous seat available for that segment");
      err.statusCode = 409;
      throw err;
    }

    db.prepare(`INSERT INTO pool_bookings (booking_id, trip_id, rider_user_id, rider_name, from_seq, to_seq, seat_no, raw_fare_inr, final_fare_inr, rebate_inr, solo_cab_ref_inr, start_pin, insurance_policy, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'CONFIRMED')`)
      .run(bookingId, tripId, riderUserId, riderName, fromSeq, toSeq, assignedSeat, rawFare, rawFare, soloCab, startPin, policy);

    const updInv = db.prepare("UPDATE seat_inventory SET booking_id = ? WHERE trip_id = ? AND seat_no = ? AND leg_idx = ? AND booking_id IS NULL");
    for (const k of reqLegs) {
      const res = updInv.run(bookingId, tripId, assignedSeat, k);
      if (!res || res.changes !== 1) {
        const err = new Error("Seat lock conflict — please retry.");
        err.statusCode = 409;
        throw err;
      }
    }

    recomputeTripRebates(db, tripId);
    db.exec("COMMIT");
  } catch (e) {
    try { db.exec("ROLLBACK"); } catch {}
    throw e;
  }

  return db.prepare("SELECT * FROM pool_bookings WHERE booking_id = ?").get(bookingId);
}

module.exports = { uid, getRule, createCorridorTripInternal, createPoolBookingInternal, recomputeTripRebates };
