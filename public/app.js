/* niviGate · VIT-AP University Student Mobility Client */
const I18N = {
  en: {
    brandTitle: "niviGate · VIT-AP",
    brandSub: "ID + Face Verified · Student Rides & Pool",
    navRide: "Campus Ride",
    navPulse: "Pulse Board",
    navSafety: "ID & Safety",
    subInstant: "Instant & Fair Fare",
    subPool: "Student Pool (A→B→C)",
    subParcel: "Hostel Parcel",
    instantTitle: "Where are you heading?",
    lblSource: "From (Campus / Safe Hub)",
    lblDest: "To (Destination Hub)",
    btnCompare: "Calculate Fare & Route",
    pulseTitle: "Campus Pulse Board · Private Chat (No Phone # Needed)"
  },
  te: {
    brandTitle: "నివిగేట్ · VIT-AP",
    brandSub: "ID + ముఖ ధృవీకరణ · విద్యార్థి రైడ్స్ & పూల్",
    navRide: "క్యాంపస్ రైడ్",
    navPulse: "పల్స్ బోర్డ్",
    navSafety: "ID & భద్రత",
    subInstant: "తక్షణ రైడ్ & ధర",
    subPool: "విద్యార్థి పూల్ (A→B→C)",
    subParcel: "హాస్టల్ పార్సిల్",
    instantTitle: "మీరు ఎక్కడికి వెళ్తున్నారు?",
    lblSource: "నుండి (క్యాంపస్ / సేఫ్ హబ్)",
    lblDest: "వరకు (గమ్యస్థానం)",
    btnCompare: "ధర & మార్గం చూడండి",
    pulseTitle: "క్యాంపస్ పల్స్ బోర్డ్ · నంబర్ లేని ప్రైవేట్ చాట్"
  }
};

const state = {
  lang: "en",
  activeState: "AP",
  activeView: "ride",
  activeSub: "instant",
  personaId: "u-ananya",
  corridors: [],
  routes: {},
  hubs: [],
  users: [],
  captains: [],
  registry: [],
  livenessPrompts: ["Blink twice while looking at the camera"],
  corridorTrips: [],
  waveFilter: "ALL",
  activeMapCorridor: null,
  currentRouteMeta: null,
  useAltRoute: false,
  activePulseId: null,
  activeThread: null,
  lastFareEst: null,
  idFaceVector: null,
  liveFaceVector: null,
  recheckVector: null,
  verifiedRegRecord: null,
  liveStream: null,
  recheckStream: null
};

let riderMap = null;
const socket = typeof io !== "undefined" ? io() : null;
if (socket) {
  socket.on("pulse:created", () => { if (state.activeView === "pulse") loadPulses(); });
  socket.on("chat:updated", ({ thread_id }) => {
    if (state.activeThread && state.activeThread.thread_id === thread_id) openPulseThread(state.activePulseId);
  });
  socket.on("thread:escrowed", thr => {
    if (state.activeThread && state.activeThread.thread_id === thr.thread_id) openPulseThread(state.activePulseId);
  });
  socket.on("corridor:updated", () => { if (state.activeSub === "pool") loadCorridorTrips(); });
  socket.on("safety:alert", alert => toast(`Campus SOS dispatched: ${alert.ride_id} (${alert.type})`));
  socket.on("telemetry:tick", tick => {
    const label = tick.deviated ? `DEVIATION >1.5 km (${tick.progress}%)` : `Live Vehicle · ${tick.progress}%`;
    if (riderMap) riderMap.updateVehiclePosition(tick.lng, tick.lat, 0, label, tick.deviated);
    const eta = document.getElementById("amSheetEta");
    if (eta) {
      eta.textContent = tick.deviated ? `DEVIATED · ${tick.progress}%` : `LIVE · ${tick.progress}%`;
      eta.className = `badge ${tick.deviated ? "badge-danger" : "badge-emerald"}`;
    }
  });
  socket.on("telemetry:done", () => toast("Live GPS simulation reached destination!"));
  socket.on("grievance:updated", () => { if (state.activeView === "safety") loadGrievances(); });
  socket.on("parcel:updated", () => { if (state.activeSub === "parcel") loadParcels(); });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 3600);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function currentUser() {
  return state.users.find(u => u.user_id === state.personaId) || state.users[0] || null;
}

function replaceUser(updated) {
  if (!updated) return;
  const idx = state.users.findIndex(u => u.user_id === updated.user_id);
  if (idx !== -1) state.users[idx] = updated;
  else state.users.push(updated);
  refreshPersonaSelect();
  updateFacePill();
  if (state.activeView === "safety") renderSafetyView();
}

function handleApiError(e) {
  if (e.data?.code === "FACE_RECHECK_REQUIRED") {
    const u = currentUser();
    if (!u || !u.face_enrolled) {
      toast(e.message);
      openRegisterModal();
    } else {
      toast("3-hour face check expired — complete quick selfie check!");
      openFaceRecheckModal();
    }
    return;
  }
  toast(e.message);
}

