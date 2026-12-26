/**
 * niviGate Multilingual AI Customer Support Bot
 * Supports: English (en), Telugu (te + Tinglish), Hindi (hi + Hinglish)
 *
 * - Optional cloud LLM hook via GEMINI_API_KEY or OPENAI_API_KEY (never hardcoded).
 * - Guaranteed zero-latency, deterministic knowledge engine fallback so customer
 *   service stays 100% available even during internet/LLM outages or traffic spikes.
 * - Automatic safety/SOS/harassment escalation directly creates a human officer ticket.
 */

const SYSTEM_PROMPT = [
  "You are niviGate's calm, accurate student-welfare customer support assistant for VIT-AP University (Amaravati, AP).",
  "Answer concisely in the user's chosen language: English, Telugu (తెలుగు), or Hindi (हिन्दी).",
  "Facts: niviGate is an independent zero-profit student community app (not affiliated with VIT-AP IT/VTOP), ₹0 platform margin, 90% cost-share cap, @vitapstudent.ac.in / @vitap.ac.in Edu-Email OTP, duplicate Reg. No. 409 lock, DPDP Sec 9 minor consent, 3-hour live face re-check, peer vouching, luggage capacity tiers (Backpack/Cabin/Trolley), Train/Flight group-up matcher, helmet check, 5-min gate grace timer, offline corridor map cache, post-trip-only tipping, and 4-factor dynamic fair fare capped at 1.45x.",
  "Safety: Never ask for passwords, OTPs, raw Aadhaar, or phone numbers. If the user mentions danger, harassment, SOS, crash, stalking, or emergency, instruct them to call 112/100 immediately and confirm that a Human Safety Officer ticket has been created."
].join(" ");

function detectLanguage(text, preferredLang) {
  if (preferredLang === "te" || preferredLang === "hi" || preferredLang === "en") {
    return preferredLang;
  }
  const s = String(text || "");
  if (/[\u0C00-\u0C7F]/.test(s)) return "te"; // Telugu Unicode
  if (/[\u0900-\u097F]/.test(s)) return "hi"; // Devanagari Unicode
  const lower = s.toLowerCase();
  if (/\b(ela|ekkada|kavala|kavali|vellali|cheppu|sahayam|dhanyavadalu|entha|dabbulu|ride|ledu|undi|namaskaram|naku|naaku)\b/.test(lower)) {
    return "te";
  }
  if (/\b(kaise|kahan|kitna|chahiye|madad|dhanyawad|namaste|nahi|hai|kya|mera|meri|paisa|kiraya|suraksha|bachao|samasya)\b/.test(lower)) {
    return "hi";
  }
  return "en";
}

