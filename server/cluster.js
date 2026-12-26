/**
 * Multi-core cluster launcher for high-concurrency deployments (1,000+ simultaneous reqs).
 * Usage: WEB_CONCURRENCY=4 node server/cluster.js
 */
const cluster = require("node:cluster");
const os = require("node:os");
const { server } = require("./index");

const WORKERS = Math.max(1, Number(process.env.WEB_CONCURRENCY || Math.min(os.cpus().length, 4)));
const PORT = Number(process.env.PORT || 3000);

if (cluster.isPrimary) {
  console.log(`[niviGate cluster] Primary ${process.pid} spawning ${WORKERS} workers on port ${PORT}`);
  for (let i = 0; i < WORKERS; i++) cluster.fork();

  cluster.on("exit", (worker, code, signal) => {
    console.warn(`[niviGate cluster] Worker ${worker.process.pid} exited (${signal || code}), restarting...`);
    cluster.fork();
  });

  const shutdown = () => {
    for (const id in cluster.workers) {
      cluster.workers[id]?.process.kill("SIGTERM");
    }
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} else {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[niviGate worker ${process.pid}] listening on http://0.0.0.0:${PORT}`);
  });
}
