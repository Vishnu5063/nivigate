/**
 * niviGate Student Verification Adapter — Zero-IT-Dependency Community Mode
 *
 * IMPORTANT:
 * niviGate does NOT connect to, scrape, or bypass VIT-AP's private IT/VTOP systems.
 * Verification runs independently via:
 *   1. Official @vitapstudent.ac.in / @vitap.ac.in inbox OTP (user proves ownership)
 *   2. Optional DigiLocker / APAAR student-consented Bonafide + DL/RC
 *   3. Student-submitted ID card format/cohort check + live face tally + semester expiry
 *   4. Peer vouching / Community Ambassador review (web-of-trust)
 *
 * All seeded records below are strictly fictional demo students.
 */

const REG_NO_REGEX = /^(\d{2})([A-Z]{3})(\d{4})$/i;
const ALLOWED_DOMAINS = ["vitapstudent.ac.in", "vitap.ac.in"];
const FACE_SESSION_MS = 3 * 60 * 60 * 1000; // Strictly 3 hours!
const SEMESTER_VALID_UNTIL = "2027-05-31";  // Re-verify once per semester!

const LUGGAGE_LEVELS = {
  BACKPACK_ONLY: { level: 1, label: "Backpack Only", note: "Fits bike / scooter" },
  CABIN_BAG: { level: 2, label: "1 Cabin Bag", note: "Fits hatchback / auto" },
  TROLLEY_2: { level: 3, label: "Large Trolley (1–2)", note: "Sedan / SUV boot" }
};

function defaultLuggageTier(vehicleClass) {
  if (vehicleClass === "bike") return "BACKPACK_ONLY";
  if (vehicleClass === "sedan" || vehicleClass === "suv") return "TROLLEY_2";
  return "CABIN_BAG";
}

const SEED_UNIVERSITY_STUDENTS = [
  {
    reg_no: "22BCE7123",
    full_name: "Ananya Reddy",
    uni_email: "ananya.22bce7123@vitapstudent.ac.in",
    gender: "F",
    school: "SCOPE",
    program: "B.Tech CSE",
    batch_year: 2022,
    hostel_tag: "LH-1",
    registry_status: "ACTIVE",
    vehicle_reg: "AP 39 AB 4421",
    vehicle_type: "Scooter / Bike",
    dl_valid: 1,
    valid_until: "2027-06-30"
  },
  {
    reg_no: "23BCE7045",
    full_name: "Karthikeya Varma",
    uni_email: "karthikeya.23bce7045@vitapstudent.ac.in",
    gender: "M",
    school: "SCOPE",
    program: "B.Tech CSE",
    batch_year: 2023,
    hostel_tag: "MH-2",
    registry_status: "ACTIVE",
    vehicle_reg: "AP 16 CD 9921",
    vehicle_type: "Hatchback",
    dl_valid: 1,
    valid_until: "2028-06-30"
  },
  {
    reg_no: "23BEC7102",
    full_name: "Meghana Sai",
    uni_email: "meghana.23bec7102@vitapstudent.ac.in",
    gender: "F",
    school: "SENSE",
    program: "B.Tech ECE",
    batch_year: 2023,
    hostel_tag: "LH-2",
    registry_status: "ACTIVE",
    vehicle_reg: null,
    vehicle_type: null,
    dl_valid: 0,
    valid_until: "2028-06-30"
  },
  {
    reg_no: "24BEC7088",
    full_name: "Siddharth Rao",
    uni_email: "siddharth.24bec7088@vitapstudent.ac.in",
    gender: "M",
    school: "SENSE",
    program: "B.Tech ECE",
    batch_year: 2024,
    hostel_tag: "MH-1",
    registry_status: "ACTIVE",
    vehicle_reg: "AP 39 KL 8810",
    vehicle_type: "Bike",
    dl_valid: 1,
    valid_until: "2028-06-30"
  },
  {
    reg_no: "24MIS7018",
    full_name: "Rohan Sharma",
    uni_email: "rohan.24mis7018@vitapstudent.ac.in",
    gender: "M",
    school: "SCOPE",
    program: "M.Tech Int. SE",
    batch_year: 2024,
    hostel_tag: "Day Scholar (VJA)",
    registry_status: "ACTIVE",
    vehicle_reg: "AP 39 EF 2019",
    vehicle_type: "Bike",
    dl_valid: 1,
    valid_until: "2029-06-30"
  },
  {
    reg_no: "22BBA7033",
    full_name: "Divya Nair",
    uni_email: "divya.22bba7033@vitapstudent.ac.in",
    gender: "F",
    school: "VSB",
    program: "BBA",
    batch_year: 2022,
    hostel_tag: "LH-1",
    registry_status: "ACTIVE",
    vehicle_reg: null,
    vehicle_type: null,
    dl_valid: 0,
    valid_until: "2027-06-30"
  },
  {
    reg_no: "21BCE7001",
    full_name: "Vikram Alumni",
    uni_email: "vikram.21bce7001@vitapstudent.ac.in",
    gender: "M",
    school: "SCOPE",
    program: "B.Tech CSE",
    batch_year: 2021,
    hostel_tag: "Alumni",
    registry_status: "GRADUATED_EXPIRED",
    vehicle_reg: null,
    vehicle_type: null,
    dl_valid: 0,
    valid_until: "2025-05-31"
  },
  {
    reg_no: "23BCE9999",
    full_name: "Test Blocked Student",
    uni_email: "blocked.23bce9999@vitapstudent.ac.in",
    gender: "M",
    school: "SCOPE",
    program: "B.Tech CSE",
    batch_year: 2023,
    hostel_tag: "MH-1",
    registry_status: "SUSPENDED",
    vehicle_reg: null,
    vehicle_type: null,
    dl_valid: 0,
    valid_until: "2026-01-01"
  }
];

