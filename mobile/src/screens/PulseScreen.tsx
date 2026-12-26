import React, { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../services/api";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { UserProfile } from "../services/types";

interface Props {
  user: UserProfile | null;
  offline: boolean;
}

export function PulseScreen({ user, offline }: Props) {
  const [pulses, setPulses] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [womenOnly, setWomenOnly] = useState(false);

  async function loadPulses() {
    if (offline) return;
    try {
      const data = await apiFetch<{ kyc_blocked?: boolean; pulses?: any[] }>(
        `/api/pulses?viewer_id=${encodeURIComponent(user?.user_id || "u-ananya")}`
      );
      setPulses(Array.isArray(data?.pulses) ? data.pulses : []);
    } catch {}
  }

  useEffect(() => {
    loadPulses();
  }, [offline, user?.user_id]);

  async function postPulse() {
    const body = text.trim();
    if (!body) return;
    if (/\d{10}|\b\d{5}\s?\d{5}\b/.test(body)) {
      Alert.alert("Zero-Number Protection", "Remove mobile numbers — niviGate blocks PII automatically so you stay private.");
      return;
    }
    try {
      await apiFetch("/api/pulses", {
        method: "POST",
        body: {
          author_user_id: user?.user_id || "u-ananya",
          raw_text: body,
          visibility_gate: womenOnly ? "WOMEN_ONLY" : "ALL_KYC",
        },
      });
      setText("");
      loadPulses();
    } catch (e: any) {
      Alert.alert("Blocked", e?.message || "Could not post Pulse.");
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.card}>
        <Text style={styles.title}>Open Campus Pulse Board</Text>
        <Text style={styles.muted}>
          Post in English or Tinglish ("MH-2 nunchi VJA station 6am ki"). Mobile numbers, UPI IDs &amp; links are automatically scrubbed.
        </Text>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Anybody going to Vijayawada Stn at 6am?"
          multiline
          style={styles.input}
        />
        <View style={styles.rowBetween}>
          <Pressable
            onPress={() => setWomenOnly((v) => !v)}
            style={[styles.chip, womenOnly && { backgroundColor: Colors.brandDark, borderColor: Colors.brandDark }]}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: womenOnly ? "#FFF" : Colors.slate }}>
              {womenOnly ? "✓ Women-Only Circle" : "Women-Only Circle"}
            </Text>
          </Pressable>
          <Pressable style={styles.postBtn} onPress={postPulse}>
            <Text style={{ color: "#FFF", fontWeight: "700" }}>Post Pulse</Text>
          </Pressable>
        </View>
      </View>

      {pulses.map((p) => (
        <View key={p.pulse_id} style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.author}>{p.author_name || p.author_handle || p.author_user_id}</Text>
            {p.visibility_gate === "WOMEN_ONLY" ? <Text style={styles.pill}>Women-Only</Text> : null}
          </View>
          <Text style={styles.body}>{p.raw_text}</Text>
          <Text style={styles.muted}>
            {p.origin_label || "Campus"} → {p.dest_label || "Destination"} · {p.depart_window || "Flexible"}
          </Text>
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
  title: { fontSize: 15.5, fontWeight: "700", color: Colors.slate },
  author: { fontSize: 13, fontWeight: "700", color: Colors.brandDark },
  body: { fontSize: 13.5, color: Colors.slate, lineHeight: 19 },
  muted: { fontSize: 12, color: Colors.muted },
  input: {
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radii.md,
    padding: 10,
    minHeight: 68,
    textAlignVertical: "top",
    fontSize: 13,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: Radii.pill,
    backgroundColor: Colors.surfaceAlt,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  postBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingHorizontal: 16, paddingVertical: 9 },
  pill: { fontSize: 10.5, fontWeight: "700", color: Colors.warn, backgroundColor: Colors.warnBg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radii.pill },
});
