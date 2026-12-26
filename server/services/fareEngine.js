/**
 * Transparent 4-Factor Student Fair-Fare Engine
 * Inputs: Distance (km), Traffic, Weather (live Open-Meteo w/ graceful fallback), Time of Day
 * Guardrail: Peer-to-peer student pool multiplier is HARD-CAPPED at 1.45x (non-profit cost-share).
 */

const VITAP_COORDS = { lat: 16.4959, lng: 80.5008 };
let WEATHER_CACHE = { ts: 0, data: null };

const TRAFFIC_PROFILES = {
  smooth: { label: "Smooth", mult: 1.0, desc: "Free-flowing Amaravati/NH-16 roads" },
  moderate: { label: "Moderate", mult: 1.12, desc: "Junction/Varadhi slowdowns" },
  heavy: { label: "Heavy", mult: 1.26, desc: "Peak rush / railway crossing / jam" }
};

const WEATHER_PROFILES = {
  clear: { label: "Clear", mult: 1.0, icon: "☀", desc: "Dry road conditions" },
  heatwave: { label: "Hot (>38°C)", mult: 1.08, icon: "🌡", desc: "Peak Amaravati afternoon heat" },
  fog: { label: "Morning Fog", mult: 1.10, icon: "🌫", desc: "Reduced visibility near fields" },
  light_rain: { label: "Light Rain", mult: 1.14, icon: "🌦", desc: "Wet roads & slower speeds" },
  heavy_rain: { label: "Heavy Rain", mult: 1.24, icon: "🌧", desc: "Waterlogging & high demand" }
};

const TIME_PROFILES = {
  off_peak: { label: "Off-Peak (11 AM–4 PM)", mult: 0.95, desc: "5% midday student discount" },
  standard: { label: "Standard Day", mult: 1.0, desc: "Regular campus hours" },
  class_rush: { label: "Class / Train Rush", mult: 1.10, desc: "7:30–10 AM or 4:30–8 PM peak" },
  late_night: { label: "Late Night (10 PM–5 AM)", mult: 1.18, desc: "Night safety allowance" }
};

function inferTimeSlot(istHourOverride = null) {
  let hour = istHourOverride;
  if (hour === null || hour === undefined || Number.isNaN(Number(hour))) {
    // Convert UTC to IST (+5:30)
    const now = new Date();
    const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
    hour = Math.floor(istMinutes / 60);
  } else {
    hour = ((Number(hour) % 24) + 24) % 24;
  }
  if (hour >= 22 || hour < 5) return { key: "late_night", hour, ...TIME_PROFILES.late_night };
  if ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 20)) return { key: "class_rush", hour, ...TIME_PROFILES.class_rush };
  if (hour >= 11 && hour < 16) return { key: "off_peak", hour, ...TIME_PROFILES.off_peak };
  return { key: "standard", hour, ...TIME_PROFILES.standard };
}

function inferTrafficFromHour(timeKey) {
  if (timeKey === "class_rush") return "moderate";
  return "smooth";
}

function mapOpenMeteoCode(code, tempC) {
  if ([63, 65, 81, 82, 95, 96, 99].includes(code)) return "heavy_rain";
  if ([51, 53, 55, 61, 80].includes(code)) return "light_rain";
  if ([45, 48].includes(code)) return "fog";
  if (tempC >= 38) return "heatwave";
  return "clear";
}