function inferSchoolFromBranch(branch) {
  const b = String(branch || "").toUpperCase();
  if (["BCE", "BCT", "BCB", "MIS", "MCA"].includes(b)) return "SCOPE";
  if (["BEC", "BEE", "BME"].includes(b)) return "SENSE";
  if (["BBA", "MBA"].includes(b)) return "VSB";
  if (["BLB", "LLM"].includes(b)) return "VSL";
  return "VIT-AP";
}

function validateRegNoFormat(regNo) {
  const clean = String(regNo || "").trim().toUpperCase();
  const match = clean.match(REG_NO_REGEX);
  if (!match) return { valid: false, clean, reason: "Expected VIT-AP format like 24BEC7088 (2 digits + 3-letter branch + 4 digits)." };
  const year = 2000 + Number(match[1]);
  if (year < 2017 || year > 2027) {
    return { valid: false, clean, reason: `Admission year ${year} is outside active student cohorts (2017–2027).` };
  }
  return { valid: true, clean, year, branch: match[2].toUpperCase(), serial: match[3] };
}

function validateUniEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean.includes("@")) return { valid: false, clean, reason: "Enter your official @vitapstudent.ac.in or @vitap.ac.in email." };
  const domain = clean.split("@")[1];
  if (!ALLOWED_DOMAINS.includes(domain)) {
    return { valid: false, clean, reason: `Only ${ALLOWED_DOMAINS.join(" / ")} emails are allowed.` };
  }
  return { valid: true, clean, domain };
}

function lookupInRegistry(db, regNo) {
  const clean = String(regNo || "").trim().toUpperCase();
  return db.prepare("SELECT * FROM university_registry WHERE reg_no = ?").get(clean) || null;
}

/**
 * Verifies a student WITHOUT any university IT/VTOP API permission.
 * Uses local demo list only to demonstrate expired/suspended blocks, while any
 * valid active cohort ID (e.g., 25BCE7401) can self-register via Edu-Email OTP
 * + ID Card + Face Tally + Peer Vouching.
 */
