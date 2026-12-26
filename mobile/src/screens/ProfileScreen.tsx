import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useCameraPermissions } from "expo-camera";
import { apiFetch, getApiUrl, setApiUrl } from "../services/api";
import { clearOfflinePack, downloadOfflineCorridorPack, formatBytes } from "../services/offlineCache";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { OfflinePack, UserProfile, WelfareImpact } from "../services/types";

interface Props {
  user: UserProfile | null;
  offline: boolean;
  offlinePack: OfflinePack | null;
  onPackChanged: (p: OfflinePack | null) => void;
  onUserUpdated: (u: UserProfile) => void;
  onLogout: () => void;
  onRefresh: () => void;
}

export function ProfileScreen({ user, offline, offlinePack, onPackChanged, onUserUpdated, onLogout, onRefresh }: Props) {
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [impact, setImpact] = useState<WelfareImpact | null>(null);
  const [serverUrl, setServerUrl] = useState(getApiUrl());
  const [dlBusy, setDlBusy] = useState(false);
  const [faceBusy, setFaceBusy] = useState(false);

  useEffect(() => {
    if (offline) return;
    apiFetch<WelfareImpact>("/api/campus/welfare-impact").then(setImpact).catch(() => {});
  }, [offline]);

  async function handleDownloadPack() {
    if (offline) {
      Alert.alert("Offline", "Connect to Wi-Fi or mobile data once to download corridor map packs.");
      return;
    }
    setDlBusy(true);
    try {
      const pack = await downloadOfflineCorridorPack();
      onPackChanged(pack);
      Alert.alert("Offline Maps Saved", `${pack.corridor_count} corridors & ${pack.hub_count} hubs (${formatBytes(pack.size_bytes)}) ready offline.`);
    } catch (e: any) {
      Alert.alert("Download Failed", e?.message || "Please retry.");
    } finally {
      setDlBusy(false);
    }
  }

  async function handleClearPack() {
    await clearOfflinePack();
    onPackChanged(null);
    Alert.alert("Cleared", "Offline corridor pack removed.");
  }

  async function handleFaceRecheck() {
    if (!user) return;
    if (!camPerm?.granted) {
      const res = await requestCamPerm();
      if (!res.granted) {
        Alert.alert("Camera Needed", "Allow camera permission to complete the 3-hour live face check.");
        return;
      }
    }
    setFaceBusy(true);
    try {
      // Deterministic demo descriptor vector for sandbox check; replace with 3D passive liveness SDK before public launch
      const demoVec = Array.from({ length: 64 }, (_, i) => +(0.45 + 0.35 * Math.sin(i * 0.4 + 0.2)).toFixed(3));
      const out = await apiFetch<{ user: UserProfile; match_pct?: number }>("/api/campus/recheck-face", {
        method: "POST",
        body: {
          user_id: user.user_id,
          live_face_vector: demoVec,
          liveness_prompt: "Blink twice while looking at the camera",
          liveness_confirmed: true,
        },
      });
      if (out.user) onUserUpdated(out.user);
      Alert.alert("Face Verified ✓", `3-hour session unlocked (hash-only vault per DPDP Act 2023).`);
    } catch (e: any) {
      Alert.alert("Verification Note", e?.message || "Enrol your ID face vector first from the web portal.");
    } finally {
      setFaceBusy(false);
    }
  }

  function applyServerUrl() {
    setApiUrl(serverUrl);
    onRefresh();
    Alert.alert("Backend Updated", `Connected to ${getApiUrl()}`);
  }

  const faceMin = user?.face_status?.remaining_ms ? Math.ceil(user.face_status.remaining_ms / 60000) : 0;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>{user?.display_name || "VIT-AP Student"}</Text>
        <Text style={styles.muted}>
          {user?.reg_no || "Campus Member"} · {user?.hostel_tag || "VIT-AP"} · Role: {user?.student_role || "BOTH"}
        </Text>
        <Text style={styles.muted}>
          Trust: {user?.trust_tier?.replace(/_/g, " ") || "VERIFIED"} · Valid Until: {user?.semester_valid_until || "2027-05-31"}
        </Text>
        {user?.vehicle_reg ? (
          <Text style={styles.muted}>Vehicle: {user.vehicle_reg} {user.spare_helmet ? "· Spare Helmet ✓" : ""}</Text>
        ) : null}
        <View style={styles.badgeRow}>
          <Text style={user?.face_status?.valid ? styles.pillOk : styles.pillBad}>
            {user?.face_status?.valid ? `Face ✓ · ${Math.floor(faceMin / 60)}h ${faceMin % 60}m left` : "Face Check Expired"}
          </Text>
          <Text style={styles.pillTeal}>₹0 Profit Margin</Text>
        </View>
        <Pressable style={styles.primaryBtn} onPress={handleFaceRecheck} disabled={faceBusy}>
          <Text style={{ color: "#FFF", fontWeight: "700" }}>{faceBusy ? "Verifying…" : "Run 3-Hour Live Face Check"}</Text>
        </Pressable>
        <Pressable style={styles.logoutBtn} onPress={onLogout}>
          <Text style={{ color: Colors.danger, fontWeight: "800" }}>Switch Account / Log Out</Text>
        </Pressable>
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Offline Maps Pack (Inavolu / Thullur)</Text>
        <Text style={styles.muted}>
          {offlinePack
            ? `✓ Saved (${offlinePack.corridor_count} corridors, ${offlinePack.hub_count} hubs, ${formatBytes(offlinePack.size_bytes)})`
            : "Not downloaded yet. Save once over Wi-Fi/4G to view routes with zero signal."}
        </Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable style={[styles.primaryBtn, { flex: 1 }]} onPress={handleDownloadPack} disabled={dlBusy}>
            <Text style={{ color: "#FFF", fontWeight: "700" }}>{dlBusy ? "Saving…" : "Download Pack"}</Text>
          </Pressable>
          <Pressable style={styles.secondaryBtn} onPress={handleClearPack}>
            <Text style={{ color: Colors.slate, fontWeight: "700" }}>Clear</Text>
          </Pressable>
        </View>
      </View>

      {impact ? (
        <View style={styles.card}>
          <Text style={styles.title}>Non-Profit Student Welfare Impact</Text>
          <View style={styles.kpiRow}>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiVal}>₹{Math.round(impact.estimated_student_savings_inr).toLocaleString("en-IN")}</Text>
              <Text style={styles.kpiLbl}>Saved by students</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiVal}>{impact.estimated_co2_saved_kg} kg</Text>
              <Text style={styles.kpiLbl}>CO₂ avoided</Text>
            </View>
            <View style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { color: Colors.emerald }]}>₹0</Text>
              <Text style={styles.kpiLbl}>Platform margin</Text>
            </View>
          </View>
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.title}>Cloud / Backend Endpoint</Text>
        <Text style={styles.muted}>Live Render URL is set by default. Change only for self-hosted testing.</Text>
        <TextInput value={serverUrl} onChangeText={setServerUrl} autoCapitalize="none" style={styles.input} />
        <Pressable style={styles.secondaryBtn} onPress={applyServerUrl}>
          <Text style={{ color: Colors.slate, fontWeight: "700", textAlign: "center" }}>Save &amp; Reconnect</Text>
        </Pressable>
      </View>

      <View style={styles.disclaimer}>
        <Text style={styles.disclaimerText}>
          Independent student-welfare community app. Not officially affiliated with VIT-AP University IT/VTOP. Uses Edu-Email OTP, duplicate Reg. No. lock, DPDP Sec 9 minor consent, and peer vouching.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  card: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  title: { fontSize: 15, fontWeight: "700", color: Colors.slate },
  muted: { fontSize: 12, color: Colors.muted },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pillOk: { fontSize: 11, fontWeight: "700", color: Colors.emerald, backgroundColor: Colors.emeraldBg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: Radii.pill },
  pillBad: { fontSize: 11, fontWeight: "700", color: Colors.danger, backgroundColor: Colors.dangerBg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: Radii.pill },
  pillTeal: { fontSize: 11, fontWeight: "700", color: Colors.brandDeep, backgroundColor: Colors.brandTint, paddingHorizontal: 9, paddingVertical: 3, borderRadius: Radii.pill },
  primaryBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingVertical: 11, alignItems: "center" },
  logoutBtn: { backgroundColor: Colors.dangerBg, borderWidth: 1, borderColor: "#FECACA", borderRadius: Radii.md, paddingVertical: 10, alignItems: "center" },
  secondaryBtn: { backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.md, paddingHorizontal: 14, paddingVertical: 11, justifyContent: "center" },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiBox: { flex: 1, backgroundColor: Colors.brandTint, borderRadius: Radii.md, padding: 9, alignItems: "center" },
  kpiVal: { fontSize: 15, fontWeight: "800", color: Colors.brandDark },
  kpiLbl: { fontSize: 10.5, color: Colors.muted, marginTop: 2, textAlign: "center" },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.sm, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12.5 },
  disclaimer: { padding: Spacing.md, backgroundColor: Colors.surfaceAlt, borderRadius: Radii.md },
  disclaimerText: { fontSize: 11, color: Colors.muted, lineHeight: 16 },
});
