/**
 * niviGate 1,000-Concurrent-Request Load & Data-Integrity Benchmark
 * Spawns an isolated temp-DB server so dev data is untouched, then executes:
 *  1) 1,000 simultaneous HTTP requests across read & AI-support endpoints (keep-alive agent)
 *  2) 50 simultaneous seat-booking racers competing for 2 remaining seats -> proves ZERO double bookings
 *  3) 100 duplicate Idempotency-Key replays -> proves exact-once execution (1 created, 99 replayed)
 */
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const tmpDb = path.join(os.tmpdir(), `nivigate-load-${Date.now()}.sqlite`);
process.env.DB_PATH = tmpDb;

const { server } = require("./index");
const { db } = require("./db/database");

const agent = new http.Agent({ keepAlive: true, maxSockets: 1024 });

function req(port, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve) => {
    const payload = body ? JSON.stringify(body) : null;
    const start = process.hrtime.bigint();
    const r = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: urlPath,
        method,
        agent,
        headers: {
          ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          const ms = Number(process.hrtime.bigint() - start) / 1e6;
          resolve({ status: res.statusCode, ms, replay: res.headers["x-idempotent-replay"] === "true", body: raw });
        });
      }
    );
    r.on("error", (err) => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      resolve({ status: 0, ms, err: err.message, replay: false, body: "" });
    });
    if (payload) r.write(payload);
    r.end();
  });
}

function pct(sorted, p) {
  return sorted.length ? +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2) : 0;
}

(async () => {
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const port = server.address().port;

  // Phase 1: 1,000 simultaneous mixed requests (health, ready, corridors, bootstrap, support EN/TE/HI)
  const paths = [
    ["GET", "/api/health", null],
    ["GET", "/api/ready", null],
    ["GET", "/api/corridors", null],
    ["GET", "/api/hubs", null],
    ["GET", "/api/campus/welfare-impact", null],
    ["POST", "/api/support/chat", { user_id: "u-ananya", message: "ఆఫ్‌లైన్ మ్యాప్స్ ఎలా?" }],
    ["POST", "/api/support/chat", { user_id: "u-ananya", message: "किराया कैसे बनता है?" }],
    ["POST", "/api/support/chat", { user_id: "u-ananya", message: "How does 3-hour face check work?" }],
  ];
  const t0 = Date.now();
  const burst = await Promise.all(
    Array.from({ length: 1000 }, (_, i) => {
      const [m, p, b] = paths[i % paths.length];
      return req(port, m, p, b);
    })
  );
  const elapsedMs = Date.now() - t0;
  const okCount = burst.filter((r) => r.status >= 200 && r.status < 300).length;
  const errCount = burst.length - okCount;
  const lats = burst.map((r) => r.ms).sort((a, b) => a - b);

  console.log("=== PHASE 1: 1,000 CONCURRENT REQUESTS ===");
  console.log(`Total: ${burst.length} | 2xx: ${okCount} | Failed: ${errCount} | Wall: ${elapsedMs}ms | RPS: ${Math.round((burst.length / elapsedMs) * 1000)}`);
  console.log(`Latency (ms): p50=${pct(lats, 0.5)} | p95=${pct(lats, 0.95)} | p99=${pct(lats, 0.99)} | max=${pct(lats, 1)}`);
  assert.equal(okCount, 1000, `Expected 1000/1000 2xx, got ${okCount} (${errCount} errors)`);

  // Phase 2: 50 simultaneous seat racers for trip-vitap-gnt-1 (only 1-2 seats left)
  const tripBefore = db.prepare("SELECT COUNT(*) AS c FROM seat_inventory WHERE trip_id = 'trip-vitap-gnt-1' AND leg_idx = 0 AND booking_id IS NULL").get().c;
  const race = await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      req(port, "POST", "/api/corridors/trips/trip-vitap-gnt-1/book", {
        rider_user_id: "u-ananya",
        rider_name: `Racer ${i}`,
        from_seq: 0,
        to_seq: 1,
        requested_luggage: "BACKPACK_ONLY",
      })
    )
  );
  const won = race.filter((r) => r.status === 201).length;
  const rejected = race.filter((r) => r.status === 409).length;
  const tripAfter = db.prepare("SELECT COUNT(*) AS c FROM seat_inventory WHERE trip_id = 'trip-vitap-gnt-1' AND leg_idx = 0 AND booking_id IS NULL").get().c;
  console.log(`=== PHASE 2: 50-RACER ATOMIC SEAT LOCK ===`);
  console.log(`Open seats before: ${tripBefore} | Booked (201): ${won} | Safely rejected (409): ${rejected} | Open after: ${tripAfter}`);
  assert.equal(won, tripBefore, "Atomic seat count violated!");
  assert.equal(tripAfter, 0, "Expected 0 open seats left!");
  assert.equal(won + rejected, 50, "Unexpected status code during seat race!");

  // Phase 3: 100 identical Idempotency-Key replays -> exactly 1 fresh write, 99 cached replays
  const idemKey = `load-idem-${Date.now()}`;
  const first = await req(port, "POST", "/api/support/escalate", { user_id: "u-ananya", summary: "Idempotency test", priority: "NORMAL" }, { "Idempotency-Key": idemKey });
  const replays = await Promise.all(
    Array.from({ length: 99 }, () =>
      req(port, "POST", "/api/support/escalate", { user_id: "u-ananya", summary: "Idempotency test", priority: "NORMAL" }, { "Idempotency-Key": idemKey })
    )
  );
  const replayOk = replays.filter((r) => r.status === 201 && r.replay).length;
  const ticketCount = db.prepare("SELECT COUNT(*) AS c FROM support_tickets WHERE summary = 'Idempotency test'").get().c;
  console.log(`=== PHASE 3: 100 IDEMPOTENCY REPLAYS ===`);
  console.log(`First status: ${first.status} | Cached replays: ${replayOk}/99 | DB tickets created: ${ticketCount}`);
  assert.equal(first.status, 201);
  assert.equal(replayOk, 99);
  assert.equal(ticketCount, 1, "Idempotency violated — duplicate tickets created!");

  agent.destroy();
  server.close();
  try { db.close(); } catch {}
  for (const suffix of ["", "-wal", "-shm"]) {
    try { fs.unlinkSync(tmpDb + suffix); } catch {}
  }
  console.log("LOAD & INTEGRITY BENCHMARK PASSED!");
  process.exit(0);
})().catch((e) => {
  console.error("BENCHMARK FAILED:", e);
  process.exit(1);
});