// =========================================================================
// 3-HOUR CONTINUOUS FACE COUNTDOWN & CLIENT-SIDE DESCRIPTOR EXTRACTOR
// =========================================================================
function fmtRemaining(ms) {
  if (ms <= 0) return "Expired";
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m ${String(s).padStart(2, "0")}s`;
}

function updateFacePill() {
  const pill = document.getElementById("faceTimerPill");
  const u = currentUser();
  if (!pill || !u) return;
  if (!u.face_enrolled || !u.face_expires_at) {
    pill.className = "face-pill face-expired";
    pill.textContent = "ID / Face Needed";
    return;
  }
  const rem = Number(u.face_expires_at) - Date.now();
  if (rem <= 0) {
    pill.className = "face-pill face-expired";
    pill.textContent = "Face Expired · Verify";
  } else if (rem <= 15 * 60 * 1000) {
    pill.className = "face-pill face-warn";
    pill.textContent = `Face · ${fmtRemaining(rem)}`;
  } else {
    pill.className = "face-pill face-ok";
    pill.textContent = `Face ✓ · ${fmtRemaining(rem)}`;
  }
}

/**
 * Extracts a compact 64-value normalized luminance descriptor from a canvas.
 * Allows real deterministic cosine similarity tallying between ID & live photos.
 * NOTE: Production swaps this with accredited liveness + face-embedding SDKs.
 */
function extractDescriptorFromCanvas(canvas) {
  const tmp = document.createElement("canvas");
  tmp.width = 8;
  tmp.height = 8;
  const ctx = tmp.getContext("2d");
  ctx.drawImage(canvas, 0, 0, 8, 8);
  const img = ctx.getImageData(0, 0, 8, 8).data;
  const vec = [];
  for (let i = 0; i < img.length; i += 4) {
    vec.push(+((0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2]) / 255).toFixed(4));
  }
  return vec;
}

function drawSyntheticPortrait(canvas, variant = "match") {
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  // Background
  ctx.fillStyle = variant === "mismatch" ? "#263849" : "#e8f2fc";
  ctx.fillRect(0, 0, w, h);

  if (variant === "mismatch") {
    // Distinct high-contrast geometry so cosine similarity drops cleanly below threshold
    ctx.fillStyle = "#4f2a1f";
    ctx.fillRect(10, 74, w - 20, 54);
    ctx.fillStyle = "#c98b63";
    ctx.fillRect(40, 26, 48, 56);
    ctx.fillStyle = "#111";
    ctx.fillRect(28, 12, 72, 22);
    ctx.fillStyle = "#000";
    ctx.fillRect(46, 48, 36, 8); // Sunglasses block
  } else {
    // Natural demo student portrait
    const jitter = variant === "selfie" ? 2 : 0;
    ctx.fillStyle = "#0d9488";
    ctx.beginPath(); ctx.arc(w / 2 + jitter, h - 6, 42, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "#2b303a";
    ctx.beginPath(); ctx.arc(w / 2 + jitter, 50, 30, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#e0ad86";
    ctx.beginPath(); ctx.ellipse(w / 2 + jitter, 58, 22, 27, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#222";
    ctx.beginPath(); ctx.arc(54 + jitter, 54, 3, 0, Math.PI * 2); ctx.arc(74 + jitter, 54, 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#7a3e2e"; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(w / 2 + jitter, 65, 8, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.fillStyle = variant === "id" ? "#1d5ca8" : "#0b7a5c";
    ctx.font = "bold 9px Arial";
    ctx.textAlign = "center";
    ctx.fillText(variant === "id" ? "DEMO ID PHOTO" : "DEMO LIVE SELFIE", w / 2, 16);
  }
  return extractDescriptorFromCanvas(canvas);
}

function drawFileToCanvas(file, canvas) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const size = Math.min(img.width, img.height);
      const sx = (img.width - size) / 2;
      const sy = (img.height - size) / 2;
      ctx.drawImage(img, sx, sy, size, size, 0, 0, canvas.width, canvas.height);
      resolve(extractDescriptorFromCanvas(canvas));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function clientCosine(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  const n = a.length;
  let meanA = 0, meanB = 0;
  for (let i = 0; i < n; i++) { meanA += a[i]; meanB += b[i]; }
  meanA /= n; meanB /= n;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - meanA, y = b[i] - meanB;
    dot += x * y; na += x * x; nb += y * y;
  }
  return na && nb ? Math.max(0, dot / (Math.sqrt(na) * Math.sqrt(nb))) : null;
}

function updateLocalMatchPreview() {
  const bar = document.getElementById("regMatchBar");
  if (!state.idFaceVector || !state.liveFaceVector) {
    bar.textContent = "Upload or generate both images to tally similarity.";
    return;
  }
  const sim = clientCosine(state.idFaceVector, state.liveFaceVector);
  const pct = Math.round((sim || 0) * 100);
  const pass = pct >= 72;
  bar.innerHTML = `Face Tally Similarity: <strong style="color:${pass ? "var(--emerald)" : "var(--danger)"};">${pct}% (${pass ? "MATCH ✓" : "BELOW 72% ✗"})</strong>`;
  document.getElementById("wStep3").classList.toggle("active", true);
}

function stopStream(streamKey) {
  if (state[streamKey]) {
    state[streamKey].getTracks().forEach(t => t.stop());
    state[streamKey] = null;
  }
}

// =========================================================================
// LANGUAGE, HUBS & APPLE MAPS
// =========================================================================
function applyLang() {
  const dict = I18N[state.lang] || I18N.en;
  document.querySelectorAll("[data-i18n]").forEach(el => {
    if (dict[el.dataset.i18n]) el.textContent = dict[el.dataset.i18n];
  });
}

function getHub(hubId) {
  return state.hubs.find(h => h.hub_id === hubId) || null;
}

function syncActiveStateFromPickup() {
  const p = getHub(document.getElementById("pickupHub").value);
  if (p && p.state) state.activeState = p.state;
  renderSafeHubChips();
}

function renderSafeHubChips() {
  const p = getHub(document.getElementById("pickupHub").value);
  const d = getHub(document.getElementById("dropHub").value);
  const el = document.getElementById("safeHubChips");
  if (!el || !p) return;
  const pFeats = (p.safe_features || ["Well-lit", "CCTV"]).slice(0, 3);
  const dFeats = d ? (d.safe_features || ["Well-lit"]).slice(0, 2) : [];
  el.innerHTML =
    `<span class="muted">Safe pickup:</span>` +
    pFeats.map(f => `<span class="safe-chip">✓ ${esc(f)}</span>`).join("") +
    (dFeats.length ? `<span style="display:inline-flex;align-items:center;gap:4px;"><span class="muted">Drop:</span><span class="badge">${esc(dFeats.join(" · "))}</span></span>` : "");
}

function populateHubSelects() {
  const makeOpts = sel => {
    if (!sel) return;
    sel.innerHTML = state.hubs.map(h =>
      `<option value="${h.hub_id}">${esc(h.city)} — ${esc(h.name)}</option>`
    ).join("");
  };
  ["pickupHub", "dropHub", "parcelPickup", "parcelDrop"].forEach(id => makeOpts(document.getElementById(id)));
  document.getElementById("pickupHub").value = "vitap-gate1";
  document.getElementById("dropHub").value = "vja-rly";
  document.getElementById("parcelPickup").value = "vitap-gate1";
  document.getElementById("parcelDrop").value = "vja-rly";

  document.getElementById("newTripCorridor").innerHTML = state.corridors.map(c =>
    `<option value="${c.id}">${esc(c.name)}</option>`
  ).join("");
  syncActiveStateFromPickup();
}

function refreshPersonaSelect() {
  const sel = document.getElementById("personaSelect");
  sel.innerHTML = state.users.map(u => {
    const tag = u.reg_no ? `${u.reg_no} · ${u.student_role || "Student"}` : (u.kyc_status === "VERIFIED" ? "Verified" : "Unverified");
    return `<option value="${u.user_id}">${esc(u.display_name)} (${tag})</option>`;
  }).join("");
  sel.value = state.personaId;
}

function renderRouteSheetExtras(meta) {
  const altBar = document.getElementById("amAltRouteBar");
  const stepsBox = document.getElementById("amStepsList");
  state.currentRouteMeta = meta || null;
  if (!meta) {
    altBar.classList.add("hidden"); altBar.innerHTML = "";
    stepsBox.classList.add("hidden"); stepsBox.innerHTML = "";
    return;
  }
  if (meta.alt_geometry && meta.alt_geometry.length > 2) {
    altBar.classList.remove("hidden");
    altBar.innerHTML = `
      <button class="am-alt-chip ${!state.useAltRoute ? "active" : ""}" data-route-choice="main">
        Fastest · ${fmtEta(meta.duration_min)} (${meta.distance_km} km)
      </button>
      <button class="am-alt-chip ${state.useAltRoute ? "active" : ""}" data-route-choice="alt">
        ${esc(meta.alt_label || "Alternate")} · ${fmtEta(meta.alt_duration_min)} (${meta.alt_distance_km} km)
      </button>`;
    altBar.querySelectorAll("[data-route-choice]").forEach(btn => {
      btn.addEventListener("click", () => {
        const useAlt = btn.dataset.routeChoice === "alt";
        state.useAltRoute = useAlt;
        if (riderMap) riderMap.useAlternateRoute(useAlt);
        const dur = useAlt ? meta.alt_duration_min : meta.duration_min;
        const km = useAlt ? meta.alt_distance_km : meta.distance_km;
        document.getElementById("amSheetEta").textContent = `${fmtEta(dur)} · ${km} km`;
        renderRouteSheetExtras(meta);
      });
    });
  } else {
    altBar.classList.add("hidden"); altBar.innerHTML = "";
  }
  const steps = meta.steps || [];
  stepsBox.innerHTML = steps.length
    ? steps.map((st, idx) => `<div class="am-step-row"><span><strong>${idx + 1}.</strong> ${esc(st.instruction)}</span><span class="am-step-meta">${st.distance_km} km · ${st.duration_min}m</span></div>`).join("")
    : `<div class="muted">No turn-by-turn steps available.</div>`;
}

function updateSheetForCorridor(corId) {
  const titleEl = document.getElementById("amSheetTitle");
  const etaEl = document.getElementById("amSheetEta");
  const subEl = document.getElementById("amSheetSub");
  state.useAltRoute = false;
  if (!corId || corId === "ALL") {
    titleEl.textContent = "VIT-AP Campus & Transit Network";
    etaEl.textContent = `${state.corridors.length} Routes`;
    etaEl.className = "badge badge-blue";
    subEl.textContent = "Tap a route pill or hub pin for curved directions, traffic, Safe Hub info & live GPS.";
    renderRouteSheetExtras(null);
    return;
  }
  const c = state.corridors.find(x => x.id === corId);
  const r = state.routes[corId];
  if (!c || !r) return;
  const totalToll = c.stops[c.stops.length - 1].cum_toll;
  titleEl.textContent = c.name;
  etaEl.textContent = `${fmtEta(r.duration_min)} · ${r.distance_km} km`;
  etaEl.className = "badge badge-blue";
  subEl.textContent = `${c.type} · Toll ₹${totalToll} · ${c.highlight}`;
  renderRouteSheetExtras(r);
}

function selectMapCorridor(corId, syncPickers = true) {
  state.activeMapCorridor = corId === "ALL" ? null : corId;
  state.useAltRoute = false;
  document.querySelectorAll("#corridorPillBar .am-pill").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.mapCor === corId);
  });
  if (riderMap) {
    riderMap.clearVehicle();
    if (corId === "ALL") riderMap.fitAll();
    else riderMap.focusCorridor(corId);
  }
  if (syncPickers && corId !== "ALL") {
    const c = state.corridors.find(x => x.id === corId);
    if (c && c.stops?.length >= 2) {
      document.getElementById("pickupHub").value = c.stops[0].hub_id;
      document.getElementById("dropHub").value = c.stops[c.stops.length - 1].hub_id;
      syncActiveStateFromPickup();
      fetchQuotes(true);
    }
  }
  updateSheetForCorridor(corId);
}

function initRiderAppleMap() {
  if (riderMap || typeof maplibregl === "undefined") return;
  riderMap = new VegaAppleMap("riderMap", {
    center: [80.58, 16.44],
    zoom: 10.2,
    mode: "light",
    onCorridorClick: id => selectMapCorridor(id),
    onHubClick: hub => {
      document.getElementById("pickupHub").value = hub.hub_id;
      syncActiveStateFromPickup();
      toast(`From set to ${hub.city} — ${hub.name}`);
    }
  });
  riderMap.setData({ corridors: state.corridors, routes: state.routes, hubs: state.hubs });
}

// =========================================================================
// 4-FACTOR STUDENT FAIR FARE (Distance + Traffic + Weather + Time)
// =========================================================================
async function loadLiveWeatherBadge() {
  try {
    const w = await api("/api/fare/weather");
    document.getElementById("weatherBadge").textContent =
      `${w.icon} ${w.label} · ${Math.round(w.temp_c)}°C${w.source === "open_meteo_live" ? " (Live)" : ""}`;
  } catch {
    document.getElementById("weatherBadge").textContent = "☀ Clear · Amaravati";
  }
}

async function fetchQuotes(skipMapFocus = false) {
  syncActiveStateFromPickup();
  const pickup = document.getElementById("pickupHub").value;
  const drop = document.getElementById("dropHub").value;
  const traffic = document.getElementById("trafficSel").value;
  const weather = document.getElementById("weatherSel").value;
  const timeSlot = document.getElementById("timeSel").value;
  const box = document.getElementById("quotesContainer");

  if (pickup === drop) {
    document.getElementById("quoteNote").textContent = "Choose different source and destination hubs.";
    box.innerHTML = "";
    return;
  }

  try {
    const [est, poly] = await Promise.all([
      api("/api/campus/fare-estimate", {
        method: "POST",
        body: JSON.stringify({ pickup_hub_id: pickup, drop_hub_id: drop, traffic, weather, time_slot: timeSlot })
      }),
      skipMapFocus
        ? Promise.resolve(null)
        : api("/api/route/polyline", {
            method: "POST",
            body: JSON.stringify({ pickup_hub_id: pickup, drop_hub_id: drop })
          }).catch(() => null)
    ]);

    state.lastFareEst = est;
    const f = est.factors;
    document.getElementById("fareBreakdownBox").innerHTML = `
      <div><strong>Formula:</strong> ${esc(est.formula)}</div>
      <div><strong>Distance:</strong> ${est.distance_km} km · <strong>Est. Time:</strong> ~${est.est_duration_min} min · <strong>Toll Share:</strong> ₹${est.toll_inr}</div>
      <div><strong>Traffic:</strong> ${esc(f.traffic.label)} (${f.traffic.mult}×) · <strong>Weather:</strong> ${f.weather.icon} ${esc(f.weather.label)} (${f.weather.mult}×) · <strong>Time:</strong> ${esc(f.time.label)} (${f.time.mult}×)</div>
      <div class="muted">${est.cap_applied ? "Student Fair-Cap active: multiplier clamped to 1.45× max (zero surge gouging)." : "Under 1.45× fair-share ceiling."}</div>
    `;

    if (!skipMapFocus && riderMap && poly && poly.geometry) {
      state.useAltRoute = false;
      if (poly.corridor_id && state.routes[poly.corridor_id]) {
        selectMapCorridor(poly.corridor_id, false);
      } else {
        state.activeMapCorridor = null;
        document.querySelectorAll("#corridorPillBar .am-pill").forEach(btn => btn.classList.remove("active"));
        riderMap.showCustomRoute(poly.geometry, {
          distance_km: poly.distance_km,
          duration_min: poly.duration_min,
          alt_geometry: poly.alt_geometry,
          alt_distance_km: poly.alt_distance_km,
          alt_duration_min: poly.alt_duration_min,
          alt_label: poly.alt_label
        });
        document.getElementById("amSheetTitle").textContent = `${est.pickup.city} → ${est.drop.city}`;
        document.getElementById("amSheetEta").textContent = `${fmtEta(poly.duration_min)} · ${poly.distance_km} km`;
        document.getElementById("amSheetEta").className = "badge badge-blue";
        document.getElementById("amSheetSub").textContent = `${est.pickup.name} → ${est.drop.name}`;
        renderRouteSheetExtras(poly);
      }
    }

    document.getElementById("quoteNote").textContent =
      `${est.pickup.city} → ${est.drop.city} · ${est.distance_km} km (~${est.est_duration_min} min) · Applied factor ${est.applied_multiplier}×`;

    const modeMap = { bike_pool: "bike", car_pool: "cab_mini", auto_meter: "auto", cab_pool: "cab_sedan" };
    box.innerHTML = est.modes.map(m => `
      <div class="quote-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">${esc(m.label)}</div>
            <div class="muted">${esc(m.note)}</div>
          </div>
          <div style="text-align:right;white-space:nowrap;flex-shrink:0;">
            <div style="font-weight:700;font-size:17px;" class="mono">₹${m.fare_inr}</div>
            <div class="muted">${m.savings_vs_solo_inr > 0 ? `Save ₹${m.savings_vs_solo_inr}` : "Metered"}</div>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between;">
          <span class="badge ${m.is_peer_pool ? "badge-emerald" : "badge-blue"}">${m.is_peer_pool ? "Student Cost-Share" : "0% Comm Backup"}</span>
          <button class="btn btn-primary btn-sm" data-book-instant="${modeMap[m.mode] || "auto"}">Book</button>
        </div>
      </div>
    `).join("");

    box.querySelectorAll("[data-book-instant]").forEach(btn => {
      btn.addEventListener("click", () => bookInstant(btn.dataset.bookInstant));
    });
  } catch (e) {
    document.getElementById("quoteNote").textContent = e.message;
    box.innerHTML = "";
  }
}

async function bookInstant(vClass) {
  syncActiveStateFromPickup();
  try {
    const ride = await api("/api/instant/book", {
      method: "POST",
      body: JSON.stringify({
        rider_id: state.personaId,
        pickup_hub_id: document.getElementById("pickupHub").value,
        drop_hub_id: document.getElementById("dropHub").value,
        vehicle_class: vClass,
        state_code: state.activeState,
        peak_demand: document.getElementById("trafficSel").value === "heavy"
      })
    });
    // Cache active Start PIN locally for low-network dead zones near Inavolu/Thullur
    try { localStorage.setItem("nivigate_last_pin", JSON.stringify({ ride_id: ride.ride_id, start_pin: ride.start_pin, pickup: ride.pickup_hub })); } catch {}
    toast(`Booked ${ride.ride_id}! Start PIN: ${ride.start_pin} (saved offline)`);
    loadInstantRides();
  } catch (e) { handleApiError(e); }
}

async function loadInstantRides() {
  const rides = await api("/api/instant/rides");
  const el = document.getElementById("instantRidesList");
  if (!rides.length) {
    el.innerHTML = `<div class="muted">No rides yet. Choose From → To and click "Calculate Fare &amp; Route" above.</div>`;
    return;
  }
  el.innerHTML = rides.slice(0, 6).map(r => {
    const graceMin = r.grace_until ? Math.max(0, Math.ceil((Number(r.grace_until) - Date.now()) / 60000)) : 0;
    const isBike = r.vehicle_class === "bike";
    return `
    <div class="card-subtle stack" style="gap:6px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;align-items:center;">
        <div><strong>${esc(r.ride_id)}</strong> · ${esc(r.vehicle_class.toUpperCase())} <span class="badge ${r.status === "COMPLETED" ? "badge-emerald" : "badge-warn"}">${esc(r.status)}</span> ${isBike && r.helmet_checked ? '<span class="badge badge-emerald">Helmet ✓</span>' : ''} ${r.status !== "COMPLETED" && graceMin > 0 ? `<span class="badge">Gate grace ${graceMin}m</span>` : ''}</div>
        <strong class="mono">₹${r.total_fare_inr}${r.tip_inr > 0 ? ` + ₹${r.tip_inr} tip` : ""}</strong>
      </div>
      <div class="muted">${esc(r.pickup_hub)} → ${esc(r.drop_hub)} (${r.distance_km} km) · Start PIN: <strong class="mono">${esc(r.start_pin)}</strong> (offline-ready) · Masked: <span class="mono">${esc(r.masked_call_pair)}</span></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${r.status !== "COMPLETED"
          ? `${isBike && !r.helmet_checked ? `<button class="btn btn-sm" data-helmet-ride="${r.ride_id}">Confirm Helmets</button>` : ''}
             <button class="btn btn-emerald btn-sm" data-complete-ride="${r.ride_id}">Complete Ride</button>
             <button class="btn btn-danger btn-sm" data-sos-ride="${r.ride_id}">Campus SOS / 112</button>`
          : `<button class="btn btn-primary btn-sm" data-tip-ride="${r.ride_id}">+ Tip ₹20 (Post-Trip)</button>`}
      </div>
    </div>`;
  }).join("");
  el.querySelectorAll("[data-helmet-ride]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/instant/${b.dataset.helmetRide}/helmet-check`, { method: "POST" });
    toast("Rider & pillion helmet check confirmed!"); loadInstantRides();
  }));
  el.querySelectorAll("[data-complete-ride]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/instant/${b.dataset.completeRide}/complete`, { method: "POST" });
    toast("Ride completed!"); loadInstantRides();
  }));
  el.querySelectorAll("[data-tip-ride]").forEach(b => b.addEventListener("click", async () => {
    await api(`/api/instant/${b.dataset.tipRide}/tip`, { method: "POST", body: JSON.stringify({ amount: 20 }) });
    toast("₹20 post-trip tip credited!"); loadInstantRides();
  }));
  el.querySelectorAll("[data-sos-ride]").forEach(b => b.addEventListener("click", async () => {
    const a = await api(`/api/instant/${b.dataset.sosRide}/sos`, { method: "POST" });
    toast(`SOS ${a.alert_id} sent to Campus Security & Trip Circle!`);
  }));
}

