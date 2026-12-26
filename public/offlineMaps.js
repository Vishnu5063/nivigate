/**
 * niviGate Offline Corridor Map Pack Manager (Web/PWA)
 * - Whenever online, caches all VIT-AP corridor GeoJSON polylines, Safe Meet Hubs,
 *   turn-by-turn steps, toll badges, and sample map assets into Cache API + localStorage.
 * - Exposes a crisp, zero-network SVG offline corridor renderer fallback.
 */
(function () {
  const PACK_KEY = "nivigate_offline_corridor_pack_v1";
  const TILE_CACHE = "nivigate-offline-tiles-v1";

  function readPack() {
    try {
      const raw = localStorage.getItem(PACK_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function downloadCorridorPack(onProgress) {
    if (!navigator.onLine) {
      throw new Error("You are currently offline. Reconnect briefly to download corridor map packs.");
    }
    onProgress?.("Downloading corridors & route geometry…");
    const [corRes, geoRes, hubsRes] = await Promise.all([
      fetch("/api/corridors"),
      fetch("/api/routes/geojson"),
      fetch("/api/hubs")
    ]);
    if (!corRes.ok || !geoRes.ok) throw new Error("Failed to download corridor data.");
    const corridors = await corRes.json();
    const geojson = await geoRes.json();
    const hubs = hubsRes.ok ? await hubsRes.json() : [];

    let cachedShellAssets = 0;
    if ("caches" in window) {
      onProgress?.("Caching local map engine & style assets…");
      const cache = await caches.open(TILE_CACHE);
      const assets = [
        "/appleMapsStyle.js",
        "/appleMapController.js",
        "/vendor/maplibre-gl/maplibre-gl.js",
        "/vendor/maplibre-gl/maplibre-gl.css"
      ];
      for (const a of assets) {
        try {
          const r = await fetch(a);
          if (r.ok) { await cache.put(a, r.clone()); cachedShellAssets++; }
        } catch {}
      }
      // Best-effort cache OpenFreeMap style JSON so MapLibre hydrates offline metadata cleanly
      try {
        const styleRes = await fetch("https://tiles.openfreemap.org/styles/liberty");
        if (styleRes.ok) {
          await cache.put("https://tiles.openfreemap.org/styles/liberty", styleRes.clone());
          cachedShellAssets++;
        }
      } catch {}
    }

    const pack = {
      version: "v1",
      downloaded_at: new Date().toISOString(),
      corridor_count: Array.isArray(corridors) ? corridors.length : Object.keys(corridors || {}).length,
      hub_count: Array.isArray(hubs) ? hubs.length : 0,
      corridors,
      geojson,
      hubs,
      cached_assets: cachedShellAssets
    };
    const serialized = JSON.stringify(pack);
    pack.size_bytes = serialized.length;
    localStorage.setItem(PACK_KEY, JSON.stringify(pack));
    onProgress?.("Offline pack ready!");
    return pack;
  }

  async function clearCorridorPack() {
    localStorage.removeItem(PACK_KEY);
    if ("caches" in window) await caches.delete(TILE_CACHE);
  }

  function renderOfflineCorridorSvg(container, corridorId) {
    const pack = readPack();
    if (!container) return;
    if (!pack || !pack.geojson) {
      container.innerHTML = `<div class="muted" style="padding:16px;text-align:center;">No offline map pack saved yet. Connect once and click <b>Download Offline Maps</b>.</div>`;
      return;
    }
    const route = pack.geojson[corridorId] || Object.values(pack.geojson)[0];
    if (!route || !Array.isArray(route.geometry) || !route.geometry.length) {
      container.innerHTML = `<div class="muted" style="padding:16px;text-align:center;">Offline geometry unavailable for this corridor.</div>`;
      return;
    }
    const pts = route.geometry;
    const lons = pts.map(p => p[0]), lats = pts.map(p => p[1]);
    const minX = Math.min(...lons), maxX = Math.max(...lons);
    const minY = Math.min(...lats), maxY = Math.max(...lats);
    const w = 340, h = 150, pad = 20;
    const sx = x => pad + ((x - minX) / (maxX - minX || 1)) * (w - pad * 2);
    const sy = y => h - pad - ((y - minY) / (maxY - minY || 1)) * (h - pad * 2);
    const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(" ");
    const start = pts[0], end = pts[pts.length - 1];
    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" style="background:#eef5f5;border-radius:10px;border:1px solid #d8e2e2;">
        <path d="${pathD}" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="${pathD}" fill="none" stroke="#0d9488" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${sx(start[0]).toFixed(1)}" cy="${sy(start[1]).toFixed(1)}" r="6" fill="#0f766e" stroke="#fff" stroke-width="2"/>
        <circle cx="${sx(end[0]).toFixed(1)}" cy="${sy(end[1]).toFixed(1)}" r="6" fill="#0f172a" stroke="#fff" stroke-width="2"/>
        <text x="12" y="16" font-size="10" font-weight="700" fill="#0f172a">Offline Vector Route · ${route.distance_km || "?"} km · ${route.duration_min || "?"} min</text>
      </svg>`;
  }

  window.NiviOfflineMaps = {
    readPack,
    formatBytes,
    downloadCorridorPack,
    clearCorridorPack,
    renderOfflineCorridorSvg
  };
})();
