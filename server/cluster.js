/**
 * Multi-core cluster launcher for high-concurrency deployments (1,000+ simultaneous reqs).
 * - Initializes SQLite schema/seed ONCE in Primary before forking (eliminates boot SQLITE_BUSY).
 * - Shares a single JWT_SECRET across all workers even when env var is omitted.
 * - Loads Express/Socket.IO ONLY inside worker processes (saves memory & handles clean shutdown).
 * Usage: WEB_CONCURRENCY=4 node server/cluster.js
 */
const cluster = require("node:cluster");
const crypto = require("node:crypto");
const os = require("node:os");

const WORKERS = Math.max(1, Number(process.env.WEB_CONCURRENCY || Math.min(os.cpus().length, 4)));
const PORT = Number(process.env.PORT || 3000);

if (cluster.isPrimary) {
  if (!process.env.JWT_SECRET) {
    process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
  }

  // Run schema init & idempotent seeds once before workers open the WAL database.
  const { db } = require("./db/database");
  try {
    db.prepare("SELECT 1").get();
    db.close();
  } catch (err) {
    console.error("[niviGate cluster] Primary DB init failed:", err);
    process.exit(1);
  }

  let shuttingDown = false;
  console.log(`[niviGate cluster] Primary ${process.pid} spawning ${WORKERS} workers on port ${PORT}`);
  for (let i = 0; i < WORKERS; i++) cluster.fork();

  cluster.on("exit", (worker, code, signal) => {
    if (shuttingDown) return;
    console.warn(`[niviGate cluster] Worker ${worker.process.pid} exited (${signal || code}), restarting...`);
    cluster.fork();
  });

  const shutdown = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[niviGate cluster] ${sig} received, draining ${Object.keys(cluster.workers).length} workers...`);
    for (const id in cluster.workers) {
      cluster.workers[id]?.process.kill("SIGTERM");
    }
    setTimeout(() => process.exit(0), 6500).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
} else {
  const { server } = require("./index");
  const { db } = require("./db/database");
  const drain = (sig) => {
    console.log(`[niviGate worker ${process.pid}] ${sig} draining...`);
    server.close(() => {
      try { db.close(); } catch {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", () => drain("SIGTERM"));
  process.on("SIGINT", () => drain("SIGINT"));
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[niviGate worker ${process.pid}] listening on http://0.0.0.0:${PORT}`);
  });
}