function verifyStudentId(db, { reg_no, uni_email, role = "TAKER", vehicle_reg = null, has_dl = false, mode = "auto", full_name = null, gender = null, hostel_tag = null }) {
  const regCheck = validateRegNoFormat(reg_no);
  if (!regCheck.valid) {
    return { ok: false, status: 400, code: "INVALID_ID_FORMAT", error: regCheck.reason };
  }
  const emailCheck = validateUniEmail(uni_email);
  if (!emailCheck.valid) {
    return { ok: false, status: 400, code: "INVALID_UNI_EMAIL", error: emailCheck.reason };
  }

  const record = lookupInRegistry(db, regCheck.clean);
  if (record) {
    if (record.registry_status === "GRADUATED_EXPIRED") {
      return {
        ok: false,
        status: 403,
        code: "ID_EXPIRED",
        error: `ID ${regCheck.clean} expired on ${record.valid_until} (Alumni/Graduated). Only currently enrolled students can ride.`
      };
    }
    if (record.registry_status === "SUSPENDED") {
      return {
        ok: false,
        status: 403,
        code: "ID_SUSPENDED",
        error: `ID ${regCheck.clean} is suspended in community moderation logs.`
      };
    }
    if (emailCheck.clean !== record.uni_email.toLowerCase() && !emailCheck.clean.includes(regCheck.clean.toLowerCase())) {
      return {
        ok: false,
        status: 403,
        code: "EMAIL_ID_MISMATCH",
        error: `Email ${emailCheck.clean} does not match registration number ${regCheck.clean}.`
      };
    }
    if ((role === "GIVER" || role === "BOTH") && !record.dl_valid && !has_dl) {
      return {
        ok: false,
        status: 400,
        code: "DL_REQUIRED_FOR_GIVER",
        error: "Lift Givers (vehicle owners) must confirm a valid Driving Licence + RC before offering rides."
      };
    }
    return {
      ok: true,
      source: "community_verified_demo",
      record: {
        ...record,
        role,
        vehicle_reg: vehicle_reg || record.vehicle_reg,
        dl_verified: Boolean(record.dl_valid || has_dl)
      }
    };
  }

  // Zero-IT Independent Community Mode: allow valid active cohort IDs (<= 5 yrs old)
  if (mode === "independent" || mode === "auto") {
    const currentYear = new Date().getUTCFullYear();
    if (currentYear - regCheck.year > 5) {
      return {
        ok: false,
        status: 403,
        code: "ID_EXPIRED",
        error: `Admission cohort ${regCheck.year} appears graduated (>5 yrs). Submit a current Bonafide/ID for ambassador review.`
      };
    }
    if ((role === "GIVER" || role === "BOTH") && !has_dl) {
      return {
        ok: false,
        status: 400,
        code: "DL_REQUIRED_FOR_GIVER",
        error: "Lift Givers (vehicle owners) must confirm a valid Driving Licence + RC before offering rides."
      };
    }
    const inferredName = (full_name && String(full_name).trim()) || emailCheck.clean.split("@")[0].replace(/[._\d]+/g, " ").trim() || "Student Member";
    return {
      ok: true,
      source: "independent_zero_it_mode",
      record: {
        reg_no: regCheck.clean,
        full_name: inferredName.replace(/\b\w/g, c => c.toUpperCase()),
        uni_email: emailCheck.clean,
        gender: ["F", "M", "NB"].includes(gender) ? gender : "U",
        school: inferSchoolFromBranch(regCheck.branch),
        program: regCheck.branch,
        batch_year: regCheck.year,
        hostel_tag: hostel_tag || "Campus Member",
        registry_status: "PENDING_PEER_VOUCH",
        vehicle_reg: vehicle_reg || null,
        dl_verified: Boolean(has_dl),
        role,
        valid_until: SEMESTER_VALID_UNTIL
      }
    };
  }

  return {
    ok: false,
    status: 404,
    code: "ID_NOT_IN_REGISTRY",
    error: `ID ${regCheck.clean} not found in local demo list.`
  };
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return null;
  const n = a.length;
  let meanA = 0, meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += Number(a[i]) || 0;
    meanB += Number(b[i]) || 0;
  }
  meanA /= n;
  meanB /= n;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) {
    const x = (Number(a[i]) || 0) - meanA;
    const y = (Number(b[i]) || 0) - meanB;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return null;
  return +Math.max(0, dot / (Math.sqrt(na) * Math.sqrt(nb))).toFixed(4);
}

const LIVENESS_PROMPTS = [
  "Blink twice while looking at the camera",
  "Turn your head slightly left, then center",
  "Smile naturally and hold still for 1 second",
  "Tilt chin slightly up, then look straight"
];

module.exports = {
  REG_NO_REGEX,
  ALLOWED_DOMAINS,
  FACE_SESSION_MS,
  SEMESTER_VALID_UNTIL,
  LUGGAGE_LEVELS,
  SEED_UNIVERSITY_STUDENTS,
  LIVENESS_PROMPTS,
  defaultLuggageTier,
  validateRegNoFormat,
  validateUniEmail,
  verifyStudentId,
  cosineSimilarity
};
