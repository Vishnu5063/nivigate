import React, { useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../services/api";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { RoleMode, UserProfile } from "../services/types";

interface Props {
  onSignedIn: (token: string, user: UserProfile, roleMode: RoleMode) => void;
}

const DEMO_ACCOUNTS: { id: string; label: string; sub: string; roleMode: RoleMode; badge: string }[] = [
  { id: "u-karthikeya", label: "Lift Giver · Karthikeya Varma", sub: "21BEC7405 · DL ✓ · Bike + Spare Helmet", roleMode: "GIVER", badge: "ACCEPT RIDES" },
  { id: "u-meghana", label: "Lift Taker · Meghana Sai", sub: "23BCE8042 · Verified Student Rider", roleMode: "RIDER", badge: "BOOK RIDES" },
  { id: "u-ananya", label: "Both · Ananya Reddy", sub: "22BCE7123 · Ambassador Verified (Switch anytime)", roleMode: "RIDER", badge: "RIDER + GIVER" },
];

export function AuthScreen({ onSignedIn }: Props) {
  const [tab, setTab] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);

  // Registration state
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [regNo, setRegNo] = useState("");
  const [role, setRole] = useState<"TAKER" | "GIVER" | "BOTH">("BOTH");
  const [gender, setGender] = useState<"F" | "M" | "NB">("M");
  const [hostel, setHostel] = useState("MH-2");
  const [vehicleReg, setVehicleReg] = useState("");
  const [spareHelmet, setSpareHelmet] = useState(true);
  const [isMinor, setIsMinor] = useState(false);
  const [guardian, setGuardian] = useState("");
  const [parentConsent, setParentConsent] = useState(false);

  async function demoSignIn(userId: string, roleMode: RoleMode) {
    setBusy(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>("/api/auth/demo-login", {
        method: "POST",
        body: { user_id: userId },
      });
      onSignedIn(res.token, res.user, roleMode);
    } catch (e: any) {
      Alert.alert("Sign-In Failed", e?.message || "Server may be waking up — retry in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function registerAccount() {
    setBusy(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>("/api/auth/register", {
        method: "POST",
        body: {
          display_name: name.trim(),
          uni_email: email.trim().toLowerCase(),
          reg_no: regNo.trim().toUpperCase(),
          student_role: role,
          gender,
          hostel_tag: hostel.trim(),
          vehicle_reg: vehicleReg.trim() || undefined,
          spare_helmet: spareHelmet,
          is_minor: isMinor,
          guardian_contact: guardian.trim(),
          parental_consent: parentConsent,
        },
      });
      onSignedIn(res.token, res.user, role === "GIVER" ? "GIVER" : "RIDER");
    } catch (e: any) {
      Alert.alert("Registration Blocked", e?.message || "Check your student email & Reg. No.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.root}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.hero}>
          <View style={styles.logo}><Text style={styles.logoText}>nG</Text></View>
          <Text style={styles.title}>niviGate · VIT-AP</Text>
          <Text style={styles.sub}>Quick, secure, zero-profit rides — Ride or Give a Lift in seconds.</Text>
          <View style={styles.trustRow}>
            <Text style={styles.trustPill}>₹0 Margin</Text>
            <Text style={styles.trustPill}>Zero-Number Chat</Text>
            <Text style={styles.trustPill}>3h Face Check</Text>
            <Text style={styles.trustPill}>112 SOS</Text>
          </View>
        </View>

        <View style={styles.tabs}>
          <Pressable style={[styles.tabBtn, tab === "login" && styles.tabActive]} onPress={() => setTab("login")}>
            <Text style={[styles.tabText, tab === "login" && styles.tabTextActive]}>Quick Sign In</Text>
          </Pressable>
          <Pressable style={[styles.tabBtn, tab === "register" && styles.tabActive]} onPress={() => setTab("register")}>
            <Text style={[styles.tabText, tab === "register" && styles.tabTextActive]}>New Student ID</Text>
          </Pressable>
        </View>

        {tab === "login" ? (
          <View style={styles.stack}>
            <Text style={styles.secLabel}>Choose role to enter (JWT-secured session)</Text>
            {DEMO_ACCOUNTS.map((a) => (
              <Pressable key={a.id} disabled={busy} onPress={() => demoSignIn(a.id, a.roleMode)} style={styles.accountCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.accountName}>{a.label}</Text>
                  <Text style={styles.accountSub}>{a.sub}</Text>
                </View>
                <Text style={styles.roleBadge}>{a.badge}</Text>
              </Pressable>
            ))}
            <Text style={styles.hint}>
              Tip: Once signed in, use the top-right **Rider ↔ Give Lift** toggle anytime to switch modes like Rapido. First load on Render free tier may take ~40s to wake up.
            </Text>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.secLabel}>Zero-IT Campus Onboarding (No VTOP Scraping)</Text>
            <TextInput style={styles.input} placeholder="Full Name" value={name} onChangeText={setName} />
            <TextInput style={styles.input} placeholder="name@vitapstudent.ac.in" autoCapitalize="none" value={email} onChangeText={setEmail} />
            <TextInput style={styles.input} placeholder="Reg. No. (e.g. 24BEC7088)" autoCapitalize="characters" value={regNo} onChangeText={setRegNo} />
            <TextInput style={styles.input} placeholder="Hostel / Gate (e.g. MH-2, LH-1)" value={hostel} onChangeText={setHostel} />

            <Text style={styles.smallLabel}>Role</Text>
            <View style={styles.row}>
              {(["TAKER", "GIVER", "BOTH"] as const).map((r) => (
                <Pressable key={r} onPress={() => setRole(r)} style={[styles.chip, role === r && styles.chipActive]}>
                  <Text style={[styles.chipText, role === r && { color: "#FFF" }]}>
                    {r === "TAKER" ? "Lift Taker" : r === "GIVER" ? "Lift Giver" : "Both"}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.smallLabel}>Gender (for Women-Only Circle)</Text>
            <View style={styles.row}>
              {(["F", "M", "NB"] as const).map((g) => (
                <Pressable key={g} onPress={() => setGender(g)} style={[styles.chip, gender === g && styles.chipActive]}>
                  <Text style={[styles.chipText, gender === g && { color: "#FFF" }]}>
                    {g === "F" ? "Female" : g === "M" ? "Male" : "Non-Binary"}
                  </Text>
                </Pressable>
              ))}
            </View>

            {(role === "GIVER" || role === "BOTH") ? (
              <>
                <TextInput style={styles.input} placeholder="Vehicle Reg. (e.g. AP 39 KL 8810)" autoCapitalize="characters" value={vehicleReg} onChangeText={setVehicleReg} />
                <Pressable onPress={() => setSpareHelmet((v) => !v)} style={[styles.chkRow, spareHelmet && styles.chkActive]}>
                  <Text style={styles.chkText}>{spareHelmet ? "☑" : "☐"} I carry a spare ISI helmet for pillion riders</Text>
                </Pressable>
              </>
            ) : null}

            <Pressable onPress={() => setIsMinor((v) => !v)} style={[styles.chkRow, isMinor && styles.chkActive]}>
              <Text style={styles.chkText}>{isMinor ? "☑" : "☐"} I am under 18 (DPDP Sec 9 parental consent required)</Text>
            </Pressable>
            {isMinor ? (
              <>
                <TextInput style={styles.input} placeholder="Guardian name & masked contact" value={guardian} onChangeText={setGuardian} />
                <Pressable onPress={() => setParentConsent((v) => !v)} style={[styles.chkRow, parentConsent && styles.chkActive]}>
                  <Text style={styles.chkText}>{parentConsent ? "☑" : "☐"} Verifiable parental consent confirmed</Text>
                </Pressable>
              </>
            ) : null}

            <Pressable disabled={busy} style={[styles.primaryBtn, busy && { opacity: 0.6 }]} onPress={registerAccount}>
              <Text style={styles.primaryBtnText}>{busy ? "Creating account…" : "Create Verified Account & Continue"}</Text>
            </Pressable>
          </View>
        )}

        <Text style={styles.disclaimer}>
          Independent student-welfare project — not officially affiliated with VIT-AP University IT/VTOP.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.slate },
  scroll: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 36 },
  hero: { alignItems: "center", paddingTop: 18, paddingBottom: 10, gap: 8 },
  logo: { width: 58, height: 58, borderRadius: 18, backgroundColor: Colors.brand, alignItems: "center", justifyContent: "center" },
  logoText: { color: "#FFF", fontSize: 24, fontWeight: "900" },
  title: { color: "#FFF", fontSize: 24, fontWeight: "900" },
  sub: { color: "#99F6E4", fontSize: 13, textAlign: "center", lineHeight: 18, paddingHorizontal: 8 },
  trustRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 4 },
  trustPill: { backgroundColor: "rgba(13,148,136,0.22)", borderWidth: 1, borderColor: "rgba(153,246,228,0.35)", color: "#CCFBF1", fontSize: 10.5, fontWeight: "700", paddingHorizontal: 9, paddingVertical: 3, borderRadius: Radii.pill },
  tabs: { flexDirection: "row", backgroundColor: "#1E293B", borderRadius: Radii.md, padding: 4, gap: 4 },
  tabBtn: { flex: 1, paddingVertical: 10, borderRadius: Radii.sm, alignItems: "center" },
  tabActive: { backgroundColor: Colors.brandDark },
  tabText: { color: "#94A3B8", fontWeight: "700", fontSize: 13 },
  tabTextActive: { color: "#FFF" },
  stack: { gap: 10 },
  card: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, gap: 9 },
  secLabel: { color: "#E2E8F0", fontSize: 12.5, fontWeight: "700" },
  accountCard: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1.5, borderColor: "#CCFBF1" },
  accountName: { fontSize: 14.5, fontWeight: "800", color: Colors.slate },
  accountSub: { fontSize: 11.5, color: Colors.muted, marginTop: 2 },
  roleBadge: { backgroundColor: Colors.brandTint, color: Colors.brandDeep, fontSize: 10, fontWeight: "800", paddingHorizontal: 8, paddingVertical: 4, borderRadius: Radii.pill },
  hint: { color: "#94A3B8", fontSize: 11.5, lineHeight: 16, textAlign: "center", marginTop: 4 },
  smallLabel: { fontSize: 11.5, fontWeight: "700", color: Colors.muted, marginTop: 2 },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.sm, paddingHorizontal: 11, paddingVertical: 9, fontSize: 13, backgroundColor: "#FFF", color: Colors.slate },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: Radii.pill, backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border },
  chipActive: { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark },
  chipText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  chkRow: { padding: 9, borderRadius: Radii.sm, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.bg },
  chkActive: { borderColor: Colors.brand, backgroundColor: Colors.brandTint },
  chkText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  primaryBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingVertical: 13, alignItems: "center", marginTop: 4 },
  primaryBtnText: { color: "#FFF", fontSize: 14, fontWeight: "800" },
  disclaimer: { color: "#64748B", fontSize: 10.5, textAlign: "center", lineHeight: 15, marginTop: 8 },
});
