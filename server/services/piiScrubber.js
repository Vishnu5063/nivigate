/**
 * Server-side Anti-Leakage & Anti-Scam PII Scrubber.
 * Blocks phone numbers (raw, spaced, dotted, Indic numerals, spelled-out EN/HI/TE/TA words),
 * UPI handles, and external messaging redirects (wa.me, t.me, shortlinks) on the Open Pulse
 * Board and pre-escrow 1:1 private chat to uphold DPDP Act 2023 privacy & platform safety.
 */

const INDIC_DIGIT_MAP = {
  // Telugu (AP & Telangana priority!)
  "౦":"0","౧":"1","౨":"2","౩":"3","౪":"4","౫":"5","౬":"6","౭":"7","౮":"8","౯":"9",
  // Devanagari (Hindi)
  "०":"0","१":"1","२":"2","३":"3","४":"4","५":"5","६":"6","७":"7","८":"8","९":"9",
  // Tamil
  "௦":"0","௧":"1","௨":"2","௩":"3","௪":"4","௫":"5","௬":"6","௭":"7","௮":"8","௯":"9",
  // Kannada
  "೦":"0","೧":"1","೨":"2","೩":"3","೪":"4","೫":"5","೬":"6","೭":"7","೮":"8","೯":"9"
};

const WORD_DIGITS = new Set([
  // English
  "zero","oh","one","two","three","four","five","six","seven","eight","nine",
  "double","triple",
  // Telugu transliterated (AP / TG)
  "sunna","okati","okkat","rendu","moodu","mudu","naalugu","nalugu","aidu","aaru","aru","edu","yedu","enimidi","tommidi",
  // Hindi transliterated
  "shunya","ek","do","teen","char","chaar","paanch","panch","chhe","che","saat","aath","nau",
  // Tamil transliterated
  "poojyam","onnu","moonu","naalu","anju","ezhu","ettu","onbadhu"
]);

const BROKER_KEYWORDS = [
  "tempo traveller", "commission agent", "bulk booking", "travel agency",
  "daily cab service", "whatsapp group join", "call for best rate"
];

function normalizeText(input) {
  return String(input || "")
    .normalize("NFKC")
    .split("")
    .map(ch => INDIC_DIGIT_MAP[ch] ?? ch)
    .join("");
}

function scrubMessage(rawText) {
  const original = String(rawText || "").trim();
  if (!original) {
    return { blocked: true, code: "EMPTY", reason: "Message cannot be empty." };
  }
  const norm = normalizeText(original);

  // 1. External chat redirects / invite links
  if (/\b(wa\.me|whatsapp\.com|chat\.whatsapp|t\.me|telegram\.me|bit\.ly|tinyurl\.com|call\s+me\s+on\s+wa)\b/i.test(norm)) {
    return {
      blocked: true,
      code: "EXTERNAL_LINK",
      reason: "External WhatsApp/Telegram or shortlink blocked before booking. Stay in-app for ₹5L PA cover & escrow."
    };
  }

  // 2. UPI handles (blocks advance-UPI scams!)
  if (/[a-z0-9._-]{2,}@(ok(?:axis|hdfcbank|icici|sbi)|ybl|ibl|axl|paytm|upi|apl|fbl|kotak|ptsbi|pthdfc|pingpay)/i.test(norm)) {
    return {
      blocked: true,
      code: "UPI_HANDLE",
      reason: "Direct UPI ID blocked. Never pay an advance off-app — accept the structured Offer Card to lock funds safely in escrow."
    };
  }

  // 3. Phone number detection after stripping separators & zero-width chars
  const compact = norm.replace(/[\u200B-\u200D\uFEFF\s\-._()*#/+:,]+/g, "");
  if (/(?:^|\D)(?:91)?[6-9]\d{8,}(?:\D|$)/.test(compact) || /\d{10,}/.test(compact)) {
    return {
      blocked: true,
      code: "PHONE_RAW",
      reason: "Phone number detected (including spaced, dotted, or Telugu/Hindi numeral formats). Mobile numbers stay hidden on this platform."
    };
  }

  // 4. Spelled-out / mixed word-digit evasion (EN / Telugu / Hindi / Tamil)
  const tokens = norm.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  let streak = 0;
  let maxStreak = 0;
  for (const tok of tokens) {
    if (WORD_DIGITS.has(tok) || /^\d+$/.test(tok)) {
      if (tok === "double" || tok === "triple") {
        streak += 1;
      } else if (/^\d+$/.test(tok)) {
        streak += Math.min(tok.length, 10);
      } else {
        streak += 1;
      }
      if (streak > maxStreak) maxStreak = streak;
    } else {
      streak = 0;
    }
  }
  if (maxStreak >= 6) {
    return {
      blocked: true,
      code: "PHONE_OBFUSCATED",
      reason: "Obfuscated phone number detected (spelled-out English/Telugu/Hindi digits). Keep conversation in-app."
    };
  }

  // 5. Email address leakage check
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(norm)) {
    return {
      blocked: true,
      code: "EMAIL_PII",
      reason: "Personal email address blocked to prevent off-platform contact harvesting."
    };
  }

  // 6. Soft broker/tout flag (does NOT auto-ban; routes to Human-First review!)
  const lower = norm.toLowerCase();
  const brokerFlag = BROKER_KEYWORDS.some(k => lower.includes(k));

  return {
    blocked: false,
    brokerFlag,
    cleanText: original
  };
}

module.exports = { scrubMessage, normalizeText };
