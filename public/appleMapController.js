/**
 * VegaMap — Interactive Apple Maps-style MapLibre GL Controller
 * Supports: Day/Night theme, 3D tilt (45 deg), real curved OSRM road polylines,
 * traffic overlays, NH/ORR highway shields, toll plaza pills, hub pins,
 * floating ETA callout, live GPS animated vehicle, and Ops fleet monitoring.
 */
(function (global) {
  function fmtEta(mins) {
    if (!mins) return "—";
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} hr ${m} min` : `${h} hr`;
  }

  class VegaAppleMap {
    constructor(containerId, opts = {}) {
      this.containerId = containerId;
      this.opts = opts;
      this.mode = opts.mode || "light";
      this.is3D = false;
      this.showTraffic = true;
      this.showTolls = true;
      this.selectedCorridorId = opts.selectedCorridorId || null;
      this.corridors = [];
      this.routes = {};
      this.hubs = [];
      this.markers = [];
      this.vehicleMarker = null;
      this.sosMarkers = [];
      this.activeCustomRoute = null;
      this.useAlt = false;
      this.ready = false;

      this.map = new maplibregl.Map({
        container: containerId,
        style: global.buildAppleMapsStyle(this.mode),
        center: opts.center || [80.58, 16.46],
        zoom: opts.zoom || 10.2,
        pitch: 0,
        bearing: 0,
        attributionControl: false,
        antialias: true
      });

      this.map.on("load", () => {
        this.ready = true;
        this._installRouteLayers();
        this._renderAll();
        if (this.opts.onReady) this.opts.onReady(this);
      });
    }

    setData({ corridors, routes, hubs }) {
      this.corridors = corridors || this.corridors;
      this.routes = routes || this.routes;
      this.hubs = hubs || this.hubs;
      if (this.ready) this._renderAll();
    }

    setTheme(mode) {
      if (this.mode === mode) return;
      this.mode = mode;
      const center = this.map.getCenter();
      const zoom = this.map.getZoom();
      const pitch = this.map.getPitch();
      const bearing = this.map.getBearing();
      this.map.setStyle(global.buildAppleMapsStyle(mode));
      this.map.once("style.load", () => {
        this.map.jumpTo({ center, zoom, pitch, bearing });
        this._installRouteLayers();
        this._renderAll();
      });
    }

    toggle3D() {
      this.is3D = !this.is3D;
      this.map.easeTo({
        pitch: this.is3D ? 48 : 0,
        bearing: this.is3D ? -14 : 0,
        duration: 750
      });
      return this.is3D;
    }

    toggleTraffic() {
      this.showTraffic = !this.showTraffic;
      if (this.ready && this.map.getLayer("traffic-segments")) {
        this.map.setLayoutProperty("traffic-segments", "visibility", this.showTraffic ? "visible" : "none");
      }
      return this.showTraffic;
    }

    toggleTolls() {
      this.showTolls = !this.showTolls;
      if (this.ready) this._renderMarkers();
      return this.showTolls;
    }

    zoomIn() { this.map.zoomIn({ duration: 280 }); }
    zoomOut() { this.map.zoomOut({ duration: 280 }); }

    fitAll() {
      this.selectedCorridorId = null;
      this.activeCustomRoute = null;
      this.useAlt = false;
      this._renderAll();
      this.map.easeTo({
        center: [80.58, 16.44],
        zoom: 10.2,
        pitch: this.is3D ? 42 : 0,
        bearing: 0,
        duration: 850
      });
    }

    focusCorridor(corridorId) {
      this.selectedCorridorId = corridorId;
      this.activeCustomRoute = null;
      this.useAlt = false;
      if (!this.ready) return;
      this._renderAll();
      const r = this.routes[corridorId];
      if (!r || !r.geometry || !r.geometry.length) return;
      const bounds = new maplibregl.LngLatBounds();
      r.geometry.forEach(pt => bounds.extend(pt));
      if (r.alt_geometry) r.alt_geometry.forEach(pt => bounds.extend(pt));
      this.map.fitBounds(bounds, {
        padding: { top: 68, right: 64, bottom: this.opts.bottomPadding || 255, left: 48 },
        pitch: this.is3D ? 45 : 0,
        duration: 850,
        maxZoom: 12.6
      });
    }

    showCustomRoute(routeGeojson, meta = {}) {
      this.selectedCorridorId = null;
      this.activeCustomRoute = { geometry: routeGeojson, ...meta };
      this.useAlt = false;
      if (!this.ready) return;
      this._renderAll();
      if (routeGeojson && routeGeojson.length) {
        const bounds = new maplibregl.LngLatBounds();
        routeGeojson.forEach(pt => bounds.extend(pt));
        this.map.fitBounds(bounds, {
          padding: { top: 68, right: 64, bottom: this.opts.bottomPadding || 120, left: 64 },
          pitch: this.is3D ? 45 : 0,
          duration: 850,
          maxZoom: 13.8
        });
      }
    }

    updateVehiclePosition(lng, lat, bearingDeg = 0, label = "Live Vehicle", deviated = false) {
      if (!this.ready) return;
      if (!this.vehicleMarker) {
        const el = document.createElement("div");
        el.className = "am-vehicle-pin";
        el.innerHTML = `<div class="am-vehicle-halo"></div><div class="am-vehicle-core"></div>`;
        this.vehicleMarker = new maplibregl.Marker({ element: el, rotationAlignment: "map" })
          .setLngLat([lng, lat])
          .addTo(this.map);
      }
      const el = this.vehicleMarker.getElement();
      el.classList.toggle("deviated", Boolean(deviated));
      el.title = label;
      this.vehicleMarker.setLngLat([lng, lat]);
    }

    clearVehicle() {
      if (this.vehicleMarker) {
        this.vehicleMarker.remove();
        this.vehicleMarker = null;
      }
    }

    renderSosAlerts(alerts = []) {
      this.sosMarkers.forEach(m => m.remove());
      this.sosMarkers = [];
      if (!this.ready) return;
      alerts.forEach(a => {
        const lng = a.lng ?? (a.state_code === "AP" ? 80.648 : 78.40);
        const lat = a.lat ?? (a.state_code === "AP" ? 16.506 : 17.39);
        const el = document.createElement("div");
        el.className = "am-sos-pin";
        el.innerHTML = `<div class="am-sos-ring"></div><div class="am-sos-dot">SOS</div>`;
        const m = new maplibregl.Marker({ element: el })
          .setLngLat([lng, lat])
          .setPopup(new maplibregl.Popup({ offset: 16 }).setHTML(`<strong>${a.alert_id}</strong><br/>${a.detail}`))
          .addTo(this.map);
        this.sosMarkers.push(m);
      });
    }

    _installRouteLayers() {
      const emptyFC = { type: "FeatureCollection", features: [] };
      ["bg-routes", "alt-route", "active-route", "traffic-segments"].forEach(id => {
        if (!this.map.getSource(id)) {
          this.map.addSource(id, { type: "geojson", data: emptyFC });
        }
      });

      const dark = this.mode === "dark";
      const blue = dark ? "#0a84ff" : "#007aff";

      // Secondary unselected corridor routes (subtle Apple muted blue-slate)
      this.map.addLayer({
        id: "bg-routes-casing",
        type: "line",
        source: "bg-routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": dark ? "#1a1a1d" : "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 4.5, 12, 7.5],
          "line-opacity": 0.65
        }
      });
      this.map.addLayer({
        id: "bg-routes-line",
        type: "line",
        source: "bg-routes",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": dark ? "#4d749f" : "#6ea5df",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 2.5, 12, 4.2],
          "line-opacity": 0.65
        }
      });

      // Alternate route line (Apple Maps muted blue dashed/solid comparison path)
      this.map.addLayer({
        id: "alt-route-casing",
        type: "line",
        source: "alt-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": dark ? "#1a1a1d" : "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 6.5, 12, 9.5],
          "line-opacity": 0.85
        }
      });
      this.map.addLayer({
        id: "alt-route-line",
        type: "line",
        source: "alt-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": dark ? "#689bd2" : "#7eb2eb",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 4.2, 12, 6.4],
          "line-dasharray": [2, 1.5],
          "line-opacity": 0.9
        }
      });

      // Signature Apple Maps Active Route (Glow + Crisp White Casing + Saturated iOS Blue!)
      this.map.addLayer({
        id: "active-route-glow",
        type: "line",
        source: "active-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": blue,
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 13, 12, 20],
          "line-opacity": 0.16,
          "line-blur": 4
        }
      });
      this.map.addLayer({
        id: "active-route-casing",
        type: "line",
        source: "active-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": dark ? "#11243a" : "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 8.2, 12, 12.2]
        }
      });
      this.map.addLayer({
        id: "active-route-line",
        type: "line",
        source: "active-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": blue,
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 5.2, 12, 8.2]
        }
      });

      // Realistic Apple Maps Traffic Micro-segments
      this.map.addLayer({
        id: "traffic-segments",
        type: "line",
        source: "traffic-segments",
        layout: {
          "line-cap": "round",
          "line-join": "round",
          visibility: this.showTraffic ? "visible" : "none"
        },
        paint: {
          "line-color": [
            "match", ["get", "level"],
            "heavy", "#ff3b30",
            "moderate", "#ff9f0a",
            "#34c759"
          ],
          "line-width": ["interpolate", ["linear"], ["zoom"], 6, 3.6, 12, 5.6],
          "line-opacity": 0.92
        }
      });
    }

    _buildTrafficSegments(coords) {
      if (!coords || coords.length < 20) return [];
      const n = coords.length;
      return [
        {
          type: "Feature",
          properties: { level: "moderate" },
          geometry: { type: "LineString", coordinates: coords.slice(Math.floor(n * 0.14), Math.floor(n * 0.24)) }
        },
        {
          type: "Feature",
          properties: { level: "heavy" },
          geometry: { type: "LineString", coordinates: coords.slice(Math.floor(n * 0.49), Math.floor(n * 0.56)) }
        },
        {
          type: "Feature",
          properties: { level: "moderate" },
          geometry: { type: "LineString", coordinates: coords.slice(Math.floor(n * 0.80), Math.floor(n * 0.91)) }
        }
      ];
    }

    useAlternateRoute(useAlt) {
      this.useAlt = Boolean(useAlt);
      if (this.ready) this._renderAll();
    }

    _renderAll() {
      const bgFeatures = [];
      const activeFeatures = [];
      const altFeatures = [];
      const trafficFeatures = [];

      this.corridors.forEach(c => {
        const r = this.routes[c.id];
        if (!r || !r.geometry) return;
        const hasAlt = Boolean(r.alt_geometry && r.alt_geometry.length > 2);
        if (this.selectedCorridorId === c.id) {
          const primaryCoords = this.useAlt && hasAlt ? r.alt_geometry : r.geometry;
          const secondaryCoords = this.useAlt && hasAlt ? r.geometry : (hasAlt ? r.alt_geometry : null);
          activeFeatures.push({
            type: "Feature",
            properties: { id: c.id, code: c.code },
            geometry: { type: "LineString", coordinates: primaryCoords }
          });
          if (secondaryCoords) {
            altFeatures.push({
              type: "Feature",
              properties: { id: `${c.id}-alt` },
              geometry: { type: "LineString", coordinates: secondaryCoords }
            });
          }
          trafficFeatures.push(...this._buildTrafficSegments(primaryCoords));
        } else {
          bgFeatures.push({
            type: "Feature",
            properties: { id: c.id, code: c.code },
            geometry: { type: "LineString", coordinates: r.geometry }
          });
        }
      });

      if (this.activeCustomRoute && this.activeCustomRoute.geometry) {
        const cr = this.activeCustomRoute;
        const hasAlt = Boolean(cr.alt_geometry && cr.alt_geometry.length > 2);
        const primaryCoords = this.useAlt && hasAlt ? cr.alt_geometry : cr.geometry;
        const secondaryCoords = this.useAlt && hasAlt ? cr.geometry : (hasAlt ? cr.alt_geometry : null);
        activeFeatures.push({
          type: "Feature",
          properties: { id: "custom" },
          geometry: { type: "LineString", coordinates: primaryCoords }
        });
        if (secondaryCoords) {
          altFeatures.push({
            type: "Feature",
            properties: { id: "custom-alt" },
            geometry: { type: "LineString", coordinates: secondaryCoords }
          });
        }
        trafficFeatures.push(...this._buildTrafficSegments(primaryCoords));
      }

      this.map.getSource("bg-routes")?.setData({ type: "FeatureCollection", features: bgFeatures });
      this.map.getSource("alt-route")?.setData({ type: "FeatureCollection", features: altFeatures });
      this.map.getSource("active-route")?.setData({ type: "FeatureCollection", features: activeFeatures });
      this.map.getSource("traffic-segments")?.setData({ type: "FeatureCollection", features: trafficFeatures });

      this._renderMarkers();
    }

    _clearMarkers() {
      this.markers.forEach(m => m.remove());
      this.markers = [];
    }

    _renderMarkers() {
      this._clearMarkers();
      if (!this.ready) return;

      // 1. Highway Shields & Compact Toll Plaza Badges (Apple Maps clean density!)
      this.corridors.forEach(c => {
        const r = this.routes[c.id];
        if (!r) return;
        const isSelected = this.selectedCorridorId === c.id;
        if (r.shields && (!this.selectedCorridorId || isSelected)) {
          // Show only first shield per corridor to avoid visual clutter
          r.shields.slice(0, 1).forEach(sh => {
            const el = document.createElement("div");
            el.className = `am-shield ${sh.label === "ORR" ? "am-shield-orr" : ""}`;
            el.textContent = sh.label;
            el.addEventListener("click", () => {
              if (this.opts.onCorridorClick) this.opts.onCorridorClick(c.id);
              else this.focusCorridor(c.id);
            });
            this.markers.push(new maplibregl.Marker({ element: el, offset: [0, 22] }).setLngLat([sh.lng, sh.lat]).addTo(this.map));
          });
        }
        if (this.showTolls && r.tolls && isSelected && !this.useAlt) {
          r.tolls.forEach(t => {
            const el = document.createElement("div");
            el.className = "am-toll-badge";
            el.textContent = "₹";
            el.title = `${t.name} · ₹${t.fee}`;
            el.addEventListener("click", () => {
              if (this.opts.onTollClick) this.opts.onTollClick(t);
            });
            const popup = new maplibregl.Popup({ offset: 14, closeButton: false })
              .setHTML(`<strong>${t.name}</strong><br/>FASTag Toll: <strong>₹${t.fee}</strong>`);
            this.markers.push(new maplibregl.Marker({ element: el }).setLngLat([t.lng, t.lat]).setPopup(popup).addTo(this.map));
          });
        }
        // Floating Apple Maps ETA Callout placed cleanly away from Hub B on both campus & interstate corridors
        if (isSelected && r.geometry && r.geometry.length > 10) {
          const line = this.useAlt && r.alt_geometry?.length > 10 ? r.alt_geometry : r.geometry;
          const dur = this.useAlt && r.alt_duration_min ? r.alt_duration_min : r.duration_min;
          const km = this.useAlt && r.alt_distance_km ? r.alt_distance_km : r.distance_km;
          const isShort = Number(r.distance_km || 0) < 60;
          const pct = this.useAlt ? 0.62 : (isShort ? 0.22 : 0.72);
          const off = this.useAlt ? [0, 30] : (isShort ? [26, -34] : [0, -34]);
          const anchorPt = line[Math.floor(line.length * pct)];
          const el = document.createElement("div");
          el.className = "am-eta-callout";
          el.innerHTML = `<strong>${fmtEta(dur)}</strong> <span>${km} km</span>`;
          this.markers.push(new maplibregl.Marker({ element: el, offset: off }).setLngLat(anchorPt).addTo(this.map));
        }
      });

      // Custom route ETA callout (when not matching a selected corridor)
      if (this.activeCustomRoute && this.activeCustomRoute.geometry?.length > 4) {
        const cr = this.activeCustomRoute;
        const g = this.useAlt && cr.alt_geometry?.length > 4 ? cr.alt_geometry : cr.geometry;
        const dur = this.useAlt && cr.alt_duration_min ? cr.alt_duration_min : cr.duration_min;
        const km = this.useAlt && cr.alt_distance_km ? cr.alt_distance_km : cr.distance_km;
        const mid = g[Math.floor(g.length * 0.42)];
        const el = document.createElement("div");
        el.className = "am-eta-callout";
        el.innerHTML = `<strong>${fmtEta(dur)}</strong> <span>${km} km${this.useAlt ? " · Alt" : ""}</span>`;
        this.markers.push(new maplibregl.Marker({ element: el, offset: [0, -30] }).setLngLat(mid).addTo(this.map));
      }

      // 2. Virtual Safe Meet Hub Pins (A / B / C with safety popups on click)
      const selectedCor = this.corridors.find(c => c.id === this.selectedCorridorId);
      if (selectedCor) {
        selectedCor.stops.forEach(s => {
          const el = document.createElement("div");
          el.className = `am-hub-pin am-hub-${s.code.toLowerCase()}`;
          el.innerHTML = `<div class="am-hub-circle">${s.code}</div><div class="am-hub-tag">${s.city}</div>`;
          el.title = `${s.name} — Safe Meet Hub`;
          const feats = (s.safe_features || ["Well-lit", "CCTV"]).join(" · ");
          const popup = new maplibregl.Popup({ offset: 26, closeButton: false })
            .setHTML(`<strong>${s.code}: ${s.name}</strong><br/><span style="color:#067a50;font-weight:600;">Safe Hub:</span> ${feats}`);
          el.addEventListener("click", () => { if (this.opts.onHubClick) this.opts.onHubClick(s); });
          this.markers.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([s.lng, s.lat]).setPopup(popup).addTo(this.map));
        });
      } else {
        const shown = new Set(["vitap-gate1", "tadepalli-var", "vja-rly", "mgl-it", "gnt-bus", "vja-benz", "vga-airport", "ap-sec", "tenali-stn"]);
        this.hubs.forEach(h => {
          if (!shown.has(h.hub_id)) return;
          const el = document.createElement("div");
          el.className = `am-dot-pin ${h.hub_id === "vitap-gate1" ? "am-dot-vitap" : (h.state === "AP" ? "am-dot-ap" : "am-dot-tg")}`;
          const label = h.hub_id === "vitap-gate1" ? "VIT-AP Gate 1" : (h.hub_id === "vga-airport" ? "VGA Airport" : h.city);
          el.innerHTML = `<span class="am-dot-ring"></span><span class="am-dot-label">${label}</span>`;
          const feats = (h.safe_features || ["Well-lit", "CCTV"]).join(" · ");
          const popup = new maplibregl.Popup({ offset: 14, closeButton: false })
            .setHTML(`<strong>${h.city} — ${h.name}</strong><br/><span style="color:#067a50;font-weight:600;">Safe Hub:</span> ${feats}`);
          el.addEventListener("click", () => { if (this.opts.onHubClick) this.opts.onHubClick(h); });
          this.markers.push(new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([h.lng, h.lat]).setPopup(popup).addTo(this.map));
        });
      }
    }
  }

  global.VegaAppleMap = VegaAppleMap;
  global.fmtEta = fmtEta;
})(window);