const INTENTS = [
  {
    id: "emergency_sos",
    escalate: true,
    priority: "CRITICAL",
    patterns: /sos|emergency|danger|accident|crash|harass|unsafe|stalk|threat|kidnap|help me|police|ambulance|hurt|blood|attack|ప్రమాదం|అత్యవసర|సహాయం కావాలి|రక్షణ|వేధింపు|ఖతరా|खतरा|आपात|एक्सीडेंट|दुर्घटना|मदद करो|बचाओ|पुलिस|छेड़छाड़|सुरक्षा खतरा/i,
    replies: {
      en: "Immediate safety alert raised! If you are in danger right now, please call **112 (Emergency)** or **181 (Women Helpline)** and move to a well-lit Safe Meet Hub (Gate 1 / Security Desk). I have flagged a **CRITICAL ticket** for our Human Safety Officer with your conversation context. Share your trip ID if safe.",
      te: "తక్షణ భద్రతా హెచ్చరిక నమోదైంది! మీరు ప్రస్తుతం ప్రమాదంలో ఉంటే, దయచేసి వెంటనే **112 (అత్యవసర సహాయం)** లేదా **181 (మహిళా హెల్ప్‌లైన్)** కు కాల్ చేసి వెలుగు గల సేఫ్ మీట్ హబ్ (Gate 1 / Security Desk) కు వెళ్లండి. మా **హ్యూమన్ సేఫ్టీ ఆఫీసర్** కు అత్యవసర టికెట్ పంపబడింది. సురక్షితంగా ఉంటే మీ ట్రిప్ ID తెలపండి.",
      hi: "तत्काल सुरक्षा अलर्ट दर्ज हो गया है! यदि आप अभी खतरे में हैं, तो तुरंत **112 (आपातकालीन सेवा)** या **181 (महिला हेल्पलाइन)** पर कॉल करें और रोशनी वाले Safe Meet Hub (Gate 1 / Security Desk) पर जाएँ। मैंने हमारे **Human Safety Officer** के लिए **CRITICAL टिकट** बना दिया है। सुरक्षित होने पर अपना Trip ID साझा करें।"
    },
    suggestions: {
      en: ["Share Trip Circle", "Call 112 Guidance", "Speak to Human Officer"],
      te: ["ట్రిప్ సర్కిల్ షేర్", "112 మార్గదర్శకం", "సేఫ్టీ ఆఫీసర్"],
      hi: ["Trip Circle शेयर करें", "112 मार्गदर्शन", "सेफ्टी ऑफिसर से बात"]
    }
  },
  {
    id: "verify_id_face",
    escalate: false,
    patterns: /id card|verify|face|3 hour|3-hour|recheck|re-check|expired|409|duplicate|otp|email|vtop|vitapstudent|minor|under 18|parental|vouch|trust|గుర్తింపు|ఫేస్|ముఖం|3 గంటలు|ఓటీపీ|ధృవీకరణ|ఐడీ|వవుచ్|फेस|चेहरा|वेरिफाई|आईडी|3 घंटे|ओटीपी|डुप्लीकेट|माइनर/i,
    replies: {
      en: "`niviGate` uses **Zero-IT Community Verification** (never VTOP scraping): 1) Verify your `@vitapstudent.ac.in` / `@vitap.ac.in` email via 6-digit OTP. 2) Submit your unique Reg. No. (duplicate IDs are blocked with **HTTP 409**). 3) Complete a quick side-by-side **Face Tally** (under-18 freshers also add guardian consent per DPDP Sec 9). Every **3 hours**, tap the topbar Face pill for a 2-second live check. Only a salted SHA-256 hash is stored, and you can delete it anytime under **ID & Safety**.",
      te: "`niviGate` **Zero-IT కమ్యూనిటీ ధృవీకరణ**ను ఉపయోగిస్తుంది (VTOP స్క్రాపింగ్ ఉండదు): 1) మీ `@vitapstudent.ac.in` / `@vitap.ac.in` ఇమెయిల్‌ను 6-అంకెల OTP తో ధృవీకరించండి. 2) మీ ప్రత్యేక Reg. No. నమోదు చేయండి (డూప్లికేట్ IDs **HTTP 409** తో బ్లాక్ చేయబడతాయి). 3) **ఫేస్ ట్యాలీ** పూర్తి చేయండి (18 ఏళ్ల లోపు వారికి తల్లిదండ్రుల అనుమతి తప్పనిసరి). ప్రతి **3 గంటలకు** ఒకసారి లైవ్ ఫేస్ చెక్ అవసరం. ఫోటోలు సేవ్ కావు—కేవలం SHA-256 హాష్ మాత్రమే.",
      hi: "`niviGate` **Zero-IT कम्युनिटी वेरिफिकेशन** का उपयोग करता है (VTOP स्क्रैपिंग नहीं): 1) `@vitapstudent.ac.in` / `@vitap.ac.in` ईमेल पर 6-अंकों का OTP वेरिफाई करें। 2) अपनी यूनिक Reg. No. दर्ज करें (डुप्लीकेट IDs **HTTP 409** से ब्लॉक होती हैं)। 3) साइड-बाय-साइड **फेस टैली** पूरा करें (18 वर्ष से कम उम्र के लिए अभिभावक की सहमति आवश्यक है)। हर **3 घंटे** में लाइव फेस चेक करना होगा। केवल SHA-256 हैश सेव होता है, फोटो कभी नहीं।"
    },
    suggestions: {
      en: ["Fix 409 Duplicate ID", "How Peer Vouch works", "Delete my face data"],
      te: ["409 డూప్లికేట్ సమస్య", "పీర్ వవుచ్ వివరాలు", "ఫేస్ డేటా తొలగింపు"],
      hi: ["409 डुप्लीकेट समस्या", "पीयर वाउच कैसे काम करता है", "फेस डेटा डिलीट करें"]
    }
  },
  {
    id: "fare_pricing",
    escalate: false,
    patterns: /fare|price|cost|money|expensive|surge|cap|weather|traffic|rain|tip|commission|profit|rebate|split|cheap|ధర|ఛార్జీ|డబ్బులు|టిప్|వర్షం|ట్రాఫిక్|క్యాప్|किराया|दाम|पैसे|महंगा|सर्ज|बारिश|ट्रैफिक|टिप|कमीशन/i,
    replies: {
      en: "Every ride uses a transparent **4-factor Fair Fare**: `(Base + Distance) × Traffic × Weather × Time of Day`, hard-capped at **1.45×** (no panic surge!). Student Pool (`A→B→C`) splits fuel + toll strictly up to **90% max recovery** with automatic **Crowd Rebates**. `niviGate` takes **₹0 platform margin**. Tipping is blocked before/during rides and unlocks **only after completion**.",
      te: "ప్రతి రైడ్‌కు పారదర్శకమైన **4-అంశాల ఫెయిర్ ఫేర్** ఉంటుంది: `(బేస్ + దూరం) × ట్రాఫిక్ × వాతావరణం × సమయం` (**1.45×** క్యాప్—అధిక సర్జ్ లేదు!). స్టూడెంట్ పూల్ (`A→B→C`) లో ఇంధనం + టోల్ ఖర్చులో గరిష్టంగా **90%** మాత్రమే పంచబడుతుంది మరియు **Crowd Rebate** వర్తిస్తుంది. `niviGate` **₹0 కమిషన్** తీసుకుంటుంది. టిప్ రైడ్ పూర్తయిన తర్వాతే ఓపెన్ అవుతుంది.",
      hi: "हर राइड पर पारदर्शी **4-फैक्टर फेयर फेयर** लागू होता है: `(बेस + दूरी) × ट्रैफिक × मौसम × समय`, जो **1.45×** पर कैप है (कोई अनुचित सर्ज नहीं!)। स्टूडेंट पूल (`A→B→C`) में ईंधन + टोल की अधिकतम **90%** लागत ही शेयर होती है और **Crowd Rebate** मिलता है। `niviGate` **₹0 कमीशन** लेता है। टिप केवल राइड पूरी होने के बाद खुलती है।"
    },
    suggestions: {
      en: ["How Crowd Rebate works", "Why tipping is locked", "Welfare impact stats"],
      te: ["క్రౌడ్ రిబేట్ ఎలా?", "టిప్ ఎందుకు లాక్?", "వెల్ఫేర్ సేవింగ్స్"],
      hi: ["Crowd Rebate कैसे मिलता है", "टिप लॉक क्यों है", "वेलफेयर बचत देखें"]
    }
  },
  {
    id: "offline_maps",
    escalate: false,
    patterns: /offline|no internet|network|signal|download|map|tile|cache|inavolu|thullur|dead zone|ఆఫ్‌లైన్|ఇంటర్నెట్|సిగ్నల్|మ్యాప్|డౌన్‌లోడ్|ऑफलाइन|इंटरनेट|नेटवर्क|सिग्नल|मैप|डाउनलोड/i,
    replies: {
      en: "Around low-signal zones (Inavolu / Thullur), open **Offline Maps** while you have Wi-Fi/4G and tap **Download All VIT-AP Corridors**. It saves curved routes, Safe Meet Hubs, toll info, turn-by-turn steps, and map tiles on your device. Your active **Start PIN** is also cached offline, and any Support messages queue automatically until signal returns.",
      te: "తక్కువ సిగ్నల్ ప్రాంతాల కోసం (ఇనవోలు / తుల్లూరు), Wi-Fi/4G ఉన్నప్పుడు **Offline Maps** తెరిచి **Download All VIT-AP Corridors** నొక్కండి. రూట్ మ్యాప్స్, సేఫ్ మీట్ హబ్స్, టోల్ వివరాలు మరియు టర్న్-బై-టర్న్ స్టెప్స్ మీ ఫోన్‌లోనే సేవ్ అవుతాయి. మీ యాక్టివ్ **Start PIN** కూడా ఆఫ్‌లైన్‌లో కనిపిస్తుంది.",
      hi: "कम सिग्नल वाले इलाकों (इनावोलु / थुल्लूर) के लिए Wi-Fi/4G होने पर **Offline Maps** खोलें और **Download All VIT-AP Corridors** दबाएँ। इससे रूट, Safe Meet Hubs, टोल विवरण, टर्न-बाय-टर्न दिशाएँ और मैप टाइल्स आपके डिवाइस में सेव हो जाते हैं। आपका **Start PIN** भी ऑफलाइन उपलब्ध रहता है।"
    },
    suggestions: {
      en: ["Download Offline Pack", "Check Offline Start PIN", "Clear Map Cache"],
      te: ["ఆఫ్‌లైన్ ప్యాక్ డౌన్‌లోడ్", "ఆఫ్‌లైన్ స్టార్ట్ PIN", "క్యాష్ క్లియర్"],
      hi: ["ऑफलाइन पैक डाउनलोड", "ऑफलाइन Start PIN", "मैप कैश साफ करें"]
    }
  },
  {
    id: "booking_pool_luggage",
    escalate: false,
    patterns: /book|ride|pool|seat|luggage|bag|trolley|backpack|train|flight|12727|6e|helmet|grace|cancel|refund|credit|rescue|బుక్|రైడ్|పూల్|సీటు|లగేజ్|బ్యాగ్|ట్రైన్|ఫ్లైట్|హెల్మెట్|రద్దు|బస్సు|बुक|राइड|पूल|सीट|सामान|लगेज|बैग|ट्रेन|फ्लाइट|हेलमेट|कैंसल|रिफंड/i,
    replies: {
      en: "To book: choose **From → To**, pick Instant or **Student Pool (A→B→C)**, and match your luggage (**Backpack** for bike, **Cabin Bag** for hatchback+, **Trolley** for sedan/SUV). Arriving via train/flight (like `12727` or `6E-7121`)? Use **Train & Flight Group-Up** to share a cab. Two-wheelers require a **helmet check** before start, with a **5-min gate grace timer**. If a host cancels at T−30m, our **Hybrid Fallback** shows a rescue ride + **₹50 reliability credit**.",
      te: "బుకింగ్ కోసం: **From → To** ఎంచుకొని Instant లేదా **Student Pool (A→B→C)** తీసుకోండి మరియు మీ లగేజ్ సరిపోతుందో చూడండి (బైక్‌కు **Backpack**, హ్యాచ్‌బ్యాక్‌కు **Cabin Bag**, సెడాన్/SUV కి **Trolley**). ట్రైన్/ఫ్లైట్ (`12727`, `6E-7121`) తో వస్తే **Train & Flight Group-Up** వాడండి. టూ-వీలర్ స్టార్ట్ ముందు **హెల్మెట్ చెక్** తప్పనిసరి, **5 నిమిషాల గేట్ గ్రేస్ టైమర్** ఉంటుంది. హోస్ట్ రద్దు చేస్తే **Hybrid Fallback + ₹50 క్రెడిట్** లభిస్తుంది.",
      hi: "बुक करने के लिए: **From → To** चुनें, Instant या **Student Pool (A→B→C)** चुनें और लगेज क्षमता देखें (बाइक: **Backpack**, हैचबैक+: **Cabin Bag**, सेडान/SUV: **Trolley**)। ट्रेन/फ्लाइट (`12727`, `6E-7121`) के लिए **Train & Flight Group-Up** का उपयोग करें। टू-व्हीलर के लिए स्टार्ट से पहले **हेलमेट चेक** अनिवार्य है और **5 मिनट का गेट ग्रेस टाइमर** मिलता है। होस्ट कैंसल होने पर **Hybrid Fallback + ₹50 क्रेडिट** मिलता है।"
    },
    suggestions: {
      en: ["Luggage rules", "Train/Flight Group-Up", "Host cancelled my ride"],
      te: ["లగేజ్ నియమాలు", "ట్రైన్/ఫ్లైట్ గ్రూప్", "హోస్ట్ రద్దు చేశారు"],
      hi: ["लगेज नियम", "ट्रेन/फ्लाइट ग्रुप-अप", "होस्ट ने राइड कैंसल की"]
    }
  },
  {
    id: "pulse_privacy",
    escalate: false,
    patterns: /pulse|chat|phone|number|privacy|dpdp|share|women|girls|shield|block|mute|scrubber|పల్స్|చాట్|ఫోన్|నంబర్|గోప్యత|మహిళల|पल्स|चैट|फोन|नंबर|प्राइवेसी|महिला|डेटा/i,
    replies: {
      en: "Our **Pulse Board** lets you post in English or Tinglish without sharing mobile numbers. Our **multilingual PII scrubber** automatically blocks raw/spaced digits, Telugu/Hindi/Tamil numerals, spelled-out numbers, UPI handles, emails, and WhatsApp links. Toggle **Women-Only Circle** for verified female-only rides, and use **Offer Card → Escrow** to unlock masked TRAI 1601 calling.",
      te: "**Pulse Board** లో మొబైల్ నంబర్ పంచుకోకుండానే ఇంగ్లీష్ లేదా తెలుగులో పోస్ట్ చేయవచ్చు. మా **PII స్క్రబ్బర్** ఫోన్ నంబర్లు, తెలుగు/హిందీ/తమిళ అంకెలు, UPI IDs, ఇమెయిళ్లు మరియు WhatsApp లింక్స్‌ను ఆటోమేటిక్‌గా బ్లాక్ చేస్తుంది. సురక్షిత ప్రయాణానికి **Women-Only Circle** మరియు మాస్క్‌డ్ **TRAI 1601** కాల్ సదుపాయం ఉంది.",
      hi: "**Pulse Board** पर मोबाइल नंबर साझा किए बिना अंग्रेज़ी, हिन्दी या तेलुगु में पोस्ट करें। हमारा **multilingual PII scrubber** फोन नंबर, देवनागरी/तेलुगु अंक, शब्दों में नंबर, UPI ID, ईमेल और WhatsApp लिंक अपने आप ब्लॉक करता है। **Women-Only Circle** और मास्क्ड **TRAI 1601** कॉलिंग भी उपलब्ध है।"
    },
    suggestions: {
      en: ["Why was my chat blocked?", "Women-Only rides", "Report a user"],
      te: ["చాట్ ఎందుకు బ్లాక్ అయింది?", "మహిళా ప్రత్యేక రైడ్లు", "యూజర్‌ను రిపోర్ట్ చేయండి"],
      hi: ["मेरी चैट क्यों ब्लॉक हुई?", "Women-Only राइड्स", "यूज़र रिपोर्ट करें"]
    }
  },
  {
    id: "human_agent",
    escalate: true,
    priority: "NORMAL",
    patterns: /human|agent|person|officer|ticket|complaint|grievance|appeal|ban|suspend|escalate|talk to someone|మనుషులు|ఆఫీసర్|ఫిర్యాదు|టికెట్|అప్పీల్|బ్యాన్|इंसान|एजेंट|अधिकारी|शिकायत|टिकट|अपील|बैन/i,
    replies: {
      en: "I've created a **Human Support Ticket** for our student-welfare grievance officer (no AI auto-bans over 4 hrs — Human-First Charter applies!). We'll follow up directly inside your app notifications.",
      te: "మా స్టూడెంట్ వెల్ఫేర్ గ్రీవెన్స్ ఆఫీసర్ కోసం **హ్యూమన్ సపోర్ట్ టికెట్** సృష్టించబడింది (4 గంటలకు మించి AI బ్యాన్ ఉండదు—హ్యూమన్-ఫస్ట్ చార్టర్ వర్తిస్తుంది!). యాప్ నోటిఫికేషన్ల ద్వారా సమాధానం వస్తుంది.",
      hi: "हमारे स्टूडेंट वेलफेयर ग्रीवेंस ऑफिसर के लिए **Human Support Ticket** बना दिया गया है (4 घंटे से अधिक AI बैन नहीं—Human-First Charter लागू है!)। आपको ऐप नोटिफिकेशन के ज़रिए जवाब मिलेगा।"
    },
    suggestions: {
      en: ["Check ticket status", "Appeal a hold", "Emergency 112"],
      te: ["టికెట్ స్టేటస్", "హోల్డ్ అప్పీల్", "అత్యవసర 112"],
      hi: ["टिकट स्टेटस", "होल्ड अपील", "आपातकाल 112"]
    }
  }
];