// =========================================================================
// TRACK 2: STUDENT CORRIDOR POOL (A->B->C + WAVES + LUGGAGE + TRAIN/FLIGHT)
// =========================================================================
const LUGGAGE_LABEL = { BACKPACK_ONLY: "Backpack Only", CABIN_BAG: "1 Cabin Bag", TROLLEY_2: "Trolley (1–2)" };

async function loadTravelGroups() {
  const el = document.getElementById("travelGroupsList");
  if (!el) return;
  try {
    const rows = await api("/api/campus/travel-groups");
    el.innerHTML = rows.length
      ? rows.map(g => `<span class="badge ${g.match_group_size >= 2 ? "badge-emerald" : "badge-blue"}">
          ${g.ref_type === "FLIGHT" ? "✈" : "🚆"} <strong>${esc(g.ref_code)}</strong> · ${esc(g.travel_date)} · ${esc(g.user_name)} (${esc(g.hostel_tag || "VIT-AP")}) · ${g.match_group_size >= 2 ? `${g.match_group_size} matched` : "1 waiting"}
        </span>`).join("")
      : `<span class="muted">No train/flight groups yet. Post your Train # or Flight # above!</span>`;
  } catch {
    el.innerHTML = `<span class="muted">Train/flight group list unavailable right now.</span>`;
  }
}

