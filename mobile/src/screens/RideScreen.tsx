import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { apiFetch } from "../services/api";
import { cacheStartPin, readCachedStartPin } from "../services/offlineCache";
import { OfflineRouteMap } from "../components/OfflineRouteMap";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { FareEstimate, Hub, OfflinePack, RouteGeo, UserProfile } from "../services/types";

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

export function RideScreen({ hubs, routes, user, offline, offlinePack, onOpenFaceCheck }: Props) {
  const [pickupId, setPickupId] = useState(hubs[0]?.hub_id || "vitap-gate1");
  const [dropId, setDropId] = useState(hubs[3]?.hub_id || hubs[1]?.hub_id || "vja-rly");
  const [estimate, setEstimate] = useState<FareEstimate | null>(null);
  const [selectedMode, setSelectedMode] = useState("bike_pool");
  const [activeRide, setActiveRide] = useState<any>(null);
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

  const activeRoute =
    (estimate?.corridor_id && routes[estimate.corridor_id]) ||
    routes["vitap-vja-stn"] ||
    offlinePack?.routes?.["vitap-vja-stn"] ||
    Object.values(routes)[0] ||
    null;

  const pickup = hubs.find((h) => h.hub_id === pickupId);
  const drop = hubs.find((h) => h.hub_id === dropId);

  async function bookRide() {
    if (offline) {
      Alert.alert("Offline Mode", "Reconnect briefly to book. Your cached Start PIN remains visible below.");
      return;
    }
    setBusy(true);
    try {
      const vehicleClass = MODE_TO_VEHICLE[selectedMode] || "bike";
      const ride = await apiFetch("/api/instant/book", {
        method: "POST",
        body: {
          rider_id: user?.user_id || "u-ananya",
          vehicle_class: vehicleClass,
          pickup_hub_id: pickupId,
          drop_hub_id: dropId,
          state_code: pickup?.state || "AP",
        },
      });
      setActiveRide(ride);
      const pinObj = {
        rideId: ride.ride_id,
        pin: ride.start_pin,
        pickup: pickup?.name || pickupId,
        drop: drop?.name || dropId,
      };
      await cacheStartPin(pinObj);
      setCachedPin(pinObj);
      Alert.alert("Ride Confirmed", `Start PIN: ${ride.start_pin}\n5-min gate grace timer active.`);
    } catch (e: any) {
      if (e?.code === "FACE_RECHECK_REQUIRED") {
        onOpenFaceCheck();
      } else {
        Alert.alert("Booking Failed", e?.message || "Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function markHelmetChecked() {
    if (!activeRide) return;
    try {
      const updated = await apiFetch(`/api/instant/${activeRide.ride_id}/helmet-check`, { method: "POST" });
      setActiveRide(updated);
      Alert.alert("Helmet Confirmed", "Safe to roll! Remember 112 for emergencies.");
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not update helmet check.");
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <OfflineRouteMap
        route={activeRoute}
        title={`${pickup?.name?.split(" ")[0] || "VIT-AP"} → ${drop?.name?.split(" ")[0] || "VJA"}`}
        offline={offline}
      />

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Where are you heading?</Text>
        <Text style={styles.label}>From (Safe Meet Hub)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {hubs.slice(0, 8).map((h) => (
            <Pressable
              key={h.hub_id}
              onPress={() => setPickupId(h.hub_id)}
              style={[styles.chip, pickupId === h.hub_id && styles.chipActive]}
            >
              <Text style={[styles.chipText, pickupId === h.hub_id && styles.chipTextActive]}>
                {h.name.split("(")[0].trim()}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <Text style={[styles.label, { marginTop: Spacing.md }]}>To (Destination)</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipRow}>
          {hubs.slice(0, 8).map((h) => (
            <Pressable
              key={h.hub_id}
              onPress={() => setDropId(h.hub_id)}
              style={[styles.chip, dropId === h.hub_id && styles.chipActive]}
            >
              <Text style={[styles.chipText, dropId === h.hub_id && styles.chipTextActive]}>
                {h.name.split("(")[0].trim()}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {estimate ? (
          <View style={styles.factorBox}>
            <Text style={styles.factorTitle}>
              4-Factor Fair Fare · {estimate.distance_km} km · {estimate.est_duration_min} min
            </Text>
            <Text style={styles.factorSub}>
              Weather: {estimate.weather_live?.label || "Clear"} {estimate.weather_live?.temp_c ?? 26}°C ·{" "}
              Traffic {estimate.factors?.traffic?.mult ?? 1}× · Time {estimate.factors?.time?.mult ?? 1}× ·{" "}
              Factor {estimate.applied_multiplier ?? 1}× (Cap 1.45×)
            </Text>
          </View>
        ) : null}

        <View style={styles.vehicleRow}>
          {(estimate?.modes || [
            { mode: "bike_pool", label: "Bike Pool", fare_inr: 109 },
            { mode: "car_pool", label: "Car Seat", fare_inr: 149 },
            { mode: "auto_meter", label: "Auto", fare_inr: 366 },
          ]).slice(0, 3).map((v) => (
            <Pressable
              key={v.mode}
              onPress={() => setSelectedMode(v.mode)}
              style={[styles.vehicleCard, selectedMode === v.mode && styles.vehicleActive]}
            >
              <Text style={styles.vehicleLabel}>{v.label.replace("Student ", "")}</Text>
              <Text style={styles.vehicleFare}>₹{Math.round(v.fare_inr)}</Text>
              <Text style={styles.vehicleHint}>₹0 fee</Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
          onPress={bookRide}
          disabled={busy}
        >
          <Text style={styles.primaryBtnText}>
            {busy ? "Confirming atomically…" : "Book Instant Ride (0% Commission)"}
          </Text>
        </Pressable>
      </View>

      {(activeRide || cachedPin) ? (
        <View style={[styles.card, { borderColor: Colors.brand }]}>
          <Text style={styles.cardTitle}>
            {activeRide ? "Active Ride · 5-min Gate Grace" : "Cached Offline Start PIN"}
          </Text>
          <Text style={styles.pinBig}>PIN: {activeRide?.start_pin || cachedPin?.pin}</Text>
          <Text style={styles.muted}>
            {activeRide ? `${activeRide.pickup_hub} → ${activeRide.drop_hub}` : `${cachedPin?.pickup} → ${cachedPin?.drop}`}
          </Text>
          {activeRide && activeRide.vehicle_class === "bike" && !activeRide.helmet_checked ? (
            <Pressable style={styles.emeraldBtn} onPress={markHelmetChecked}>
              <Text style={styles.primaryBtnText}>Confirm Helmet Check Before Start</Text>
            </Pressable>
          ) : null}
          <Text style={styles.tipNote}>Tipping unlocks ONLY after completion (no dark patterns).</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: Radii.lg,
    padding: Spacing.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.sm,
  },
  cardTitle: { fontSize: 16, fontWeight: "700", color: Colors.slate },
  label: { fontSize: 12, fontWeight: "600", color: Colors.muted },
  chipRow: { flexDirection: "row", marginTop: 4 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceAlt,
    borderWidth: 1,
    borderColor: Colors.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark },
  chipText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  chipTextActive: { color: "#FFFFFF" },
  factorBox: {
    backgroundColor: Colors.brandTint,
    borderRadius: Radii.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: "#CCFBF1",
    marginTop: 6,
  },
  factorTitle: { fontSize: 12.5, fontWeight: "700", color: Colors.brandDeep },
  factorSub: { fontSize: 11.5, color: Colors.muted, marginTop: 2 },
  vehicleRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  vehicleCard: {
    flex: 1,
    padding: 10,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.border,
    alignItems: "center",
    backgroundColor: Colors.surface,
  },
  vehicleActive: { borderColor: Colors.brand, backgroundColor: Colors.brandTint },
  vehicleLabel: { fontSize: 12, fontWeight: "700", color: Colors.slate },
  vehicleFare: { fontSize: 18, fontWeight: "800", color: Colors.brandDark, marginTop: 2 },
  vehicleHint: { fontSize: 10, color: Colors.emerald, fontWeight: "600" },
  primaryBtn: {
    backgroundColor: Colors.brandDark,
    borderRadius: Radii.md,
    paddingVertical: 13,
    alignItems: "center",
    marginTop: 8,
  },
  emeraldBtn: {
    backgroundColor: Colors.emerald,
    borderRadius: Radii.md,
    paddingVertical: 10,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
  pinBig: { fontSize: 28, fontWeight: "800", color: Colors.brandDark, letterSpacing: 2 },
  muted: { fontSize: 12.5, color: Colors.muted },
  tipNote: { fontSize: 11, color: Colors.subtle, marginTop: 2 },
});