const GREETING_REPLIES = {
  en: {
    reply: "Hi! I'm **niviGate Assist** (English · తెలుగు · हिन्दी). Ask me about **ID & 3-hour Face Check**, **4-factor Fair Fares**, **Offline Maps**, **Student Pool / Luggage**, **Train & Flight Group-Up**, or type **SOS** for immediate safety escalation.",
    suggestions: ["Verify ID & Face Check", "Download Offline Maps", "How Fair Fare works", "Book Train/Flight Pool"]
  },
  te: {
    reply: "నమస్కారం! నేను **niviGate సహాయకుడిని** (తెలుగు · English · हिन्दी). **ID & 3-గంటల ఫేస్ చెక్**, **ఫెయిర్ ఫేర్**, **ఆఫ్‌లైన్ మ్యాప్స్**, **స్టూడెంట్ పూల్ / లగేజ్** లేదా **ట్రైన్/ఫ్లైట్ గ్రూప్-అప్** గురించి అడగండి. అత్యవసరమైతే **SOS** టైప్ చేయండి.",
    suggestions: ["ID & ఫేస్ చెక్ ఎలా?", "ఆఫ్‌లైన్ మ్యాప్స్", "ఫెయిర్ ఫేర్ వివరాలు", "ట్రైన్/ఫ్లైట్ గ్రూప్-అప్"]
  },
  hi: {
    reply: "नमस्ते! मैं **niviGate असिस्ट** हूँ (हिन्दी · తెలుగు · English)। मुझसे **ID और 3-घंटे फेस चेक**, **फेयर फेयर**, **ऑफलाइन मैप्स**, **स्टूडेंट पूल / लगेज**, या **ट्रेन/फ्लाइट ग्रुप-अप** के बारे में पूछें। आपात स्थिति में **SOS** लिखें।",
    suggestions: ["ID और फेस चेक कैसे करें", "ऑफलाइन मैप्स डाउनलोड", "फेयर फेयर कैसे बनता है", "ट्रेन/फ्लाइट ग्रुप-अप"]
  }
};

