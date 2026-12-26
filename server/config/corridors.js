/**
 * Real VIT-AP University (Amaravati) & AP/TG A -> B -> C Virtual-Stop Corridors.
 * Primary launch focus: VIT-AP students travelling to Vijayawada Railway Station,
 * Guntur, Gannavaram Airport, AP Secretariat, and weekend Hyderabad convoys.
 */

const CORRIDORS = [
  {
    id: "vitap-vja-stn",
    code: "VIT-VJA",
    name: "VIT-AP Gate 1 → Tadepalli → Vijayawada Rly Stn / PNBS",
    states: ["AP"],
    type: "Daily Student Train & Bus Link",
    highlight: "#1 campus route · Catch 6 AM trains & evening APSRTC buses",
    solo_cab_rate_km: 20.0,
    stops: [
      { seq: 0, code: "A", hub_id: "vitap-gate1", name: "VIT-AP Main Gate 1 (Inavolu)", city: "VIT-AP", state: "AP", lat: 16.4959, lng: 80.5008, cum_km: 0, cum_toll: 0, safe_features: ["Campus Guard 24×7", "CCTV", "Well-lit"] },
      { seq: 1, code: "B", hub_id: "tadepalli-var", name: "Undavalli / Tadepalli / Varadhi", city: "Tadepalli", state: "AP", lat: 16.4806, lng: 80.6020, cum_km: 13, cum_toll: 0, safe_features: ["Well-lit", "CCTV", "Bus Bay"] },
      { seq: 2, code: "C", hub_id: "vja-rly", name: "Vijayawada Jn Railway Station", city: "VJA Station", state: "AP", lat: 16.5186, lng: 80.6199, cum_km: 21, cum_toll: 0, safe_features: ["RPF Police 24×7", "CCTV", "Prepaid Auto"] }
    ]
  },
  {
    id: "vitap-gnt-cap",
    code: "VIT-GNT",
    name: "VIT-AP Gate 1 → Mangalagiri / AIIMS → Guntur",
    states: ["AP"],
    type: "Day-Scholar & Weekend Route",
    highlight: "Connects day scholars & hospital/exam trips along NH-16",
    solo_cab_rate_km: 18.5,
    stops: [
      { seq: 0, code: "A", hub_id: "vitap-gate1", name: "VIT-AP Main Gate 1 (Inavolu)", city: "VIT-AP", state: "AP", lat: 16.4959, lng: 80.5008, cum_km: 0, cum_toll: 0, safe_features: ["Campus Guard 24×7", "CCTV", "Well-lit"] },
      { seq: 1, code: "B", hub_id: "mgl-it", name: "Mangalagiri / AIIMS / IT Park", city: "Mangalagiri", state: "AP", lat: 16.4307, lng: 80.5680, cum_km: 17, cum_toll: 0, safe_features: ["Hospital Gate", "Well-lit", "CCTV"] },
      { seq: 2, code: "C", hub_id: "gnt-bus", name: "Guntur Bus Stand / Lodge Ctr", city: "Guntur", state: "AP", lat: 16.3067, lng: 80.4365, cum_km: 37, cum_toll: 20, safe_features: ["Well-lit", "CCTV", "RTC Stand"] }
    ]
  },
  {
    id: "vitap-vga-air",
    code: "VIT-VGA",
    name: "VIT-AP Gate 1 → Benz Circle → Gannavaram Airport (VGA)",
    states: ["AP"],
    type: "Flight & Break Luggage Pool",
    highlight: "Beat ₹1,200+ solo airport cabs · Share sedan boot space",
    solo_cab_rate_km: 21.0,
    stops: [
      { seq: 0, code: "A", hub_id: "vitap-gate1", name: "VIT-AP Main Gate 1 (Inavolu)", city: "VIT-AP", state: "AP", lat: 16.4959, lng: 80.5008, cum_km: 0, cum_toll: 0, safe_features: ["Campus Guard 24×7", "CCTV", "Well-lit"] },
      { seq: 1, code: "B", hub_id: "vja-benz", name: "Vijayawada Benz Circle", city: "Benz Circle", state: "AP", lat: 16.4989, lng: 80.6540, cum_km: 22, cum_toll: 0, safe_features: ["Well-lit", "Police Aid", "CCTV"] },
      { seq: 2, code: "C", hub_id: "vga-airport", name: "Vijayawada Airport (Gannavaram)", city: "VGA Airport", state: "AP", lat: 16.5304, lng: 80.7968, cum_km: 41, cum_toll: 45, safe_features: ["CISF 24×7", "CCTV", "Pickup Lane"] }
    ]
  },
  {
    id: "vitap-internal",
    code: "CAMPUS",
    name: "VIT-AP Hostels (LH-1 / MH-2) → AB-1 / CB → AP Secretariat",
    states: ["AP"],
    type: "Campus & Secretariat Quick Pool",
    highlight: "Fast 2-wheeler & auto share for classes, groceries & buses",
    solo_cab_rate_km: 22.0,
    stops: [
      { seq: 0, code: "A", hub_id: "vitap-hostels", name: "VIT-AP Hostels (MH-2 / LH-1 Bay)", city: "Hostels", state: "AP", lat: 16.4941, lng: 80.4992, cum_km: 0, cum_toll: 0, safe_features: ["Warden Desk", "CCTV", "Well-lit"] },
      { seq: 1, code: "B", hub_id: "vitap-cb", name: "VIT-AP Central Block (AB-1/AB-2)", city: "Central Block", state: "AP", lat: 16.4969, lng: 80.5015, cum_km: 1, cum_toll: 0, safe_features: ["Campus Guard", "Well-lit", "Wi-Fi"] },
      { seq: 2, code: "C", hub_id: "ap-sec", name: "AP Secretariat (Velagapudi Bus Pt)", city: "Secretariat", state: "AP", lat: 16.5060, lng: 80.5260, cum_km: 4.5, cum_toll: 0, safe_features: ["Police Checkpost", "CCTV", "Bus Stop"] }
    ]
  },
  {
    id: "nh65-hyd-vja",
    code: "NH-65",
    name: "Hyderabad → Suryapet → Vijayawada / VIT-AP",
    states: ["TG", "AP"],
    type: "Weekend & Sankranti Home Convoy",
    highlight: "Top student weekend/festival corridor · Split ₹380 FASTag toll",
    solo_cab_rate_km: 18.0,
    stops: [
      { seq: 0, code: "A", hub_id: "hyd-lb", name: "LB Nagar Metro / Ring Rd", city: "Hyderabad", state: "TG", lat: 17.3457, lng: 78.5522, cum_km: 0, cum_toll: 0, safe_features: ["Well-lit", "CCTV", "Metro Exit"] },
      { seq: 1, code: "B", hub_id: "suryapet-bus", name: "Suryapet Bypass Hub", city: "Suryapet", state: "TG", lat: 17.1353, lng: 79.6239, cum_km: 136, cum_toll: 215, safe_features: ["CCTV", "Fuel Bunk", "Washrooms"] },
      { seq: 2, code: "C", hub_id: "vja-pnbs", name: "Vijayawada PNBS / Benz Circle", city: "Vijayawada", state: "AP", lat: 16.5062, lng: 80.6480, cum_km: 272, cum_toll: 380, safe_features: ["Well-lit", "CCTV", "RTC Police Post"] }
    ]
  },
  {
    id: "tg-orr-it-rgia",
    code: "TG-ORR",
    name: "Miyapur → Gachibowli → RGIA Airport",
    states: ["TG"],
    type: "Hyderabad IT & Airport Extension",
    highlight: "Available for VIT-AP students flying via Hyderabad",
    solo_cab_rate_km: 21.0,
    stops: [
      { seq: 0, code: "A", hub_id: "hyd-miyapur", name: "Miyapur Metro / Kondapur Hub", city: "Hyderabad", state: "TG", lat: 17.4969, lng: 78.3614, cum_km: 0, cum_toll: 0, safe_features: ["Well-lit", "CCTV", "Metro Gate"] },
      { seq: 1, code: "B", hub_id: "hyd-gachibowli", name: "Gachibowli / Financial Dist.", city: "Hyderabad", state: "TG", lat: 17.4401, lng: 78.3489, cum_km: 11, cum_toll: 0, safe_features: ["Well-lit", "IT Park Security", "CCTV"] },
      { seq: 2, code: "C", hub_id: "hyd-rgia", name: "RGIA Shamshabad Airport Bay", city: "Shamshabad", state: "TG", lat: 17.2403, lng: 78.4294, cum_km: 44, cum_toll: 85, safe_features: ["24×7 Police", "CCTV", "Pickup Bay"] }
    ]
  },
  {
    id: "nh163-hyd-wgl",
    code: "NH-163",
    name: "Uppal → Bhongir (Yadadri) → Warangal",
    states: ["TG"],
    type: "Telangana Regional Express",
    highlight: "Popular student & weekend family corridor",
    solo_cab_rate_km: 17.5,
    stops: [
      { seq: 0, code: "A", hub_id: "hyd-uppal", name: "Uppal Ring Rd Metro", city: "Hyderabad", state: "TG", lat: 17.4058, lng: 78.5591, cum_km: 0, cum_toll: 0, safe_features: ["Well-lit", "CCTV", "Metro Exit"] },
      { seq: 1, code: "B", hub_id: "bhongir-exit", name: "Bhongir / Yadadri Bypass", city: "Bhongir", state: "TG", lat: 17.5105, lng: 78.8889, cum_km: 48, cum_toll: 65, safe_features: ["Fuel Bunk", "CCTV", "Washrooms"] },
      { seq: 2, code: "C", hub_id: "wgl-kazipet", name: "Kazipet / Hanamkonda Hub", city: "Warangal", state: "TG", lat: 17.9784, lng: 79.5125, cum_km: 142, cum_toll: 165, safe_features: ["Well-lit", "Rail Station", "CCTV"] }
    ]
  }
];

// Flat list of hubs for Source -> Destination pickers
const HUBS = (() => {
  const map = new Map();
  for (const c of CORRIDORS) {
    for (const s of c.stops) {
      if (!map.has(s.hub_id)) {
        map.set(s.hub_id, {
          hub_id: s.hub_id,
          name: s.name,
          city: s.city,
          state: s.state,
          lat: s.lat,
          lng: s.lng,
          safe_features: s.safe_features || ["Well-lit"],
          corridor_id: c.id
        });
      }
    }
  }
  // Extra day-scholar hub (Tenali)
  if (!map.has("tenali-stn")) {
    map.set("tenali-stn", {
      hub_id: "tenali-stn",
      name: "Tenali Railway Station",
      city: "Tenali",
      state: "AP",
      lat: 16.2430,
      lng: 80.6400,
      safe_features: ["RPF Post", "Well-lit", "CCTV"],
      corridor_id: "vitap-gnt-cap"
    });
  }
  return Array.from(map.values());
})();

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return +(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 1.24).toFixed(1);
}

module.exports = { CORRIDORS, HUBS, haversineKm };