async function getVitapWeather() {
  const now = Date.now();
  if (WEATHER_CACHE.data && now - WEATHER_CACHE.ts < 300000) return WEATHER_CACHE.data;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${VITAP_COORDS.lat}&longitude=${VITAP_COORDS.lng}&current=temperature_2m,weather_code,precipitation`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const json = await res.json();
      const cur = json.current || {};
      const key = mapOpenMeteoCode(cur.weather_code, cur.temperature_2m || 30);
      const data = {
        source: "open_meteo_live",
        condition: key,
        temp_c: cur.temperature_2m ?? 29,
        precip_mm: cur.precipitation ?? 0,
        ...WEATHER_PROFILES[key],
        updated_at: new Date().toISOString()
      };
      WEATHER_CACHE = { ts: now, data };
      return data;
    }
  } catch (_) {
    // Graceful fallback below
  }
  const fallback = {
    source: "fallback_amaravati",
    condition: "clear",
    temp_c: 29,
    precip_mm: 0,
    ...WEATHER_PROFILES.clear,
    updated_at: new Date().toISOString()
  };
  WEATHER_CACHE = { ts: now, data: fallback };
  return fallback;
}

function calculateStudentFare({ distance_km, traffic = "auto", weather = "clear", time_slot = "auto", ist_hour = null, vehicle_class = "bike_pool", toll_inr = 0 }) {
  const distKm = Math.max(1.5, Number(distance_km || 5));
  const timeInfo = time_slot && TIME_PROFILES[time_slot]
    ? { key: time_slot, hour: ist_hour, ...TIME_PROFILES[time_slot] }
    : inferTimeSlot(ist_hour);
  const trafficKey = traffic && TRAFFIC_PROFILES[traffic] ? traffic : inferTrafficFromHour(timeInfo.key);
  const weatherKey = weather && WEATHER_PROFILES[weather] ? weather : "clear";

  const tProf = TRAFFIC_PROFILES[trafficKey];
  const wProf = WEATHER_PROFILES[weatherKey];

  // Uncapped product vs Student Fair-Cap (1.45x max so peer rides never gouge!)
  const rawMult = +(tProf.mult * wProf.mult * timeInfo.mult).toFixed(3);
  const cappedMult = Math.min(1.45, Math.max(0.90, rawMult));
  const capApplied = rawMult > 1.45;

  const rateMap = {
    bike_pool: { label: "Student Bike Pillion", base: 12, per_km: 3.4, seats: 1, note: "Helmet required · Peer cost-share" },
    car_pool: { label: "Student Car Seat", base: 20, per_km: 4.5, seats: 3, note: "Shared fuel + FASTag split" },
    auto_meter: { label: "Auto Fallback (0% Comm)", base: 28, per_km: 12.0, seats: 3, note: "Commercial meter backup" },
    cab_pool: { label: "Shared Cab / Sedan", base: 40, per_km: 14.5, seats: 4, note: "Station / airport luggage friendly" }
  };

  const modes = Object.entries(rateMap).map(([key, cfg]) => {
    const distancePart = +(distKm * cfg.per_km).toFixed(2);
    const baseAndDist = +(cfg.base + distancePart).toFixed(2);
    const tollShare = cfg.seats > 0 && toll_inr > 0 ? +(toll_inr / (key === "car_pool" || key === "cab_pool" ? 3 : 1)).toFixed(0) : 0;
    const isPeer = key === "bike_pool" || key === "car_pool";
    const dynamicFare = Math.round(baseAndDist * cappedMult) + tollShare;
    const soloAutoRef = Math.round(35 + distKm * 18);
    return {
      mode: key,
      label: cfg.label,
      note: cfg.note,
      is_peer_pool: isPeer,
      base_inr: cfg.base,
      distance_inr: Math.round(distancePart),
      toll_share_inr: tollShare,
      multiplier: cappedMult,
      fare_inr: dynamicFare,
      savings_vs_solo_inr: Math.max(0, soloAutoRef - dynamicFare)
    };
  });

  const estMin = distKm > 60
    ? Math.round((distKm * 0.82 + 12) * tProf.mult)
    : Math.round((distKm * 2.1 + 5) * tProf.mult * (weatherKey === "heavy_rain" ? 1.18 : 1.0));

  return {
    distance_km: distKm,
    est_duration_min: estMin,
    selected_mode: vehicle_class,
    factors: {
      traffic: { key: trafficKey, ...tProf },
      weather: { key: weatherKey, ...wProf },
      time: timeInfo
    },
    raw_multiplier: rawMult,
    applied_multiplier: cappedMult,
    cap_applied: capApplied,
    formula: `(Base + Distance) × Traffic ${tProf.mult}× × Weather ${wProf.mult}× × Time ${timeInfo.mult}×${capApplied ? " [capped at 1.45×]" : ""}`,
    modes,
    options: {
      traffic: Object.entries(TRAFFIC_PROFILES).map(([k, v]) => ({ key: k, ...v })),
      weather: Object.entries(WEATHER_PROFILES).map(([k, v]) => ({ key: k, ...v })),
      time: Object.entries(TIME_PROFILES).map(([k, v]) => ({ key: k, ...v }))
    }
  };
}

module.exports = {
  VITAP_COORDS,
  TRAFFIC_PROFILES,
  WEATHER_PROFILES,
  TIME_PROFILES,
  getVitapWeather,
  calculateStudentFare
};