async function loadCorridorTrips() {
  loadTravelGroups();
  state.corridorTrips = await api("/api/corridors/trips");
  let visible = state.corridorTrips;
  if (state.waveFilter === "train_wave") visible = visible.filter(t => t.wave_tag === "train_wave" || t.corridor_id === "vitap-vja-stn");
  if (state.waveFilter === "women_night") visible = visible.filter(t => t.women_only);
  if (state.waveFilter === "nh65") visible = visible.filter(t => t.corridor_id === "nh65-hyd-vja");

  const list = document.getElementById("corridorTripsList");
  if (!visible.length) {
    list.innerHTML = `<div class="card muted">No student pools in this wave yet. Offer your empty seat above!</div>`;
    return;
  }

  list.innerHTML = visible.map(t => {
    const stops = t.stops;
    const stopMap = new Map(stops.map(s => [s.seq_idx, s]));
    const rows = [];
    for (let s = 1; s <= t.total_seats; s++) {
      const l0 = t.seat_inventory.find(i => i.seat_no === s && i.leg_idx === 0);
      const l1 = t.seat_inventory.find(i => i.seat_no === s && i.leg_idx === 1);
      const b0 = l0?.booking_id ? t.bookings.find(b => b.booking_id === l0.booking_id) : null;
      const b1 = l1?.booking_id ? t.bookings.find(b => b.booking_id === l1.booking_id) : null;
      const reused = b0 && b1 && b0.booking_id !== b1.booking_id;
      rows.push(`<tr>
        <td class="mono"><strong>Seat ${s}</strong>${reused ? ' <span class="badge badge-emerald">Reused</span>' : ''}</td>
        <td>${b0 ? `${esc(b0.rider_name)} (₹${Math.round(b0.final_fare_inr)})` : '<span class="muted">Free</span>'}</td>
        <td>${b1 ? `${esc(b1.rider_name)} (₹${Math.round(b1.final_fare_inr)})` : '<span class="muted">Free</span>'}</td>
      </tr>`);
    }
    const hostBadge = t.host.reg_no ? `${t.host.reg_no} · ${t.host.hostel_tag || "Campus"}` : (t.host.handle || "Verified");
    const lugText = LUGGAGE_LABEL[t.luggage_tier] || "Cabin Bag";
    return `<div class="card stack" style="gap:10px;">
      <div class="card-head" style="margin-bottom:0;">
        <div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
            <span class="badge badge-blue">${esc(t.corridor_code)}</span>
            <strong>${esc(t.corridor_name)}</strong>
            ${t.women_only ? '<span class="badge badge-emerald">Women-Only</span>' : ''}
            ${t.spare_helmet ? '<span class="badge badge-warn">Spare Helmet</span>' : ''}
            <span class="badge">${esc(lugText)}</span>
            ${t.transport_ref ? `<span class="badge badge-blue">#${esc(t.transport_ref)}</span>` : ''}
          </div>
          <div class="muted" style="margin-top:3px;">Host: <strong>${esc(t.host.display_name)}</strong> (${esc(hostBadge)}${t.host.trust_tier ? ` · ${esc(t.host.trust_tier.replace(/_/g, " "))}` : ""}) · ${t.host.safety_rating}★ · ${esc(t.departure_label)}</div>
        </div>
        <div style="text-align:right;">
          <div class="mono" style="font-weight:700;">₹${Math.round(t.stats.host_recovery_inr)} / ₹${Math.round(t.est_cost_cap_inr)} cap</div>
          <div class="muted">${t.stats.utilization_pct}% fill</div>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Seat</th><th>A→B (${esc(stopMap.get(1)?.city || "B")})</th><th>B→C (${esc(stopMap.get(2)?.city || "C")})</th></tr></thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:space-between;padding-top:8px;border-top:1px solid var(--border);">
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          <button class="btn btn-primary btn-sm" data-pool-book="${t.trip_id}|0|1">+ Book A→B</button>
          <button class="btn btn-primary btn-sm" data-pool-book="${t.trip_id}|1|2">+ Book B→C</button>
          <button class="btn btn-sm" data-pool-book="${t.trip_id}|0|2">+ Book A→C</button>
        </div>
        <button class="btn btn-danger btn-sm" data-host-cancel="${t.trip_id}">Host Cancel Fallback</button>
      </div>
    </div>`;
  }).join("");

  list.querySelectorAll("[data-pool-book]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const [tripId, fromSeq, toSeq] = btn.dataset.poolBook.split("|");
      const u = currentUser();
      const reqLuggage = document.getElementById("bookingLuggageSel")?.value || "BACKPACK_ONLY";
      try {
        const res = await api(`/api/corridors/trips/${tripId}/book`, {
          method: "POST",
          body: JSON.stringify({
            rider_user_id: state.personaId,
            rider_name: u?.display_name || "Student",
            from_seq: Number(fromSeq),
            to_seq: Number(toSeq),
            requested_luggage: reqLuggage
          })
        });
        toast(`Locked Seat ${res.booking.seat_no} (PIN ${res.booking.start_pin})!`);
        loadCorridorTrips();
      } catch (e) { handleApiError(e); }
    });
  });

  list.querySelectorAll("[data-host-cancel]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const fb = await api(`/api/corridors/trips/${btn.dataset.hostCancel}/host-cancel`, { method: "POST" });
      const el = document.getElementById("fallbackBanner");
      el.classList.remove("hidden");
      el.innerHTML = `<div class="card-head" style="margin-bottom:6px;"><strong style="color:var(--warn);">Backup Auto/Cab Activated (${fb.affected_riders} protected)</strong><button class="btn btn-sm" id="btnDismissFb">Dismiss</button></div><div class="muted">${esc(fb.escrow_refund)} + ₹${fb.reliability_credit_inr} credit applied.</div>`;
      document.getElementById("btnDismissFb")?.addEventListener("click", () => el.classList.add("hidden"));
    });
  });
}

// =========================================================================
// TRACK 3: HOSTEL PARCEL
// =========================================================================
async function loadParcels() {
  const rows = await api("/api/parcels");
  document.getElementById("parcelsList").innerHTML = rows.map(p => `
    <div class="card-subtle" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <div><strong>${esc(p.parcel_id)}</strong> · ${esc(p.item_category)} (${p.weight_kg} kg) <span class="badge ${p.status === "IN_TRANSIT" ? "badge-emerald" : "badge-warn"}">${esc(p.status)}</span>
      <div class="muted">${esc(p.pickup_hub)} → ${esc(p.drop_hub)} · Fee ₹${p.fee_inr}</div></div>
      ${p.status === "PENDING_PICKUP" ? `<button class="btn btn-primary btn-sm" data-accept-parcel="${p.parcel_id}">Accept</button>` : '<span class="muted">Assigned</span>'}
    </div>
  `).join("");
  document.querySelectorAll("[data-accept-parcel]").forEach(btn => {
    btn.addEventListener("click", async () => {
      await api(`/api/parcels/${btn.dataset.acceptParcel}/accept`, { method: "POST", body: JSON.stringify({ captain_id: "cap-1" }) });
      toast("Parcel accepted!"); loadParcels();
    });
  });
}

// =========================================================================
// PULSE BOARD & ZERO-NUMBER CHAT
// =========================================================================
function openShareCard(pulse) {
  const card = [
    `🎓 niviGate · VIT-AP Verified Ride Pulse`,
    `${pulse.origin_label} → ${pulse.dest_label}`,
    `Time: ${pulse.depart_window} · ${pulse.seats} seat(s) · ${pulse.visibility_gate === "WOMEN_ONLY" ? "Women-Only" : "VIT-AP Verified"}`,
    `"${pulse.raw_text.replace(/\d{5,}/g, "[hidden]")}"`,
    `Reply privately (no phone #): nivigate.app/p/${pulse.pulse_id}`
  ].join("\n");
  document.getElementById("shareCardText").value = card;
  document.getElementById("shareModal").classList.remove("hidden");
}

function startVoicePulse() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast("Voice input needs Chrome/Safari speech API — type or tap a sample!"); return; }
  const btn = document.getElementById("btnVoicePulse");
  const rec = new SR();
  rec.lang = state.lang === "te" ? "te-IN" : "en-IN";
  btn.textContent = "Listening…";
  rec.onresult = ev => {
    const t = ev.results?.[0]?.[0]?.transcript || "";
    const inp = document.getElementById("pulseInput");
    inp.value = t;
    inp.dispatchEvent(new Event("input"));
  };
  rec.onend = () => { btn.textContent = "🎤 Voice"; };
  try { rec.start(); } catch { btn.textContent = "🎤 Voice"; }
}

async function loadPulses() {
  const data = await api(`/api/pulses?viewer_id=${state.personaId}`);
  const feed = document.getElementById("pulseFeedList");
  const meta = document.getElementById("pulseFeedMeta");
  if (data.kyc_blocked) {
    meta.textContent = "Student ID verification required";
    feed.innerHTML = `<div class="card banner-warn" style="margin:0;"><strong>Verify VIT-AP ID &amp; Face First</strong><p class="muted" style="margin:4px 0 0;">Click <strong>Verify ID / Face</strong> above (or switch to a verified student) to view &amp; reply to Pulses.</p></div>`;
    document.getElementById("chatEmpty").classList.remove("hidden");
    document.getElementById("chatActive").classList.add("hidden");
    return;
  }
  meta.textContent = `${data.pulses.length} Pulses visible · ${data.hidden_count} private circle post(s) filtered`;
  feed.innerHTML = data.pulses.map(p => `
    <div class="card stack" style="gap:8px;border-color:${p.pulse_id === state.activePulseId ? "var(--ink)" : "var(--border)"};">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div><strong>${esc(p.author_name)}</strong> <span class="muted">${esc(p.author_handle)} · ${esc(p.author_badge)}</span></div>
        <span class="badge ${p.visibility_gate === "WOMEN_ONLY" ? "badge-emerald" : "badge-blue"}">${esc(p.visibility_gate)}</span>
      </div>
      <div style="font-size:13.5px;">${esc(p.raw_text)}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border);">
        <span class="muted"><strong style="color:var(--emerald);">${esc(p.intent_type)}</strong> · ${esc(p.origin_label)} → ${esc(p.dest_label)} · ${esc(p.depart_window)}</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm" data-share-pulse="${p.pulse_id}">Share Card</button>
          <button class="btn btn-primary btn-sm" data-open-pulse="${p.pulse_id}">Reply Privately</button>
        </div>
      </div>
    </div>
  `).join("");
  feed.querySelectorAll("[data-open-pulse]").forEach(b => b.addEventListener("click", () => openPulseThread(b.dataset.openPulse)));
  feed.querySelectorAll("[data-share-pulse]").forEach(b => b.addEventListener("click", () => {
    const p = data.pulses.find(x => x.pulse_id === b.dataset.sharePulse);
    if (p) openShareCard(p);
  }));
}

