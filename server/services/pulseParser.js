/**
 * Lightweight NLP/regex parser for natural-language Campus & Corridor Pulses.
 * Supports English AND Telugu-transliterated ("Tinglish") student messages, e.g.:
 *   - "Anyone going from VIT-AP MH-2 to Vijayawada Railway Station at 6am?"
 *   - "Evaraina Uppal nunchi Warangal ki 7:30am ki velthunnara? 2 seats"
 *   - "Leaving VIT-AP Gate 1 to Gannavaram airport 5pm, luggage ok"
 */

const { HUBS, CORRIDORS } = require("../config/corridors");

const KNOWN_PLACES = [
  { keys: ["mh-1", "mh-2", "mh1", "mh2", "lh-1", "lh-2", "lh1", "lh2", "hostel", "hostels"], hub_id: "vitap-hostels", label: "VIT-AP Hostels (MH/LH)" },
  { keys: ["ab-1", "ab-2", "ab1", "ab2", "central block", "academic block", " cb "], hub_id: "vitap-cb", label: "VIT-AP Central Block" },
  { keys: ["vit-ap", "vitap", "gate 1", "inavolu", "campus"], hub_id: "vitap-gate1", label: "VIT-AP Gate 1" },
  { keys: ["secretariat", "velagapudi"], hub_id: "ap-sec", label: "AP Secretariat" },
  { keys: ["tadepalli", "undavalli", "varadhi"], hub_id: "tadepalli-var", label: "Tadepalli / Varadhi" },
  { keys: ["railway station", "rly stn", "vja station", "vijayawada station", "junction"], hub_id: "vja-rly", label: "Vijayawada Rly Stn" },
  { keys: ["gannavaram", "vga", "vijayawada airport"], hub_id: "vga-airport", label: "Gannavaram Airport (VGA)" },
  { keys: ["benz circle"], hub_id: "vja-benz", label: "Vijayawada Benz Circle" },
  { keys: ["tenali"], hub_id: "tenali-stn", label: "Tenali Station" },
  { keys: ["gachibowli", "financial district", "hitec", "hi-tech", "madhapur", "raidurg"], hub_id: "hyd-gachibowli", label: "Gachibowli / Financial Dist." },
  { keys: ["miyapur", "kondapur", "kukatpally"], hub_id: "hyd-miyapur", label: "Miyapur / Kondapur" },
  { keys: ["shamshabad", "rgia"], hub_id: "hyd-rgia", label: "RGIA Shamshabad Airport" },
  { keys: ["lb nagar", "lbnagar", "hyderabad", "hyd", "hayathnagar"], hub_id: "hyd-lb", label: "Hyderabad (LB Nagar)" },
  { keys: ["suryapet"], hub_id: "suryapet-bus", label: "Suryapet Bypass" },
  { keys: ["vijayawada", "vja", "bezawada", "pnbs"], hub_id: "vja-pnbs", label: "Vijayawada (PNBS)" },
  { keys: ["uppal"], hub_id: "hyd-uppal", label: "Uppal Metro" },
  { keys: ["bhongir", "yadadri", "bhuvanagiri"], hub_id: "bhongir-exit", label: "Bhongir / Yadadri" },
  { keys: ["warangal", "kazipet", "hanamkonda", "wgl"], hub_id: "wgl-kazipet", label: "Warangal / Kazipet" },
  { keys: ["guntur", "gnt"], hub_id: "gnt-bus", label: "Guntur Hub" },
  { keys: ["mangalagiri", "aiims"], hub_id: "mgl-it", label: "Mangalagiri IT / AIIMS" }
];

