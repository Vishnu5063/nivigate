import React, { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../services/api";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { DriverDashboard, InstantRide, UserProfile } from "../services/types";

interface Props {
  user: UserProfile;
  offline: boolean;
  onUserUpdated: (u: UserProfile) => void;
  onOpenFaceCheck: () => void;
}

const VEHICLES = [
  { id: "bike", label: "Bike" },
  { id: "auto", label: "Auto" },
  { id: "cab_mini", label: "Hatchback" },
  { id: "cab_sedan", label: "Sedan" },
] as const;

const CORRIDORS = [
  { id: "vitap-vja-stn", label: "VIT→VJA" },
  { id: "vitap-gnt-cap", label: "VIT→GNT" },
  { id: "vitap-vga-air", label: "VIT→VGA" },
  { id: "vitap-internal", label: "Campus" },
] as const;

export function DriverScreen({ user, offline, onUserUpdated, onOpenFaceCheck }: Props) {
  const [dash, setDash] = useState<DriverDashboard | null>(null);
  const [online, setOnline] = useState(Boolean(user.is_online));
  const [vehicle, setVehicle] = useState(user.active_vehicle_class || "bike");
  const [corridor, setCorridor] = useState(user.preferred_corridor_id || "vitap-vja-stn");
  const [pinMap, setPinMap] = useState<Record<string, string>>({});
  const [helmetMap, setHelmetMap] = useState<Record<string, boolean>>({});
  const [showPoolForm, setShowPoolForm] = useState(false);
  const [departLabel, setDepartLabel] = useState("Today · 05:30 PM");
  const [poolSeats, setPoolSeats] = useState("2");
  const [transportRef, setTransportRef] = useState("");
  const [busy, setBusy] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (offline) return;
    try {
      const data = await apiFetch<DriverDashboard>(`/api/driver/requests?user_id=${encodeURIComponent(user.user_id)}`);
      setDash(data);
      setOnline(data.is_online);
    } catch {}
  }, [offline, user.user_id]);

  useEffect(() => {
    loadDashboard();
    if (offline) return;
    const t = setInterval(loadDashboard, 2500);
    return () => clearInterval(t);
  }, [loadDashboard, offline]);

  async function toggleOnline(nextVal: boolean) {
    setBusy(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>("/api/driver/status", {
        method: "POST",
        body: { user_id: user.user_id, is_online: nextVal, active_vehicle_class: vehicle, preferred_corridor_id: corridor },
      });
      setOnline(Boolean(res.user.is_online));
      onUserUpdated(res.user);
      loadDashboard();
    } catch (e: any) {
      if (e?.code === "FACE_RECHECK_REQUIRED") onOpenFaceCheck();
      else Alert.alert("Status Error", e?.message || "Could not update online status.");
    } finally {
      setBusy(false);
    }
  }

  async function acceptRide(ride: InstantRide) {
    setBusy(true);
    try {
      await apiFetch(`/api/driver/rides/${ride.ride_id}/accept`, {
        method: "POST",
        body: { driver_user_id: user.user_id },
      });
      Alert.alert("Ride Accepted!", `Head to ${ride.pickup_hub}. Ask ${ride.rider_name || "rider"} for their 4-digit Start PIN.`);
      loadDashboard();
    } catch (e: any) {
      if (e?.code === "FACE_RECHECK_REQUIRED") onOpenFaceCheck();
      else Alert.alert("Already Taken", e?.message || "Could not accept ride.");
      loadDashboard();
    } finally {
      setBusy(false);
    }
  }

  async function declineRide(rideId: string) {
    try {
      await apiFetch(`/api/driver/rides/${rideId}/decline`, { method: "POST", body: { driver_user_id: user.user_id } });
      loadDashboard();
    } catch {}
  }

  async function startRide(ride: InstantRide) {
    const pin = (pinMap[ride.ride_id] || "").trim();
    if (pin.length !== 4) {
      Alert.alert("Enter 4-Digit PIN", "Ask the rider for the 4-digit Start PIN displayed on their phone.");
      return;
    }
    try {
      await apiFetch(`/api/driver/rides/${ride.ride_id}/start`, {
        method: "POST",
        body: { driver_user_id: user.user_id, pin, helmet_confirmed: Boolean(helmetMap[ride.ride_id]) },
      });
      Alert.alert("PIN Verified — Ride Started!", "Safe journey! Follow safe campus speed limits.");
      loadDashboard();
    } catch (e: any) {
      Alert.alert("Cannot Start", e?.message || "Check PIN and helmet checkbox.");
    }
  }

  async function completeRide(rideId: string) {
    try {
      const res = await apiFetch<{ ride: InstantRide }>(`/api/driver/rides/${rideId}/complete`, {
        method: "POST",
        body: { driver_user_id: user.user_id },
      });
      Alert.alert("Completed!", `₹${res.ride.base_fare_inr} credited directly (₹0 platform fee).`);
      loadDashboard();
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not complete ride.");
    }
  }

  async function publishPoolTrip() {
    try {
      await apiFetch("/api/corridors/trips", {
        method: "POST",
        body: {
          host_user_id: user.user_id,
          corridor_id: corridor,
          vehicle_class: vehicle === "auto" ? "hatchback" : vehicle === "cab_mini" ? "hatchback" : vehicle === "cab_sedan" ? "sedan" : "bike",
          total_seats: Math.max(1, Math.min(4, Number(poolSeats) || 2)),
          departure_label: departLabel.trim() || "Today · 05:30 PM",
          luggage_tier: vehicle === "bike" ? "BACKPACK_ONLY" : vehicle === "cab_sedan" ? "TROLLEY_2" : "CABIN_BAG",
          transport_ref: transportRef.trim() || undefined,
          spare_helmet: true,
        },
      });
      setShowPoolForm(false);
      setTransportRef("");
      Alert.alert("Pool Published!", "Batchmates can now book A→B→C seats with Crowd Rebate.");
      loadDashboard();
    } catch (e: any) {
      if (e?.code === "FACE_RECHECK_REQUIRED") onOpenFaceCheck();
      else Alert.alert("Cannot Publish Pool", e?.message || "Check trip details.");
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Hero GO ONLINE / OFFLINE Captain Switch */}
      <View style={[styles.heroCard, online ? styles.heroOnline : styles.heroOffline]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.heroTitle}>{online ? "YOU ARE ONLINE" : "YOU ARE OFFLINE"}</Text>
          <Text style={styles.heroSub}>
            {online ? "Accepting student lift requests · ₹0 commission" : "Go online to accept nearby rides & earn 100% cost-share"}
          </Text>
        </View>
        <Pressable disabled={busy} onPress={() => toggleOnline(!online)} style={[styles.toggleBtn, online ? styles.stopBtn : styles.goBtn]}>
          <Text style={styles.toggleText}>{online ? "GO OFF" : "GO LIVE"}</Text>
        </Pressable>
      </View>

      <View style={styles.kpiRow}>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiVal}>₹{Math.round(dash?.earnings_inr || 0)}</Text>
          <Text style={styles.kpiLbl}>Cost-Share Earned</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={styles.kpiVal}>{dash?.completed_count || 0}</Text>
          <Text style={styles.kpiLbl}>Lifts Completed</Text>
        </View>
        <View style={styles.kpiBox}>
          <Text style={[styles.kpiVal, { color: Colors.emerald }]}>₹0</Text>
          <Text style={styles.kpiLbl}>Platform Fee</Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Vehicle &amp; Preferred Route</Text>
        <View style={styles.chipRow}>
          {VEHICLES.map((v) => (
            <Pressable key={v.id} onPress={() => setVehicle(v.id)} style={[styles.chip, vehicle === v.id && styles.chipActive]}>
              <Text style={[styles.chipText, vehicle === v.id && { color: "#FFF" }]}>{v.label}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.chipRow}>
          {CORRIDORS.map((c) => (
            <Pressable key={c.id} onPress={() => setCorridor(c.id)} style={[styles.chip, corridor === c.id && styles.chipActive]}>
              <Text style={[styles.chipText, corridor === c.id && { color: "#FFF" }]}>{c.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* Active Accepted Rides (PIN Verify -> Start -> Complete) */}
      {(dash?.active_rides || []).map((r) => (
        <View key={r.ride_id} style={[styles.card, { borderColor: Colors.brand, borderWidth: 2 }]}>
          <Text style={styles.cardTitle}>
            {r.status === "IN_PROGRESS" ? "◈ Ride In Progress" : "✓ Accepted — Enter Rider PIN to Start"}
          </Text>
          <Text style={styles.riderLine}>{r.rider_name || "VIT-AP Rider"} · ₹{r.base_fare_inr} (100% yours)</Text>
          <Text style={styles.muted}>{r.pickup_hub} → {r.drop_hub}</Text>

          {r.status !== "IN_PROGRESS" ? (
            <>
              <TextInput
                keyboardType="number-pad"
                maxLength={4}
                placeholder="Ask rider for 4-digit Start PIN"
                value={pinMap[r.ride_id] || ""}
                onChangeText={(txt) => setPinMap((m) => ({ ...m, [r.ride_id]: txt }))}
                style={styles.pinInput}
              />
              {r.vehicle_class === "bike" ? (
                <Pressable
                  onPress={() => setHelmetMap((m) => ({ ...m, [r.ride_id]: !m[r.ride_id] }))}
                  style={[styles.chkRow, helmetMap[r.ride_id] && styles.chkActive]}
                >
                  <Text style={styles.chkText}>{helmetMap[r.ride_id] ? "☑" : "☐"} Both rider &amp; I are wearing helmets</Text>
                </Pressable>
              ) : null}
              <Pressable style={styles.emeraldBtn} onPress={() => startRide(r)}>
                <Text style={styles.btnText}>Verify PIN &amp; Start Ride</Text>
              </Pressable>
            </>
          ) : (
            <Pressable style={styles.primaryBtn} onPress={() => completeRide(r.ride_id)}>
              <Text style={styles.btnText}>Drop Complete · Credit ₹{r.base_fare_inr}</Text>
            </Pressable>
          )}
        </View>
      ))}

      {/* Live Incoming Requests Feed */}
      <Text style={styles.sectionTitle}>
        Incoming Lift Requests ({dash?.pending_rides?.length || 0})
      </Text>
      {!dash?.pending_rides?.length ? (
        <View style={styles.card}>
          <Text style={styles.muted}>
            {online
              ? "Waiting for riders to request a lift… Auto-refreshes every 2.5s. Switch to Rider mode or ask a friend to book!"
              : "Tap GO LIVE above to receive student lift requests."}
          </Text>
        </View>
      ) : (
        dash.pending_rides.map((r) => (
          <View key={r.ride_id} style={[styles.card, { borderColor: Colors.warn }]}>
            <View style={styles.rowBetween}>
              <Text style={styles.riderLine}>{r.rider_name || "VIT-AP Student"}</Text>
              <Text style={styles.farePill}>₹{r.base_fare_inr} · {r.distance_km} km</Text>
            </View>
            <Text style={styles.routeText}>{r.pickup_hub} → {r.drop_hub}</Text>
            <Text style={styles.muted}>{r.vehicle_class.toUpperCase()} · {r.requested_luggage || "BACKPACK_ONLY"}</Text>
            <View style={styles.actionRow}>
              <Pressable style={[styles.emeraldBtn, { flex: 1 }]} onPress={() => acceptRide(r)} disabled={busy}>
                <Text style={styles.btnText}>ACCEPT RIDE</Text>
              </Pressable>
              <Pressable style={styles.declineBtn} onPress={() => declineRide(r.ride_id)}>
                <Text style={styles.declineText}>Decline</Text>
              </Pressable>
            </View>
          </View>
        ))
      )}

      {/* Offer New A->B->C Pool */}
      <Pressable style={styles.secBtn} onPress={() => setShowPoolForm((v) => !v)}>
        <Text style={styles.secBtnText}>{showPoolForm ? "Hide Pool Form" : "+ Offer New A→B→C Student Pool"}</Text>
      </Pressable>
      {showPoolForm ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Offer Shared Corridor Trip</Text>
          <TextInput style={styles.input} value={departLabel} onChangeText={setDepartLabel} placeholder="Departure (e.g. Today · 05:30 PM)" />
          <TextInput style={styles.input} value={poolSeats} onChangeText={setPoolSeats} keyboardType="number-pad" placeholder="Open Seats (1–4)" />
          <TextInput style={styles.input} value={transportRef} onChangeText={setTransportRef} placeholder="Optional Train/Flight # (e.g. 12727)" />
          <Pressable style={styles.primaryBtn} onPress={publishPoolTrip}>
            <Text style={styles.btnText}>Publish Pool Trip</Text>
          </Pressable>
        </View>
      ) : null}

      {(dash?.my_pool_trips?.length || 0) > 0 ? (
        <>
          <Text style={styles.sectionTitle}>My Hosted Pool Trips</Text>
          {dash!.my_pool_trips.map((t) => (
            <View key={t.trip_id} style={styles.card}>
              <Text style={styles.riderLine}>{t.corridor_name}</Text>
              <Text style={styles.muted}>{t.departure_label} · {t.stats.filled_slots}/{t.stats.total_slots} seat-legs filled · ₹{t.est_cost_cap_inr} cap</Text>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  heroCard: { borderRadius: Radii.lg, padding: Spacing.md, flexDirection: "row", alignItems: "center", gap: 12 },
  heroOnline: { backgroundColor: "#065F46" },
  heroOffline: { backgroundColor: Colors.slate },
  heroTitle: { color: "#FFF", fontSize: 16, fontWeight: "900" },
  heroSub: { color: "#CCFBF1", fontSize: 11.5, marginTop: 2 },
  toggleBtn: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: Radii.pill },
  goBtn: { backgroundColor: Colors.brand },
  stopBtn: { backgroundColor: Colors.danger },
  toggleText: { color: "#FFF", fontWeight: "900", fontSize: 12 },
  kpiRow: { flexDirection: "row", gap: 8 },
  kpiBox: { flex: 1, backgroundColor: Colors.surface, borderRadius: Radii.md, padding: 10, borderWidth: 1, borderColor: Colors.border, alignItems: "center" },
  kpiVal: { fontSize: 16, fontWeight: "800", color: Colors.brandDark },
  kpiLbl: { fontSize: 10.5, color: Colors.muted, marginTop: 2, textAlign: "center" },
  card: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  sectionTitle: { fontSize: 14, fontWeight: "800", color: Colors.slate, marginTop: 4 },
  cardTitle: { fontSize: 15, fontWeight: "800", color: Colors.slate },
  label: { fontSize: 11.5, fontWeight: "700", color: Colors.muted },
  riderLine: { fontSize: 14, fontWeight: "800", color: Colors.slate },
  routeText: { fontSize: 13, fontWeight: "600", color: Colors.slate },
  muted: { fontSize: 12, color: Colors.muted },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  actionRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: Radii.pill, backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border },
  chipActive: { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark },
  chipText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  farePill: { backgroundColor: Colors.emeraldBg, color: Colors.emerald, fontWeight: "800", fontSize: 12, paddingHorizontal: 9, paddingVertical: 3, borderRadius: Radii.pill },
  pinInput: { borderWidth: 1.5, borderColor: Colors.brand, borderRadius: Radii.md, paddingHorizontal: 12, paddingVertical: 10, fontSize: 18, fontWeight: "800", letterSpacing: 6, textAlign: "center" },
  chkRow: { padding: 9, borderRadius: Radii.sm, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.bg },
  chkActive: { borderColor: Colors.emerald, backgroundColor: Colors.emeraldBg },
  chkText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  emeraldBtn: { backgroundColor: Colors.emerald, borderRadius: Radii.md, paddingVertical: 12, alignItems: "center" },
  primaryBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingVertical: 12, alignItems: "center" },
  btnText: { color: "#FFF", fontWeight: "800", fontSize: 13 },
  declineBtn: { backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.md, paddingVertical: 12, paddingHorizontal: 16 },
  declineText: { color: Colors.slate, fontWeight: "700", fontSize: 12.5 },
  secBtn: { backgroundColor: Colors.brandTint, borderWidth: 1, borderColor: "#99F6E4", borderRadius: Radii.md, paddingVertical: 11, alignItems: "center" },
  secBtnText: { color: Colors.brandDeep, fontWeight: "800", fontSize: 13 },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.sm, paddingHorizontal: 10, paddingVertical: 9, fontSize: 13 },
});