async function openPulseThread(pulseId) {
  state.activePulseId = pulseId;
  const { thread, pulse, messages } = await api(`/api/pulses/${pulseId}/thread`);
  state.activeThread = thread;
  if (socket) socket.emit("thread:join", thread.thread_id);
  document.getElementById("chatEmpty").classList.add("hidden");
  document.getElementById("chatActive").classList.remove("hidden");
  document.getElementById("chatScrubError").classList.add("hidden");
  document.getElementById("chatPeerName").textContent = `${thread.peer_name} · ${thread.peer_badge}`;
  document.getElementById("chatMeta").textContent = `${pulse.origin_label} → ${pulse.dest_label} · ${pulse.depart_window}`;
  const log = document.getElementById("chatLog");
  log.innerHTML = messages.map(m => {
    if (m.msg_type === "OFFER") {
      const meta = m.meta_json ? JSON.parse(m.meta_json) : {};
      return `<div class="offer-box"><strong>Cost-Share Offer Card</strong><span>${esc(meta.origin || pulse.origin_label)} → ${esc(meta.dest || pulse.dest_label)} · <strong>₹${meta.fare_inr || pulse.suggested_fare_inr}</strong></span>${thread.escrow_locked ? '<span style="color:var(--emerald);font-weight:700;">✓ Escrow Locked</span>' : `<button class="btn btn-emerald btn-sm" id="btnAcceptEscrow" style="align-self:flex-start;">Accept &amp; Hold in Escrow</button>`}</div>`;
    }
    return `<div class="bubble ${m.sender === "me" ? "bubble-me" : "bubble-peer"}">${esc(m.body)}</div>`;
  }).join("");
  log.scrollTop = log.scrollHeight;
  document.getElementById("btnAcceptEscrow")?.addEventListener("click", async () => {
    await api(`/api/threads/${thread.thread_id}/accept`, { method: "POST" });
    toast("Escrow locked! Start PIN + masked call ready.");
    openPulseThread(pulseId);
  });
  const escEl = document.getElementById("escrowBanner");
  if (thread.escrow_locked) {
    escEl.classList.remove("hidden");
    escEl.innerHTML = `<strong>Escrow Locked</strong> · Start PIN: <strong class="mono">${esc(thread.start_pin)}</strong> · Masked: <span class="mono">${esc(thread.masked_call_pair)}</span>`;
  } else escEl.classList.add("hidden");
}

async function sendChat(text) {
  if (!state.activeThread || !text.trim()) return;
  const errEl = document.getElementById("chatScrubError");
  try {
    await api(`/api/threads/${state.activeThread.thread_id}/messages`, { method: "POST", body: JSON.stringify({ sender: "me", body: text }) });
    errEl.classList.add("hidden");
    document.getElementById("chatInput").value = "";
    openPulseThread(state.activePulseId);
  } catch (e) {
    errEl.textContent = `Blocked (${e.data?.code || "PII"}): ${e.message}`;
    errEl.classList.remove("hidden");
  }
}