function parsePulseIntent(rawText) {
  const text = String(rawText || "").trim();
  const lower = ` ${text.toLowerCase()} `;

  const found = [];
  for (const place of KNOWN_PLACES) {
    let bestIdx = -1;
    for (const k of place.keys) {
      const idx = lower.indexOf(k);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) bestIdx = idx;
    }
    if (bestIdx !== -1 && !found.some(f => f.place.hub_id === place.hub_id)) {
      found.push({ idx: bestIdx, place });
    }
  }
  found.sort((a, b) => a.idx - b.idx);
  if (found.length >= 3 && found[0].place.hub_id === "vitap-gate1" &&
      (found[1].place.hub_id === "vitap-hostels" || found[1].place.hub_id === "vitap-cb")) {
    found.shift();
  }
  const hasSpecificVja = found.some(f => f.place.hub_id === "vja-rly" || f.place.hub_id === "vga-airport");
  if (hasSpecificVja) {
    const idxPnbs = found.findIndex(f => f.place.hub_id === "vja-pnbs");
    if (idxPnbs !== -1) found.splice(idxPnbs, 1);
  }

  let originLabel = found[0]?.place.label || "VIT-AP Gate 1";
  let destLabel = found[1]?.place.label || "Destination Hub";
  let originHubId = found[0]?.place.hub_id || null;
  let destHubId = found[1]?.place.hub_id || null;

  if (found.length < 2) {
    const enMatch = text.match(/from\s+([A-Za-z0-9\-][A-Za-z0-9\s\-]{1,22}?)\s+to\s+([A-Za-z0-9\-][A-Za-z0-9\s\-]{1,22}?)(?:\s+(?:at|around|by|on|tomorrow|today|for|\d)|[?!,.]|$)/i);
    const teMatch = text.match(/([A-Za-z][A-Za-z\s\-]{2,18}?)\s+(?:nunchi|nundi)\s+([A-Za-z][A-Za-z\s\-]{2,18}?)\s+(?:ki|ku|varaku|at|\d|$)/i);
    const m = enMatch || teMatch;
    if (m) {
      originLabel = m[1].trim();
      destLabel = m[2].trim();
    }
  }

  const timeMatch = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/i);
  const departWindow = timeMatch ? timeMatch[1].toUpperCase().replace(/\s+/, " ") : "Flexible";

  let dayHint = "Today";
  if (/\b(tomorrow|repu|tmrw)\b/i.test(lower)) dayHint = "Tomorrow";
  else if (/\b(friday|saturday|sunday|weekend)\b/i.test(lower)) dayHint = "This Weekend";

  const seatMatch = text.match(/(\d)\s*(?:seat|seats|ppl|people|members|pillion)/i);
  const seats = seatMatch ? Math.min(4, Math.max(1, Number(seatMatch[1]))) : 1;

  const isOffering = /\b(offer|offering|leaving|driving|spare seat|empty seat|starting|velthunna|vacant|seats available|car undi|bike undi|helmet extra|lift available)\b/i.test(lower);
  const intent = isOffering ? "OFFERING" : "SEEKING";

  const womenOnlyHint = /\b(women\s*only|female\s*only|ladies\s*only|girls\s*only|lh\s*girls)\b/i.test(lower);
  const luggageHint = /\b(luggage|suitcase|trolley|bag|airport|train)\b/i.test(lower);
  const helmetHint = /\b(helmet|extra helmet|spare helmet)\b/i.test(lower);

  let corridorId = null;
  if (originHubId && destHubId) {
    const cor = CORRIDORS.find(c =>
      c.stops.some(s => s.hub_id === originHubId) && c.stops.some(s => s.hub_id === destHubId)
    );
    if (cor) corridorId = cor.id;
  }

  return {
    origin_label: originLabel,
    dest_label: destLabel,
    origin_hub_id: originHubId,
    dest_hub_id: destHubId,
    corridor_id: corridorId,
    depart_window: departWindow,
    day_hint: dayHint,
    seats,
    intent,
    women_only_hint: womenOnlyHint,
    luggage_hint: luggageHint,
    helmet_hint: helmetHint,
    known_hubs_count: HUBS.length
  };
}

module.exports = { parsePulseIntent };