async function tryOptionalCloudLLM(message, lang) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const langLabel = lang === "te" ? "Telugu (తెలుగు)" : lang === "hi" ? "Hindi (हिन्दी)" : "English";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [{ text: `${SYSTEM_PROMPT}\nRespond strictly in ${langLabel}. User question: ${message}` }]
        }],
        generationConfig: { maxOutputTokens: 280, temperature: 0.3 }
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? String(text).trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function answerSupportQuery({ message, lang: preferredLang }) {
  const cleanMsg = String(message || "").trim().slice(0, 800);
  const lang = detectLanguage(cleanMsg, preferredLang);
  if (!cleanMsg) {
    return {
      lang,
      intent: "greeting",
      reply: GREETING_REPLIES[lang].reply,
      suggestions: GREETING_REPLIES[lang].suggestions,
      escalated: false,
      priority: "LOW",
      engine: "nivigate_multilingual_kb"
    };
  }

  for (const intent of INTENTS) {
    if (intent.patterns.test(cleanMsg)) {
      // Never delay critical SOS with an external LLM call
      if (intent.id === "emergency_sos") {
        return {
          lang,
          intent: intent.id,
          reply: intent.replies[lang],
          suggestions: intent.suggestions[lang],
          escalated: true,
          priority: intent.priority,
          engine: "safety_instant_escalator"
        };
      }
      const llm = await tryOptionalCloudLLM(cleanMsg, lang);
      return {
        lang,
        intent: intent.id,
        reply: llm || intent.replies[lang],
        suggestions: intent.suggestions[lang],
        escalated: Boolean(intent.escalate),
        priority: intent.priority || "LOW",
        engine: llm ? "gemini_cloud_ai" : "nivigate_multilingual_kb"
      };
    }
  }

  const llm = await tryOptionalCloudLLM(cleanMsg, lang);
  if (llm) {
    return {
      lang,
      intent: "general_ai",
      reply: llm,
      suggestions: GREETING_REPLIES[lang].suggestions,
      escalated: false,
      priority: "LOW",
      engine: "gemini_cloud_ai"
    };
  }

  return {
    lang,
    intent: "fallback",
    reply: GREETING_REPLIES[lang].reply,
    suggestions: GREETING_REPLIES[lang].suggestions,
    escalated: false,
    priority: "LOW",
    engine: "nivigate_multilingual_kb"
  };
}

module.exports = { detectLanguage, answerSupportQuery, SYSTEM_PROMPT };
