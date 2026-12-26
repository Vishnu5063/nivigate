import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../services/api";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { PoolTrip, TravelGroup, UserProfile } from "../services/types";

interface Props {
  user: UserProfile | null;
  offline: boolean;
}

const LUGGAGE_OPTIONS = [
  { id: "BACKPACK_ONLY", label: "Backpack" },
  { id: "CABIN_BAG", label: "Cabin Bag" },
  { id: "TROLLEY_2", label: "Trolley" },
] as const;

export function PoolScreen({ user, offline }: Props) {
  const [trips, setTrips] = useState<PoolTrip[]>([]);
  const [groups, setGroups] = useState<TravelGroup[]>([]);
  const [luggage, setLuggage] = useState<string>("BACKPACK_ONLY");
  const [refCode, setRefCode] = useState("12727");
  const [refType, setRefType] = useState<"TRAIN" | "FLIGHT">("TRAIN");

  async function loadAll() {
    if (offline) return;
    try {
      const [t, g] = await Promise.all([
        apiFetch<PoolTrip[]>("/api/corridors/trips"),
        apiFetch<TravelGroup[]>("/api/campus/travel-groups"),
      ]);
      setTrips(t);
      setGroups(g);
    } catch {}
  }

  useEffect(() => {
    loadAll();
  }, [offline]);

  async function bookSeat(trip: PoolTrip) {
    try {
      const out = await apiFetch(`/api/corridors/trips/${trip.trip_id}/book`, {
        method: "POST",
        body: {
          rider_user_id: user?.user_id || "u-ananya",
          rider_name: user?.display_name || "VIT-AP Student",
          from_seq: 0,
          to_seq: 1,
          requested_luggage: luggage,
        },
      });
      Alert.alert(
        "Seat Locked (ACID)",
        `Seat ${out.booking.seat_no} · ₹${out.booking.final_fare_inr} (Rebate ₹${out.booking.rebate_inr})\nStart PIN: ${out.booking.start_pin}`
      );
      loadAll();
    } catch (e: any) {
      Alert.alert("Cannot Book Seat", e?.message || "Try another trip or smaller luggage.");
    }
  }

  async function joinTravelGroup() {
    const code = refCode.trim().toUpperCase();
    if (!code) return;
    try {
      await apiFetch("/api/campus/travel-groups", {
        method: "POST",
        body: {
          user_id: user?.user_id || "u-ananya",
          ref_type: refType,
          ref_code: code,
          travel_date: new Date().toISOString().slice(0, 10),
          hub_id: refType === "TRAIN" ? "vja-rly" : "vga-air",
          direction: "TO_CAMPUS",
          luggage_tier: luggage,
          note: "Posted from niviGate mobile",
        },
      });
      Alert.alert("Joined Group-Up", `Matched on ${refType} ${code} (zero scraping).`);
      loadAll();
    } catch (e: any) {
      Alert.alert("Error", e?.message || "Could not join group.");
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>Your Luggage Tier</Text>
        <View style={styles.row}>
          {LUGGAGE_OPTIONS.map((o) => (
            <Pressable
              key={o.id}
              onPress={() => setLuggage(o.id)}
              style={[styles.chip, luggage === o.id && styles.chipActive]}
            >
              <Text style={[styles.chipText, luggage === o.id && { color: "#FFF" }]}>{o.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.title}>Train &amp; Flight Group-Up</Text>
        <Text style={styles.muted}>Share autos/cabs with batchmates arriving on the same train or flight (manual — zero IRCTC scraping).</Text>
        <View style={styles.row}>
          {(["TRAIN", "FLIGHT"] as const).map((t) => (
            <Pressable
              key={t}
              onPress={() => setRefType(t)}
              style={[styles.chip, refType === t && styles.chipActive]}
            >
              <Text style={[styles.chipText, refType === t && { color: "#FFF" }]}>{t}</Text>
            </Pressable>
          ))}
          <TextInput
            value={refCode}
            onChangeText={setRefCode}
            placeholder="e.g. 12727"
            style={styles.input}
          />
          <Pressable style={styles.joinBtn} onPress={joinTravelGroup}>
            <Text style={{ color: "#FFF", fontWeight: "700", fontSize: 12 }}>Join</Text>
          </Pressable>
        </View>
        {groups.slice(0, 4).map((g) => (
          <View key={g.group_id} style={styles.groupRow}>
            <Text style={styles.badgeText}>{g.ref_type} {g.ref_code}</Text>
            <Text style={styles.muted}>{g.user_name} · {g.hostel_tag || "Hostel"} · {g.luggage_tier}</Text>
          </View>
        ))}
      </View>

      <Text style={styles.sectionHeader}>A→B→C Student Pools (90% Cost Cap)</Text>
      {trips.map((t) => (
        <View key={t.trip_id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.title}>{t.corridor_name}</Text>
            <Text style={styles.capBadge}>₹{t.est_cost_cap_inr} cap</Text>
          </View>
          <Text style={styles.muted}>
            {t.host.display_name} · {t.vehicle_class} · {t.departure_label} · {t.luggage_tier || "CABIN_BAG"}
          </Text>
          <View style={styles.row}>
            {t.women_only ? <Text style={styles.pillWarn}>Women-Only</Text> : null}
            {t.host.spare_helmet ? <Text style={styles.pillOk}>Spare Helmet</Text> : null}
            {t.host.trust_tier ? <Text style={styles.pillTeal}>{t.host.trust_tier.replace(/_/g, " ")}</Text> : null}
          </View>
          <Text style={styles.muted}>
            Seats used: {t.stats.filled_slots}/{t.stats.total_slots} legs · Rebates saved: ₹{t.stats.rebate_total_inr}
          </Text>
          <Pressable style={styles.primaryBtn} onPress={() => bookSeat(t)}>
            <Text style={{ color: "#FFF", fontWeight: "700" }}>Reserve Seat (Idempotent)</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: Radii.lg,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 8,
  },
  sectionHeader: { fontSize: 14, fontWeight: "800", color: Colors.slate, marginTop: 4 },
  title: { fontSize: 14.5, fontWeight: "700", color: Colors.slate, flexShrink: 1 },
  muted: { fontSize: 12, color: Colors.muted },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceAlt,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  chipActive: { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark },
  chipText: { fontSize: 12, fontWeight: "600", color: Colors.slate },
  input: {
    flex: 1,
    minWidth: 85,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
    fontSize: 12.5,
  },
  joinBtn: { backgroundColor: Colors.slate, borderRadius: Radii.sm, paddingHorizontal: 12, paddingVertical: 8 },
  groupRow: { paddingVertical: 4, borderTopWidth: 1, borderTopColor: Colors.surfaceAlt },
  badgeText: { fontSize: 12, fontWeight: "800", color: Colors.brandDark },
  capBadge: { fontSize: 12, fontWeight: "700", color: Colors.brandDeep, backgroundColor: Colors.brandTint, paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radii.pill },
  pillWarn: { fontSize: 10.5, fontWeight: "700", color: Colors.warn, backgroundColor: Colors.warnBg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radii.pill },
  pillOk: { fontSize: 10.5, fontWeight: "700", color: Colors.emerald, backgroundColor: Colors.emeraldBg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radii.pill },
  pillTeal: { fontSize: 10.5, fontWeight: "700", color: Colors.brandDeep, backgroundColor: Colors.brandTint, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radii.pill },
  primaryBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingVertical: 10, alignItems: "center" },
});
