import React, { useEffect, useState } from "react";
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiFetch } from "../services/api";
import { cacheStartPin, readCachedStartPin } from "../services/offlineCache";
import { OfflineRouteMap } from "../components/OfflineRouteMap";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { FareEstimate, Hub, InstantRide, OfflinePack, RouteGeo, UserProfile } from "../services/types";

interface Props {
  hubs: Hub[];
  routes: Record<string, RouteGeo>;
  user: UserProfile | null;
  offline: boolean;
  offlinePack: OfflinePack | null;
  onOpenFaceCheck: () => void;
}

const MODE_TO_VEHICLE: Record<string, string> = {
  bike_pool: "bike",
  car_pool: "cab_mini",
  auto_meter: "auto",
  cab_pool: "cab_sedan",
};

const LUGGAGE_CHIPS = [
  { id: "BACKPACK_ONLY", label: "Backpack" },
  { id: "CABIN_BAG", label: "Cabin Bag" },
  { id: "TROLLEY_2", label: "Trolley" },
] as const;

export function RideScreen({ hubs, routes, user, offline, offlinePack, onOpenFaceCheck }: Props) {
  const [pickupId, setPickupId] = useState(hubs[0]?.hub_id || "vitap-gate1");
  const [dropId, setDropId] = useState(hubs[3]?.hub_id || hubs[1]?.hub_id || "vja-rly");
  const [estimate, setEstimate] = useState<FareEstimate | null>(null);
  const [selectedMode, setSelectedMode] = useState("bike_pool");
  const [luggage, setLuggage] = useState("BACKPACK_ONLY");
  const [activeRide, setActiveRide] = useState<InstantRide | null>(null);
  const [cachedPin, setCachedPin] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    readCachedStartPin().then(setCachedPin);
  }, []);

  useEffect(() => {
    if (hubs.length && !hubs.some((h) => h.hub_id === pickupId)) setPickupId(hubs[0].hub_id);
    if (hubs.length > 1 && !hubs.some((h) => h.hub_id === dropId)) {
      const alt = hubs.find((h) => h.hub_id !== hubs[0].hub_id);
      if (alt) setDropId(alt.hub_id);
    }
  }, [hubs]);

  useEffect(() => {
    if (offline || !pickupId || !dropId || pickupId === dropId) return;
    let alive = true;
    apiFetch<FareEstimate>("/api/campus/fare-estimate", {
      method: "POST",
      body: { pickup_hub_id: pickupId, drop_hub_id: dropId, traffic: "auto", weather: "auto" },
    })
      .then((res) => { if (alive) setEstimate(res); })
      .catch(() => {});
    return () => { alive = false; };
  }, [pickupId, dropId, offline]);

  // Live 2.5s polling while waiting for Lift Giver acceptance or during active ride
  useEffect(() => {
    if (offline || !activeRide?.ride_id) return;
    if (activeRide.status === "COMPLETED" || activeRide.status === "CANCELLED") return;
    const t = setInterval(() => {
      apiFetch<InstantRide>(`/api/instant/${activeRide.ride_id}`)
        .then((fresh) => {
          if (fresh) {
            if (activeRide.status === "REQUESTED" && fresh.status === "ACCEPTED") {
              Alert.alert("Lift Giver Accepted!", `${fresh.accepted_giver?.display_name || "Verified student"} is heading to pickup.\nShare Start PIN: ${fresh.start_pin}`);
            }
            setActiveRide(fresh);
          }
        })
        .catch(() => {});
    }, 2500);
    return () => clearInterval(t);
  }, [offline, activeRide?.ride_id, activeRide?.status]);

  const activeRoute =
    (estimate?.corridor_id && routes[estimate.corridor_id]) ||
    routes["vitap-vja-stn"] ||
    offlinePack?.routes?.["vitap-vja-stn"] ||
    Object.values(routes)[0] ||
    null;

  const pickup = hubs.find((h) => h.hub_id === pickupId);
  const drop = hubs.find((h) => h.hub_id === dropId);

  async function bookRide(mode: "LIVE_GIVER" | "AUTO" = "LIVE_GIVER") {
    if (offline) {
      Alert.alert("Offline Mode", "Reconnect briefly to request a ride. Your cached Start PIN remains below.");
      return;
    }
    setBusy(true);
    try {
      const vehicleClass = MODE_TO_VEHICLE[selectedMode] || "bike";
      const ride = await apiFetch<InstantRide>("/api/instant/book", {
        method: "POST",
        body: {
          rider_id: user?.user_id || "u-ananya",
          vehicle_class: vehicleClass,
          pickup_hub_id: pickupId,
          drop_hub_id: dropId,
          state_code: pickup?.state || "AP",
          dispatch_mode: mode,
          requested_luggage: luggage,
        },
      });
      setActiveRide(ride);
      if (ride.start_pin) {
        const pinObj = { rideId: ride.ride_id, pin: ride.start_pin, pickup: pickup?.name || pickupId, drop: drop?.name || dropId };
        await cacheStartPin(pinObj);
        setCachedPin(pinObj);
      }
      Alert.alert(
        mode === "LIVE_GIVER" ? "Request Sent!" : "Ride Confirmed",
        mode === "LIVE_GIVER"
          ? `Waiting for an online VIT-AP Lift Giver to accept.\nYour private Start PIN: ${ride.start_pin}`
          : `Auto-matched captain on the way!\nStart PIN: ${ride.start_pin}`
      );
    } catch (e: any) {
      if (e?.code === "FACE_RECHECK_REQUIRED") onOpenFaceCheck();
      else Alert.alert("Booking Failed", e?.message || "Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelActiveRide() {
    if (!activeRide) return;
    try {
      const updated = await apiFetch<InstantRide>(`/api/instant/${activeRide.ride_id}/cancel`, {
        method: "POST",
        body: { user_id: user?.user_id },
      });
      setActiveRide(updated);
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not cancel.");
    }
  }

  async function markHelmetChecked() {
    if (!activeRide) return;
    try {
      const updated = await apiFetch<InstantRide>(`/api/instant/${activeRide.ride_id}/helmet-check`, { method: "POST" });
      setActiveRide(updated);
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not confirm helmet.");
    }
  }

  async function completeRide() {
    if (!activeRide) return;
    try {
      const updated = await apiFetch<InstantRide>(`/api/instant/${activeRide.ride_id}/complete`, { method: "POST", body: { rating: 5 } });
      setActiveRide(updated);
      Alert.alert("Ride Completed!", "You can now leave a voluntary tip (post-trip only).");
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not complete ride.");
    }
  }

  async function sendTip(amount: number) {
    if (!activeRide) return;
    try {
      const updated = await apiFetch<InstantRide>(`/api/instant/${activeRide.ride_id}/tip`, {
        method: "POST",
        body: { amount },
      });
      setActiveRide(updated);
      Alert.alert("Thank You!", `₹${amount} tip sent directly (100% goes to your Lift Giver).`);
    } catch (e: any) {
      Alert.alert("Tip Locked", e?.message || "Complete the ride first.");
    }
  }

  async function triggerSos() {
    if (activeRide) {
      apiFetch(`/api/instant/${activeRide.ride_id}/sos`, { method: "POST", body: { type: "MOBILE_RIDER_SOS" } }).catch(() => {});
    }
    Alert.alert("SOS Alert Raised", "Campus Safety Alert logged. Call 112 immediately if in danger.", [
      { text: "Call 112", style: "destructive", onPress: () => Linking.openURL("tel:112").catch(() => {}) },
      { text: "Close", style: "cancel" },
    ]);
  }

  const graceMins = activeRide?.grace_until ? Math.max(0, Math.ceil((activeRide.grace_until - Date.now()) / 60000)) : 5;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <OfflineRouteMap
        route={activeRoute}
        title={`${pickup?.name?.split(" ")[0] || "VIT-AP"} → ${drop?.name?.split(" ")[0] || "VJA"}`}
        offline={offline}
      />

      {activeRide && activeRide.status !== "CANCELLED" ? (
        <View style={[styles.card, { borderColor: activeRide.status === "REQUESTED" ? Colors.warn : Colors.brand, borderWidth: 2 }]}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>
              {activeRide.status === "REQUESTED"
                ? "⏳ Searching for Lift Giver…"
                : activeRide.status === "ACCEPTED" || activeRide.status === "ON_THE_WAY"
                ? "✓ Lift Giver On The Way"
                : activeRide.status === "IN_PROGRESS"
                ? "◈ Ride In Progress"
                : "✓ Ride Completed"}
            </Text>
            <Pressable style={styles.sosChip} onPress={triggerSos}>
              <Text style={styles.sosText}>SOS 112</Text>
            </Pressable>
          </View>

          <Text style={styles.muted}>
            {activeRide.pickup_hub} → {activeRide.drop_hub} · ₹{activeRide.base_fare_inr} (0% fee)
          </Text>

          {activeRide.accepted_giver ? (
            <View style={styles.giverBox}>
              <Text style={styles.giverName}>{activeRide.accepted_giver.display_name}</Text>
              <Text style={styles.muted}>
                {activeRide.accepted_giver.vehicle_reg || "Verified Vehicle"} · {activeRide.accepted_giver.trust_tier?.replace(/_/g, " ") || "VERIFIED"}
                {activeRide.accepted_giver.spare_helmet ? " · Spare Helmet ✓" : ""}
              </Text>
            </View>
          ) : activeRide.captain ? (
            <View style={styles.giverBox}>
              <Text style={styles.giverName}>{activeRide.captain.name}</Text>
              <Text style={styles.muted}>{activeRide.captain.vehicle_no} · Masked {activeRide.masked_call_pair}</Text>
            </View>
          ) : null}

          {activeRide.status !== "COMPLETED" ? (
            <View style={styles.pinBox}>
              <Text style={styles.pinLabel}>Share this private PIN ONLY at pickup</Text>
              <Text style={styles.pinBig}>{activeRide.start_pin}</Text>
              <Text style={styles.muted}>Gate grace: {graceMins} min · Masked call: {activeRide.masked_call_pair}</Text>
            </View>
          ) : null}

          {activeRide.vehicle_class === "bike" && !activeRide.helmet_checked && activeRide.status !== "COMPLETED" ? (
            <Pressable style={styles.emeraldBtn} onPress={markHelmetChecked}>
              <Text style={styles.primaryBtnText}>Confirm Helmet On ✓</Text>
            </Pressable>
          ) : null}

          <View style={styles.actionRow}>
            {activeRide.status === "REQUESTED" || activeRide.status === "ACCEPTED" ? (
              <Pressable style={[styles.secBtn, { flex: 1 }]} onPress={cancelActiveRide}>
                <Text style={styles.secBtnText}>Cancel</Text>
              </Pressable>
            ) : null}
            {activeRide.status === "IN_PROGRESS" || activeRide.status === "ON_THE_WAY" ? (
              <Pressable style={[styles.primaryBtn, { flex: 1, marginTop: 0 }]} onPress={completeRide}>
                <Text style={styles.primaryBtnText}>Complete Ride</Text>
              </Pressable>
            ) : null}
          </View>

          {activeRide.status === "COMPLETED" ? (
            <View style={styles.tipBox}>
              <Text style={styles.label}>Optional Post-Trip Tip (100% to Lift Giver)</Text>
              <View style={styles.actionRow}>
                {[10, 20, 50].map((amt) => (
                  <Pressable key={amt} style={styles.tipBtn} onPress={() => sendTip(amt)}>
                    <Text style={styles.tipBtnText}>+ ₹{amt}</Text>
                  </Pressable>
                ))}
                <Pressable style={styles.secBtn} onPress={() => setActiveRide(null)}>
                  <Text style={styles.secBtnText}>New Ride</Text>
                </Pressable>
              </View>
              {activeRide.tip_inr ? <Text style={styles.muted}>Tip added: ₹{activeRide.tip_inr}</Text> : null}
            </View>
          ) : (
            <Text style={styles.tipNote}>Tipping is locked until completion (MVAG 2025 / zero dark patterns).</Text>
          )}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Where are you going?</Text>
        <Text style={styles.label}>Pickup (Safe Meet Hub)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {hubs.slice(0, 8).map((h) => (
            <Pressable key={h.hub_id} onPress={() => setPickupId(h.hub_id)} style={[styles.chip, pickupId === h.hub_id && styles.chipActive]}>
              <Text style={[styles.chipText, pickupId === h.hub_id && styles.chipTextActive]}>{h.name.split("(")[0].trim()}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={[styles.label, { marginTop: Spacing.sm }]}>Drop Destination</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {hubs.slice(0, 8).map((h) => (
            <Pressable key={h.hub_id} onPress={() => setDropId(h.hub_id)} style={[styles.chip, dropId === h.hub_id && styles.chipActive]}>
              <Text style={[styles.chipText, dropId === h.hub_id && styles.chipTextActive]}>{h.name.split("(")[0].trim()}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={[styles.label, { marginTop: Spacing.sm }]}>Luggage</Text>
        <View style={styles.actionRow}>
          {LUGGAGE_CHIPS.map((l) => (
            <Pressable key={l.id} onPress={() => setLuggage(l.id)} style={[styles.chip, luggage === l.id && styles.chipActive, { marginRight: 0 }]}>
              <Text style={[styles.chipText, luggage === l.id && styles.chipTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>

        {estimate ? (
          <View style={styles.factorBox}>
            <Text style={styles.factorTitle}>
              4-Factor Fair Fare · {estimate.distance_km} km · {estimate.est_duration_min} min
            </Text>
            <Text style={styles.factorSub}>
              {estimate.weather_live?.label || "Clear"} {estimate.weather_live?.temp_c ?? 26}°C · Traffic {estimate.factors?.traffic?.mult ?? 1}× · Time {estimate.factors?.time?.mult ?? 1}× · Cap 1.45×
            </Text>
          </View>
        ) : null}

        <View style={styles.vehicleRow}>
          {(estimate?.modes || [
            { mode: "bike_pool", label: "Bike Pool", fare_inr: 109 },
            { mode: "car_pool", label: "Car Seat", fare_inr: 149 },
            { mode: "auto_meter", label: "Auto", fare_inr: 366 },
          ]).slice(0, 3).map((v) => (
            <Pressable key={v.mode} onPress={() => setSelectedMode(v.mode)} style={[styles.vehicleCard, selectedMode === v.mode && styles.vehicleActive]}>
              <Text style={styles.vehicleLabel}>{v.label.replace("Student ", "")}</Text>
              <Text style={styles.vehicleFare}>₹{Math.round(v.fare_inr)}</Text>
              <Text style={styles.vehicleHint}>₹0 fee</Text>
            </Pressable>
          ))}
        </View>

        <Pressable style={[styles.primaryBtn, busy && { opacity: 0.6 }]} onPress={() => bookRide("LIVE_GIVER")} disabled={busy}>
          <Text style={styles.primaryBtnText}>{busy ? "Sending request…" : "Request Verified Lift Giver"}</Text>
        </Pressable>
        <Pressable style={styles.secBtn} onPress={() => bookRide("AUTO")} disabled={busy}>
          <Text style={styles.secBtnText}>Instant Auto-Match Fallback (No Wait)</Text>
        </Pressable>
      </View>

      {!activeRide && cachedPin ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Cached Offline Start PIN</Text>
          <Text style={styles.pinBig}>PIN: {cachedPin.pin}</Text>
          <Text style={styles.muted}>{cachedPin.pickup} → {cachedPin.drop}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  card: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  cardTitle: { fontSize: 15.5, fontWeight: "800", color: Colors.slate, flexShrink: 1 },
  label: { fontSize: 11.5, fontWeight: "700", color: Colors.muted },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  chipRow: { flexDirection: "row", marginTop: 2 },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: Radii.pill, backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border, marginRight: 7 },
  chipActive: { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark },
  chipText: { fontSize: 11.5, fontWeight: "600", color: Colors.slate },
  chipTextActive: { color: "#FFFFFF" },
  factorBox: { backgroundColor: Colors.brandTint, borderRadius: Radii.md, padding: 10, borderWidth: 1, borderColor: "#CCFBF1" },
  factorTitle: { fontSize: 12, fontWeight: "700", color: Colors.brandDeep },
  factorSub: { fontSize: 11, color: Colors.muted, marginTop: 2 },
  vehicleRow: { flexDirection: "row", gap: 8 },
  vehicleCard: { flex: 1, padding: 10, borderRadius: Radii.md, borderWidth: 1.5, borderColor: Colors.border, alignItems: "center", backgroundColor: Colors.surface },
  vehicleActive: { borderColor: Colors.brand, backgroundColor: Colors.brandTint },
  vehicleLabel: { fontSize: 11.5, fontWeight: "700", color: Colors.slate, textAlign: "center" },
  vehicleFare: { fontSize: 18, fontWeight: "800", color: Colors.brandDark, marginTop: 2 },
  vehicleHint: { fontSize: 10, color: Colors.emerald, fontWeight: "700" },
  primaryBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingVertical: 13, alignItems: "center", marginTop: 4 },
  emeraldBtn: { backgroundColor: Colors.emerald, borderRadius: Radii.md, paddingVertical: 11, alignItems: "center" },
  secBtn: { backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.md, paddingVertical: 10, paddingHorizontal: 14, alignItems: "center" },
  secBtnText: { color: Colors.slate, fontSize: 12.5, fontWeight: "700" },
  primaryBtnText: { color: "#FFFFFF", fontSize: 13.5, fontWeight: "800" },
  giverBox: { backgroundColor: Colors.emeraldBg, borderRadius: Radii.md, padding: 10, borderWidth: 1, borderColor: "#A7F3D0" },
  giverName: { fontSize: 14, fontWeight: "800", color: Colors.slate },
  pinBox: { backgroundColor: Colors.brandTint, borderRadius: Radii.md, padding: 10, alignItems: "center", borderWidth: 1, borderColor: "#99F6E4" },
  pinLabel: { fontSize: 11, fontWeight: "600", color: Colors.brandDeep },
  pinBig: { fontSize: 28, fontWeight: "900", color: Colors.brandDark, letterSpacing: 4 },
  sosChip: { backgroundColor: Colors.danger, paddingHorizontal: 10, paddingVertical: 5, borderRadius: Radii.pill },
  sosText: { color: "#FFF", fontSize: 11, fontWeight: "800" },
  tipBox: { gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.surfaceAlt },
  tipBtn: { backgroundColor: Colors.emeraldBg, borderWidth: 1, borderColor: Colors.emerald, borderRadius: Radii.pill, paddingHorizontal: 12, paddingVertical: 7 },
  tipBtnText: { color: Colors.emerald, fontWeight: "800", fontSize: 12 },
  muted: { fontSize: 12, color: Colors.muted },
  tipNote: { fontSize: 10.5, color: Colors.subtle },
});