// =========================================================================
// ID & SAFETY VIEW
// =========================================================================
async function renderSafetyView() {
  const u = currentUser();
  if (!u) return;
  const rem = u.face_expires_at ? Number(u.face_expires_at) - Date.now() : 0;
  try {
    const impact = await api("/api/campus/welfare-impact");
    document.getElementById("welfareImpactKpis").innerHTML = [
      ["Student Savings", `₹${impact.estimated_student_savings_inr.toLocaleString("en-IN")}`, "vs solo auto/cab"],
      ["CO₂ Avoided", `${impact.estimated_co2_saved_kg} kg`, `${impact.shared_seat_bookings} shared seats`],
      ["Platform Margin", "₹0 (0%)", "Non-profit student welfare"],
      ["Cost-Share Cap", `${impact.max_cost_recovery_cap_pct}% max`, `${impact.total_students_verified} students verified`]
    ].map(([k, v, s]) => `<div class="card" style="background:var(--emerald-bg);border-color:#b8e1d3;"><div class="muted">${k}</div><div class="kpi-val" style="color:var(--emerald);">${esc(v)}</div><div class="muted">${esc(s)}</div></div>`).join("");
  } catch {}

  document.getElementById("safetyKpis").innerHTML = [
    ["Student ID", u.id_verified ? (u.reg_no || "Verified") : "Pending", u.semester_valid_until ? `Valid till ${u.semester_valid_until}` : "Re-verify each sem"],
    ["Trust Tier", (u.trust_tier || "UNVERIFIED").replace(/_/g, " "), `${(u.vouched_by || []).length} peer vouch(es)`],
    ["3h Face Timer", u.face_enrolled ? fmtRemaining(rem) : "Locked", "Re-check every 3 hrs"],
    ["Role / Vehicle", u.student_role || "TAKER", u.vehicle_reg || (u.dl_verified ? "DL Verified" : "Lift Taker")]
  ].map(([k, v, s]) => `<div class="card"><div class="muted">${k}</div><div class="kpi-val">${esc(v)}</div><div class="muted">${esc(s)}</div></div>`).join("");

  document.getElementById("myStudentCard").innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
      <strong>${esc(u.display_name)} (${esc(u.handle)})</strong>
      <span class="badge ${u.id_verified && rem > 0 ? "badge-emerald" : "badge-warn"}">${esc((u.trust_tier || "UNVERIFIED").replace(/_/g, " "))}</span>
    </div>
    <div class="muted">${u.uni_email ? esc(u.uni_email) : "No university email linked yet"} · ${u.email_otp_verified ? "Inbox OTP ✓" : "OTP pending"} · ${esc(u.hostel_tag || "Hostel unset")}</div>
    <div class="muted">Hash: <span class="mono">${esc(u.face_descriptor_hash || "—")}</span> · Spare Helmet: <strong>${u.spare_helmet ? "Yes" : "No"}</strong>${u.is_minor ? " · <strong>Minor (Parental Consent ✓)</strong>" : ""}</div>
  `;

  const circle = u.trip_circle || [];
  document.getElementById("safetyTripCircle").innerHTML = circle.length
    ? circle.map((c, idx) => `<span class="badge">${esc(c)} <button data-del-circle="${idx}" style="border:none;background:none;cursor:pointer;color:var(--danger);font-weight:700;">×</button></span>`).join("")
    : `<span class="muted">Add Amma/Dad, Roommate, or Warden contact.</span>`;
  document.getElementById("safetyTripCircle").querySelectorAll("[data-del-circle]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const next = circle.filter((_, i) => i !== Number(btn.dataset.delCircle));
      await api(`/api/users/${u.user_id}/trip-circle`, { method: "POST", body: JSON.stringify({ contacts: next }) });
      u.trip_circle = next;
      renderSafetyView();
    });
  });

  const [logs, reg] = await Promise.all([
    api(`/api/campus/face-logs/${u.user_id}`).catch(() => []),
    api("/api/campus/registry").catch(() => ({ students: [] }))
  ]);

  document.getElementById("faceLogsList").innerHTML = logs.length
    ? logs.map(l => `<div class="card-subtle" style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:12px;">
        <span><strong>${esc(l.check_type)}</strong> · ${esc(l.liveness_prompt || "")}</span>
        <span class="badge ${l.result === "PASS" ? "badge-emerald" : "badge-danger"}">${esc(l.result)} · ${Math.round((l.match_score || 0) * 100)}%</span>
      </div>`).join("")
    : `<div class="muted">No face check logs yet for this student. Run ID + Face Registration or Show Face Now.</div>`;

  state.registry = reg.students || [];
  document.getElementById("registryTableBody").innerHTML = state.registry.map(s => `<tr>
    <td class="mono"><strong>${esc(s.reg_no)}</strong></td>
    <td>${esc(s.full_name)}<div class="muted">${esc(s.uni_email)}</div></td>
    <td>${esc(s.school)} · ${s.batch_year}<div class="muted">${esc(s.hostel_tag)}</div></td>
    <td>${s.dl_valid ? `Giver · ${esc(s.vehicle_reg)}` : "Lift Taker"}</td>
    <td><span class="badge ${s.registry_status === "ACTIVE" ? "badge-emerald" : "badge-danger"}">${esc(s.registry_status)}</span></td>
    <td class="mono">${esc(s.valid_until)}</td>
  </tr>`).join("");
  loadGrievances();
}

async function loadGrievances() {
  const rows = await api("/api/grievances");
  document.getElementById("grievanceQueue").innerHTML = rows.map(g => `
    <div class="card-subtle stack" style="gap:4px;">
      <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;">
        <strong>${esc(g.case_id)} · ${esc(g.captain_name)}</strong>
        <span class="badge ${g.status === "REINSTATED" ? "badge-emerald" : "badge-warn"}">${esc(g.status)} · ≤${g.auto_hold_hours}h</span>
      </div>
      <div class="muted">${esc(g.reason)}</div>
      ${g.resolution_note ? `<div style="font-size:11.5px;color:var(--emerald);">✓ ${esc(g.resolution_note)}</div>` : `<button class="btn btn-emerald btn-sm" style="align-self:flex-start;" data-resolve-grv="${g.case_id}">Reinstate</button>`}
    </div>
  `).join("");
  document.querySelectorAll("[data-resolve-grv]").forEach(btn => {
    btn.addEventListener("click", async () => {
      await api(`/api/grievances/${btn.dataset.resolveGrv}/resolve`, { method: "POST", body: JSON.stringify({ status: "REINSTATED" }) });
      toast("Appeal resolved!"); loadGrievances();
    });
  });
}

// =========================================================================
// MODALS: 3-STEP STUDENT REGISTRATION & 3-HOUR LIVE FACE CHECK-IN
// =========================================================================
function toggleGiverFields() {
  const role = document.getElementById("regRole").value;
  document.getElementById("giverFields").classList.toggle("hidden", role === "TAKER");
}

function openRegisterModal() {
  document.getElementById("idCheckResult").textContent = "";
  document.getElementById("enrollResult").textContent = "";
  document.getElementById("wStep1").className = "w-step active";
  document.getElementById("wStep2").className = "w-step";
  document.getElementById("wStep3").className = "w-step";
  toggleGiverFields();
  document.getElementById("registerModal").classList.remove("hidden");
}

function openFaceRecheckModal() {
  const prompt = state.livenessPrompts[Math.floor(Math.random() * state.livenessPrompts.length)];
  document.getElementById("livenessPromptText").textContent = prompt;
  document.getElementById("recheckStatus").textContent = "";
  state.recheckVector = drawSyntheticPortrait(document.getElementById("recheckCanvas"), "selfie");
  document.getElementById("faceModal").classList.remove("hidden");
}

async function startCamera(videoEl, canvasEl, snapBtn, streamKey) {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("Camera unavailable in this browser — use Demo Selfie or file upload!");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 256, height: 256 } });
    state[streamKey] = stream;
    videoEl.srcObject = stream;
    videoEl.classList.remove("hidden");
    canvasEl.classList.add("hidden");
    snapBtn.classList.remove("hidden");
  } catch {
    toast("Camera permission declined — use Demo Selfie or file upload!");
  }
}

function snapCamera(videoEl, canvasEl, snapBtn, streamKey) {
  const ctx = canvasEl.getContext("2d");
  ctx.drawImage(videoEl, 0, 0, canvasEl.width, canvasEl.height);
  stopStream(streamKey);
  videoEl.classList.add("hidden");
  canvasEl.classList.remove("hidden");
  snapBtn.classList.add("hidden");
  return extractDescriptorFromCanvas(canvasEl);
}

// =========================================================================
// VIEW SWITCHING & INIT
// =========================================================================
function switchView(view) {
  state.activeView = view;
  document.querySelectorAll(".nav-tab, .mob-tab").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  ["ride", "pulse", "safety"].forEach(v => document.getElementById(`view-${v}`).classList.toggle("hidden", v !== view));
  if (view === "ride" && riderMap) setTimeout(() => riderMap.map.resize(), 60);
  if (view === "pulse") loadPulses();
  if (view === "safety") renderSafetyView();
}

function switchSub(sub) {
  state.activeSub = sub;
  document.querySelectorAll(".subtab").forEach(b => b.classList.toggle("active", b.dataset.sub === sub));
  ["instant", "pool", "parcel"].forEach(s => document.getElementById(`sub-${s}`).classList.toggle("hidden", s !== sub));
  if (sub === "instant" && riderMap) setTimeout(() => riderMap.map.resize(), 60);
  if (sub === "pool") loadCorridorTrips();
  if (sub === "parcel") loadParcels();
}

async function init() {
  const boot = await api("/api/bootstrap");
  state.corridors = boot.corridors;
  state.routes = boot.routes || {};
  state.hubs = boot.hubs;
  state.users = boot.users;
  state.captains = boot.captains;
  state.livenessPrompts = boot.liveness_prompts || state.livenessPrompts;
  if (!state.users.some(u => u.user_id === state.personaId)) state.personaId = state.users[0]?.user_id;

  refreshPersonaSelect();
  updateFacePill();
  setInterval(updateFacePill, 1000);
  populateHubSelects();
  initRiderAppleMap();
  loadLiveWeatherBadge();
  fetchQuotes(false);
  loadInstantRides();
  loadCorridorTrips();
  loadParcels();
  loadPulses();

  // Source -> Destination & Fare Factors
  ["pickupHub", "dropHub", "trafficSel", "weatherSel", "timeSel"].forEach(id => {
    document.getElementById(id).addEventListener("change", () => fetchQuotes(id !== "pickupHub" && id !== "dropHub"));
  });
  document.getElementById("btnSwapHubs").addEventListener("click", () => {
    const p = document.getElementById("pickupHub"), d = document.getElementById("dropHub");
    const tmp = p.value; p.value = d.value; d.value = tmp;
    syncActiveStateFromPickup(); fetchQuotes(false);
  });
  document.getElementById("btnGetQuotes").addEventListener("click", () => fetchQuotes(false));
  document.getElementById("btnToggleBreakdown").addEventListener("click", () => {
    const hidden = document.getElementById("fareBreakdownBox").classList.toggle("hidden");
    document.getElementById("btnToggleBreakdown").textContent = hidden ? "Why this fare? ▾" : "Why this fare? ▴";
  });

  // Apple Maps Controls
  document.querySelectorAll("#corridorPillBar .am-pill").forEach(btn => btn.addEventListener("click", () => selectMapCorridor(btn.dataset.mapCor)));
  document.getElementById("btnMap3D").addEventListener("click", e => { if (riderMap) e.currentTarget.classList.toggle("on", riderMap.toggle3D()); });
  document.getElementById("btnMapTheme").addEventListener("click", e => {
    if (!riderMap) return;
    const next = riderMap.mode === "light" ? "dark" : "light";
    riderMap.setTheme(next);
    document.getElementById("riderMapShell").classList.toggle("am-dark", next === "dark");
    e.currentTarget.textContent = next === "dark" ? "☀" : "☾";
  });
  document.getElementById("btnMapTraffic").addEventListener("click", e => { if (riderMap) e.currentTarget.classList.toggle("on", riderMap.toggleTraffic()); });
  document.getElementById("btnMapTolls").addEventListener("click", e => { if (riderMap) e.currentTarget.classList.toggle("on", riderMap.toggleTolls()); });
  document.getElementById("btnMapFit").addEventListener("click", () => selectMapCorridor("ALL"));
  document.getElementById("btnMapZoomIn").addEventListener("click", () => riderMap?.zoomIn());
  document.getElementById("btnMapZoomOut").addEventListener("click", () => riderMap?.zoomOut());
  document.getElementById("btnToggleSteps").addEventListener("click", () => {
    const hidden = document.getElementById("amStepsList").classList.toggle("hidden");
    document.getElementById("btnToggleSteps").textContent = hidden ? "Directions ▾" : "Directions ▴";
  });
  document.getElementById("btnSimGpsNormal").addEventListener("click", async () => {
    const corId = state.activeMapCorridor || "vitap-vja-stn";
    selectMapCorridor(corId);
    await api(`/api/corridors/${corId}/simulate-gps`, { method: "POST", body: JSON.stringify({ deviate: false }) });
    toast(`Live GPS active along ${corId.toUpperCase()}!`);
  });
  document.getElementById("btnSimGpsDeviate").addEventListener("click", async () => {
    const corId = state.activeMapCorridor || "vitap-vja-stn";
    selectMapCorridor(corId);
    await api(`/api/corridors/${corId}/simulate-gps`, { method: "POST", body: JSON.stringify({ deviate: true }) });
    toast(`Simulating off-route deviation (>1.5 km)!`);
  });
  document.getElementById("btnSheetPoolJump").addEventListener("click", () => switchSub("pool"));

  // Pool waves & offer form
  document.querySelectorAll("[data-wave-filter]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.waveFilter = btn.dataset.waveFilter;
      document.querySelectorAll("[data-wave-filter]").forEach(b => b.classList.toggle("festive-active", b === btn));
      loadCorridorTrips();
    });
  });
  document.getElementById("btnToggleOfferTrip").addEventListener("click", () => document.getElementById("offerTripForm").classList.toggle("hidden"));
  document.getElementById("btnCreateTrip").addEventListener("click", async () => {
    const cor = state.corridors.find(c => c.id === document.getElementById("newTripCorridor").value);
    try {
      await api("/api/corridors/trips", {
        method: "POST",
        body: JSON.stringify({
          host_user_id: state.personaId,
          corridor_id: document.getElementById("newTripCorridor").value,
          state_code: cor?.states?.[0] || "AP",
          vehicle_class: document.getElementById("newTripVehicle").value,
          total_seats: Number(document.getElementById("newTripSeats").value),
          luggage_tier: document.getElementById("newTripLuggageTier").value,
          transport_ref: document.getElementById("newTripRef").value,
          departure_label: document.getElementById("newTripTime").value,
          women_only: document.getElementById("newTripWomen").checked,
          spare_helmet: document.getElementById("newTripHelmet").checked,
          luggage_ok: document.getElementById("newTripLuggage").checked
        })
      });
      toast("Published student lift!");
      document.getElementById("offerTripForm").classList.add("hidden");
      loadCorridorTrips();
    } catch (e) { handleApiError(e); }
  });

  document.getElementById("btnJoinTravelGroup").addEventListener("click", async () => {
    try {
      const out = await api("/api/campus/travel-groups", {
        method: "POST",
        body: JSON.stringify({
          user_id: state.personaId,
          ref_type: document.getElementById("tgType").value,
          ref_code: document.getElementById("tgCode").value,
          travel_date: document.getElementById("tgDate").value,
          luggage_tier: document.getElementById("tgLuggage").value,
          note: document.getElementById("tgNote").value
        })
      });
      document.getElementById("tgCode").value = "";
      toast(`Posted #${out.ref_code}! ${out.match_group_size} student(s) matched on this trip.`);
      loadTravelGroups();
    } catch (e) { toast(e.message); }
  });

  // Parcel creation
  document.getElementById("btnCreateParcel").addEventListener("click", async () => {
    try {
      await api("/api/parcels", {
        method: "POST",
        body: JSON.stringify({
          state_code: "AP",
          pickup_hub: document.getElementById("parcelPickup").value,
          drop_hub: document.getElementById("parcelDrop").value,
          item_category: document.getElementById("parcelItem").value,
          weight_kg: Number(document.getElementById("parcelWeight").value),
          open_box_declared: document.getElementById("parcelOpenBox").checked
        })
      });
      toast("Hostel parcel posted!"); loadParcels();
    } catch (e) { toast(e.message); }
  });

  // Nav, Lang, Persona
  document.querySelectorAll(".nav-tab, .mob-tab").forEach(btn => btn.addEventListener("click", () => switchView(btn.dataset.view)));
  document.querySelectorAll(".subtab").forEach(btn => btn.addEventListener("click", () => switchSub(btn.dataset.sub)));
  document.getElementById("langSelect").addEventListener("change", e => { state.lang = e.target.value; applyLang(); });
  document.getElementById("personaSelect").addEventListener("change", e => {
    state.personaId = e.target.value;
    updateFacePill();
    loadPulses();
    if (state.activeView === "safety") renderSafetyView();
  });

  // Pulse Board + Voice + Chat
  document.getElementById("btnVoicePulse").addEventListener("click", startVoicePulse);
  document.getElementById("pulseInput").addEventListener("input", async e => {
    const val = e.target.value.trim();
    const prev = document.getElementById("pulsePreview");
    if (!val) { prev.textContent = ""; return; }
    const { parsed, scrub } = await api("/api/pulses/parse", { method: "POST", body: JSON.stringify({ text: val }) });
    prev.innerHTML = scrub.blocked
      ? `<span style="color:var(--danger);font-weight:600;">PII Warning: ${esc(scrub.reason)}</span>`
      : `Parsed: <strong>${esc(parsed.intent)}</strong> · ${esc(parsed.origin_label)} → ${esc(parsed.dest_label)} · ${esc(parsed.depart_window)} · ${parsed.seats} seat(s)${parsed.helmet_hint ? " · Helmet" : ""}${parsed.luggage_hint ? " · Luggage" : ""}`;
  });
  document.querySelectorAll("[data-sample-pulse]").forEach(btn => btn.addEventListener("click", () => {
    const inp = document.getElementById("pulseInput"); inp.value = btn.dataset.samplePulse; inp.dispatchEvent(new Event("input"));
  }));
  document.getElementById("btnPostPulse").addEventListener("click", async () => {
    const errEl = document.getElementById("pulseError");
    try {
      const created = await api("/api/pulses", {
        method: "POST",
        body: JSON.stringify({
          author_user_id: state.personaId,
          raw_text: document.getElementById("pulseInput").value,
          visibility_gate: document.getElementById("pulseGate").value
        })
      });
      errEl.classList.add("hidden"); document.getElementById("pulseInput").value = ""; document.getElementById("pulsePreview").textContent = "";
      toast("Campus Pulse published!"); await loadPulses(); openPulseThread(created.pulse_id);
    } catch (e) {
      if (e.data?.code === "FACE_RECHECK_REQUIRED") handleApiError(e);
      else { errEl.textContent = e.message; errEl.classList.remove("hidden"); }
    }
  });
  document.getElementById("btnSendChat").addEventListener("click", () => sendChat(document.getElementById("chatInput").value));
  document.getElementById("chatInput").addEventListener("keydown", e => { if (e.key === "Enter") sendChat(e.target.value); });
  document.querySelectorAll("[data-chat-test]").forEach(chip => chip.addEventListener("click", () => {
    document.getElementById("chatInput").value = chip.dataset.chatTest; sendChat(chip.dataset.chatTest);
  }));
  document.getElementById("btnSendOffer").addEventListener("click", async () => {
    if (!state.activeThread) return;
    await api(`/api/threads/${state.activeThread.thread_id}/offer`, { method: "POST" });
    openPulseThread(state.activePulseId);
  });

  // Safety tab buttons
  document.getElementById("btnOpenRegister").addEventListener("click", openRegisterModal);
  document.getElementById("btnLaunchWizard").addEventListener("click", openRegisterModal);
  document.getElementById("faceTimerPill").addEventListener("click", () => {
    const u = currentUser();
    if (!u || !u.face_enrolled) openRegisterModal();
    else openFaceRecheckModal();
  });
  document.getElementById("btnRecheckNow").addEventListener("click", openFaceRecheckModal);
  document.getElementById("btnExpireDemo").addEventListener("click", async () => {
    const out = await api("/api/campus/demo-expire-face", { method: "POST", body: JSON.stringify({ user_id: state.personaId }) });
    replaceUser(out.user);
    toast("Simulated 3-hour timeout! Try booking a ride or posting a Pulse to see the gate.");
  });
  document.getElementById("btnVouchStudent").addEventListener("click", async () => {
    try {
      const target = state.users.find(x => x.user_id !== state.personaId && x.user_id === "u-fresh-vitap") || state.users.find(x => x.user_id !== state.personaId);
      const out = await api("/api/campus/vouch", {
        method: "POST",
        body: JSON.stringify({ voucher_user_id: state.personaId, target_user_id: target.user_id })
      });
      replaceUser(out.user);
      toast(`Vouched for ${out.user.display_name}! Trust tier: ${out.trust_tier}`);
    } catch (e) { toast(e.message); }
  });
  document.getElementById("btnDeleteFace").addEventListener("click", async () => {
    const out = await api(`/api/campus/face-data/${state.personaId}`, { method: "DELETE" });
    replaceUser(out.user);
    toast("DPDP Erasure complete: enrolled face hash & logs deleted.");
  });
  document.getElementById("btnAddCircle").addEventListener("click", async () => {
    const val = document.getElementById("newCircleContact").value.trim();
    const u = currentUser();
    if (!val || !u) return;
    const next = [...(u.trip_circle || []), val];
    await api(`/api/users/${u.user_id}/trip-circle`, { method: "POST", body: JSON.stringify({ contacts: next }) });
    u.trip_circle = next;
    document.getElementById("newCircleContact").value = "";
    renderSafetyView();
    toast("Campus Trip Circle contact added!");
  });

  // Registration Modal Wizard (Zero-IT Edu-Email OTP + Minor Consent + Dup Lock)
  document.getElementById("btnCloseRegister").addEventListener("click", () => {
    stopStream("liveStream");
    document.getElementById("registerModal").classList.add("hidden");
  });
  document.getElementById("regRole").addEventListener("change", toggleGiverFields);
  document.getElementById("regMinorChk").addEventListener("change", e => {
    document.getElementById("minorFields").classList.toggle("hidden", !e.target.checked);
  });
  document.getElementById("btnSendEduOtp").addEventListener("click", async () => {
    const st = document.getElementById("eduOtpStatus");
    try {
      const out = await api("/api/campus/send-edu-otp", {
        method: "POST",
        body: JSON.stringify({ user_id: state.personaId, uni_email: document.getElementById("regEmailInput").value })
      });
      if (out.demo_otp) document.getElementById("eduOtpInput").value = out.demo_otp;
      st.textContent = out.demo_otp ? `Demo OTP: ${out.demo_otp}` : "Sent!";
      toast("University email OTP issued (zero-IT inbox check).");
    } catch (e) { st.textContent = e.message; }
  });
  document.getElementById("btnVerifyEduOtp").addEventListener("click", async () => {
    const st = document.getElementById("eduOtpStatus");
    try {
      const out = await api("/api/campus/verify-edu-otp", {
        method: "POST",
        body: JSON.stringify({ user_id: state.personaId, otp: document.getElementById("eduOtpInput").value })
      });
      replaceUser(out.user);
      st.innerHTML = `<span style="color:var(--emerald);font-weight:700;">Inbox ✓</span>`;
      toast("Institutional email verified without university IT API!");
    } catch (e) { st.textContent = e.message; }
  });
  document.querySelectorAll("[data-demo-id]").forEach(btn => {
    btn.addEventListener("click", () => {
      const [reg, email, role, veh] = btn.dataset.demoId.split("|");
      document.getElementById("regNoInput").value = reg;
      document.getElementById("regEmailInput").value = email;
      document.getElementById("regRole").value = role;
      document.getElementById("regVehicleInput").value = veh || "";
      document.getElementById("regDlChk").checked = Boolean(veh);
      toggleGiverFields();
    });
  });
  document.getElementById("btnCheckUniId").addEventListener("click", async () => {
    const resEl = document.getElementById("idCheckResult");
    try {
      const out = await api("/api/campus/verify-id", {
        method: "POST",
        body: JSON.stringify({
          user_id: state.personaId,
          reg_no: document.getElementById("regNoInput").value,
          uni_email: document.getElementById("regEmailInput").value,
          role: document.getElementById("regRole").value,
          vehicle_reg: document.getElementById("regVehicleInput").value,
          has_dl: document.getElementById("regDlChk").checked,
          verification_mode: "independent"
        })
      });
      state.verifiedRegRecord = out.record;
      document.getElementById("wStep1").className = "w-step done";
      document.getElementById("wStep2").className = "w-step done";
      document.getElementById("wStep3").className = "w-step active";
      resEl.innerHTML = `<span style="color:var(--emerald);font-weight:700;">✓ Valid &amp; Unclaimed (${esc(out.source)}):</span> ${esc(out.record.full_name)} (${esc(out.record.school)} · ${out.record.batch_year})${out.record.dl_verified ? " · DL/RC ✓" : ""}`;
    } catch (e) {
      state.verifiedRegRecord = null;
      resEl.innerHTML = `<span style="color:var(--danger);font-weight:700;">✗ Rejected (${esc(e.data?.code || "ERR")}):</span> ${esc(e.message)}`;
    }
  });
  document.getElementById("idPhotoInput").addEventListener("change", async e => {
    const f = e.target.files?.[0]; if (!f) return;
    const match = f.name.match(/\b(\d{2}[A-Za-z]{3}\d{4})\b/);
    if (match && !document.getElementById("regNoInput").value) {
      document.getElementById("regNoInput").value = match[1].toUpperCase();
    }
    state.idFaceVector = await drawFileToCanvas(f, document.getElementById("idFaceCanvas"));
    updateLocalMatchPreview();
  });
  document.getElementById("livePhotoInput").addEventListener("change", async e => {
    const f = e.target.files?.[0]; if (!f) return;
    state.liveFaceVector = await drawFileToCanvas(f, document.getElementById("liveFaceCanvas"));
    updateLocalMatchPreview();
  });
  document.getElementById("btnDemoIdFace").addEventListener("click", () => {
    state.idFaceVector = drawSyntheticPortrait(document.getElementById("idFaceCanvas"), "id");
    updateLocalMatchPreview();
  });
  document.getElementById("btnDemoLiveMatch").addEventListener("click", () => {
    state.liveFaceVector = drawSyntheticPortrait(document.getElementById("liveFaceCanvas"), "selfie");
    updateLocalMatchPreview();
  });
  document.getElementById("btnDemoLiveMismatch").addEventListener("click", () => {
    state.liveFaceVector = drawSyntheticPortrait(document.getElementById("liveFaceCanvas"), "mismatch");
    updateLocalMatchPreview();
  });
  document.getElementById("btnStartRegCam").addEventListener("click", () =>
    startCamera(document.getElementById("regVideo"), document.getElementById("liveFaceCanvas"), document.getElementById("btnSnapRegCam"), "liveStream"));
  document.getElementById("btnSnapRegCam").addEventListener("click", () => {
    state.liveFaceVector = snapCamera(document.getElementById("regVideo"), document.getElementById("liveFaceCanvas"), document.getElementById("btnSnapRegCam"), "liveStream");
    updateLocalMatchPreview();
  });
  document.getElementById("btnEnrollFace").addEventListener("click", async () => {
    const outEl = document.getElementById("enrollResult");
    try {
      const out = await api("/api/campus/enroll-face", {
        method: "POST",
        body: JSON.stringify({
          user_id: state.personaId,
          reg_no: document.getElementById("regNoInput").value,
          uni_email: document.getElementById("regEmailInput").value,
          role: document.getElementById("regRole").value,
          vehicle_reg: document.getElementById("regVehicleInput").value,
          has_dl: document.getElementById("regDlChk").checked,
          spare_helmet: document.getElementById("regHelmetChk").checked,
          dpdp_consent: document.getElementById("dpdpConsentChk").checked,
          is_minor: document.getElementById("regMinorChk").checked,
          parental_consent: document.getElementById("parentalConsentChk").checked,
          guardian_contact: document.getElementById("guardianContactInput").value,
          verification_mode: "independent",
          id_face_vector: state.idFaceVector,
          live_face_vector: state.liveFaceVector
        })
      });
      replaceUser(out.user);
      outEl.innerHTML = `<span style="color:var(--emerald);font-weight:700;">✓ Verified (${out.match_pct}% face match · ${esc(out.trust_tier)})!</span> 3-hour session unlocked.`;
      toast(`Welcome ${out.user.display_name}! ID & Face verified for 3 hours.`);
      loadPulses();
      setTimeout(() => document.getElementById("registerModal").classList.add("hidden"), 900);
    } catch (e) {
      outEl.innerHTML = `<span style="color:var(--danger);font-weight:700;">✗ ${esc(e.message)}</span>`;
    }
  });

  // 3-Hour Face Re-Check Modal
  document.getElementById("btnCloseFaceModal").addEventListener("click", () => {
    stopStream("recheckStream");
    document.getElementById("faceModal").classList.add("hidden");
  });
  document.getElementById("btnStartRecheckCam").addEventListener("click", () =>
    startCamera(document.getElementById("recheckVideo"), document.getElementById("recheckCanvas"), document.getElementById("btnSnapRecheckCam"), "recheckStream"));
  document.getElementById("btnSnapRecheckCam").addEventListener("click", () => {
    state.recheckVector = snapCamera(document.getElementById("recheckVideo"), document.getElementById("recheckCanvas"), document.getElementById("btnSnapRecheckCam"), "recheckStream");
  });
  document.getElementById("btnDemoRecheckSelfie").addEventListener("click", () => {
    state.recheckVector = drawSyntheticPortrait(document.getElementById("recheckCanvas"), "selfie");
  });
  document.getElementById("recheckFileInput").addEventListener("change", async e => {
    const f = e.target.files?.[0]; if (!f) return;
    state.recheckVector = await drawFileToCanvas(f, document.getElementById("recheckCanvas"));
  });
  document.getElementById("btnSubmitRecheck").addEventListener("click", async () => {
    const st = document.getElementById("recheckStatus");
    try {
      const out = await api("/api/campus/recheck-face", {
        method: "POST",
        body: JSON.stringify({
          user_id: state.personaId,
          live_face_vector: state.recheckVector,
          liveness_prompt: document.getElementById("livenessPromptText").textContent,
          liveness_confirmed: document.getElementById("livenessChk").checked
        })
      });
      replaceUser(out.user);
      toast(`Live face verified (${out.match_pct}%) — 3h timer reset!`);
      document.getElementById("faceModal").classList.add("hidden");
    } catch (e) {
      st.innerHTML = `<span style="color:var(--danger);font-weight:700;">✗ ${esc(e.message)}</span>`;
    }
  });

  // Share Modal
  document.getElementById("btnCloseShare").addEventListener("click", () => document.getElementById("shareModal").classList.add("hidden"));
  document.getElementById("btnCopyShare").addEventListener("click", async () => {
    const ta = document.getElementById("shareCardText");
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand("copy"); }
    toast("Share card copied (zero mobile # included)!");
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  }

  // Offline Corridor Maps Pack Manager
  const btnDlPack = document.getElementById("btnDownloadOfflinePack");
  const btnClrPack = document.getElementById("btnClearOfflinePack");
  const packStatus = document.getElementById("offlinePackStatus");
  const packPrev = document.getElementById("offlinePreviewBox");
  function refreshOfflinePackUI() {
    if (!window.NiviOfflineMaps || !packStatus) return;
    const p = window.NiviOfflineMaps.readPack();
    if (p) {
      packStatus.textContent = `✓ Saved offline (${p.corridor_count} corridors, ${p.hub_count} hubs, ${window.NiviOfflineMaps.formatBytes(p.size_bytes)}) · ${new Date(p.downloaded_at).toLocaleString()}`;
      window.NiviOfflineMaps.renderOfflineCorridorSvg(packPrev, "vitap-vja-stn");
    } else {
      packStatus.textContent = "Download VIT-AP routes, Safe Meet Hubs & turn-by-turn steps while online.";
      if (packPrev) packPrev.innerHTML = "";
    }
  }
  refreshOfflinePackUI();
  btnDlPack?.addEventListener("click", async () => {
    try {
      btnDlPack.disabled = true;
      await window.NiviOfflineMaps.downloadCorridorPack(msg => { if (packStatus) packStatus.textContent = msg; });
      refreshOfflinePackUI();
      toast("Offline corridor map pack saved!");
    } catch (e) {
      toast(e.message);
      refreshOfflinePackUI();
    } finally {
      btnDlPack.disabled = false;
    }
  });
  btnClrPack?.addEventListener("click", async () => {
    await window.NiviOfflineMaps?.clearCorridorPack();
    refreshOfflinePackUI();
    toast("Offline map cache cleared.");
  });

  // Multilingual AI Support Bot Drawer (English / తెలుగు / हिन्दी)
  const supFab = document.getElementById("btnSupportFab");
  const supDrawer = document.getElementById("supportDrawer");
  const supClose = document.getElementById("btnCloseSupport");
  const supMsgs = document.getElementById("supportMessages");
  const supInput = document.getElementById("supportInput");
  const supSend = document.getElementById("btnSendSupport");
  const supLang = document.getElementById("supportLang");
  const supChips = document.getElementById("supportChips");

  function addSupportBubble(role, text, isCritical) {
    if (!supMsgs) return;
    const div = document.createElement("div");
    div.className = `support-msg ${role === "user" ? "user" : "bot"}${isCritical ? " critical" : ""}`;
    div.textContent = String(text || "").replace(/\*\*/g, "");
    supMsgs.appendChild(div);
    supMsgs.scrollTop = supMsgs.scrollHeight;
  }

  function renderSupportSuggestions(items) {
    if (!supChips) return;
    supChips.innerHTML = (items || []).map(q => `<button type="button" class="chip" data-sup-q="${esc(q)}">${esc(q)}</button>`).join("");
    supChips.querySelectorAll("[data-sup-q]").forEach(b => {
      b.addEventListener("click", () => sendSupportMessage(b.dataset.supQ));
    });
  }

  async function sendSupportMessage(overrideText) {
    const text = (overrideText ?? supInput?.value ?? "").trim();
    if (!text) return;
    if (supInput) supInput.value = "";
    addSupportBubble("user", text, false);
    if (!navigator.onLine) {
      addSupportBubble("bot", "You're offline. For emergencies call 112 immediately. Reconnect to reach niviGate Assist.", true);
      return;
    }
    try {
      const data = await api("/api/support/chat", {
        method: "POST",
        body: JSON.stringify({ user_id: state.personaId || "u-guest", message: text, lang: supLang?.value || undefined })
      });
      const extra = data.ticket_id ? `\n[Ticket ${data.ticket_id} opened]` : "";
      addSupportBubble("bot", `${data.reply}${extra}`, data.priority === "CRITICAL");
      renderSupportSuggestions(data.suggestions);
    } catch (e) {
      addSupportBubble("bot", "Support assistant temporarily busy. For emergencies call 112.", true);
    }
  }

  supFab?.addEventListener("click", () => {
    supDrawer?.classList.toggle("hidden");
    if (supMsgs && supMsgs.children.length === 0) {
      addSupportBubble("bot", "Hi! Ask in English, తెలుగు, or हिन्दी about ID/Face Check, Offline Maps, Fair Fare, Luggage, or type SOS for instant escalation.", false);
      renderSupportSuggestions(["Verify ID & Face Check", "ఆఫ్‌లైన్ మ్యాప్స్", "किराया कैसे बनता है", "SOS"]);
    }
  });
  supClose?.addEventListener("click", () => supDrawer?.classList.add("hidden"));
  supSend?.addEventListener("click", () => sendSupportMessage());
  supInput?.addEventListener("keydown", e => { if (e.key === "Enter") sendSupportMessage(); });
}

init().catch(err => {
  console.error(err);
  toast("Failed to connect to backend API: " + err.message);
});
