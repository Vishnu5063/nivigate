import React, { useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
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

  // Zero-Number In-App Chat Modal
  const [chatOpen, setChatOpen] = useState(false);
  const [thread, setThread] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatErr, setChatErr] = useState<string | null>(null);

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

  async function openThread(pulse: any) {
    setChatErr(null);
    setChatOpen(true);
    try {
      const res = await apiFetch<any>(`/api/pulses/${pulse.pulse_id}/thread`);
      setThread(res.thread);
      setMessages(res.messages || []);
    } catch (e: any) {
      setChatErr(e?.message || "Could not open chat.");
    }
  }

  async function sendChatMessage() {
    const body = chatInput.trim();
    if (!body || !thread) return;
    setChatErr(null);
    try {
      const msg = await apiFetch<any>(`/api/threads/${thread.thread_id}/messages`, {
        method: "POST",
        body: { sender: "me", body },
      });
      setMessages((m) => [...m, msg]);
      setChatInput("");
    } catch (e: any) {
      setChatErr(e?.message || "Message blocked by PII scrubber.");
    }
  }

  async function sendOfferCard() {
    if (!thread) return;
    try {
      const msg = await apiFetch<any>(`/api/threads/${thread.thread_id}/offer`, {
        method: "POST",
        body: { fare_inr: 120 },
      });
      setMessages((m) => [...m, msg]);
    } catch (e: any) {
      setChatErr(e?.message || "Could not send offer.");
    }
  }

  async function lockEscrow() {
    if (!thread) return;
    try {
      const updated = await apiFetch<any>(`/api/threads/${thread.thread_id}/accept`, { method: "POST" });
      setThread(updated);
      Alert.alert("Escrow Locked!", `Start PIN: ${updated.start_pin}\nMasked Call: ${updated.masked_call_pair}`);
    } catch (e: any) {
      setChatErr(e?.message || "Could not lock escrow.");
    }
  }

  return (
    <View style={{ flex: 1 }}>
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
            <View style={styles.rowBetween}>
              <Text style={styles.muted}>
                {p.origin_label || "Campus"} → {p.dest_label || "Destination"} · {p.depart_window || "Flexible"}
              </Text>
              <Pressable style={styles.replyBtn} onPress={() => openThread(p)}>
                <Text style={styles.replyBtnText}>Reply privately</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </ScrollView>

      <Modal visible={chatOpen} animationType="slide" onRequestClose={() => setChatOpen(false)}>
        <View style={{ flex: 1, backgroundColor: Colors.bg }}>
          <View style={styles.chatHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.chatTitle}>Zero-Number Chat · {thread?.peer_name || "Match"}</Text>
              <Text style={styles.chatSub}>Phone numbers, UPI &amp; WhatsApp links blocked automatically</Text>
            </View>
            <Pressable onPress={() => setChatOpen(false)} style={styles.closeBtn}>
              <Text style={{ color: "#FFF", fontWeight: "800" }}>Close</Text>
            </Pressable>
          </View>

          {thread?.escrow_locked ? (
            <View style={styles.escrowBanner}>
              <Text style={styles.escrowText}>
                ✓ Escrow Locked · Start PIN: {thread.start_pin} · Masked Call: {thread.masked_call_pair}
              </Text>
            </View>
          ) : null}

          <ScrollView contentContainerStyle={{ padding: 14, gap: 8 }}>
            {messages.map((m) => (
              <View key={m.msg_id} style={[styles.msgBubble, m.sender === "me" ? styles.msgMe : styles.msgPeer]}>
                <Text style={[styles.msgText, m.sender === "me" && { color: "#FFF" }]}>{m.body}</Text>
              </View>
            ))}
            {chatErr ? <Text style={styles.errText}>⚠ {chatErr}</Text> : null}
          </ScrollView>

          <View style={styles.offerBar}>
            <Pressable style={styles.offerBtn} onPress={sendOfferCard}>
              <Text style={styles.offerBtnText}>Send ₹120 Offer</Text>
            </Pressable>
            <Pressable style={styles.lockBtn} onPress={lockEscrow}>
              <Text style={{ color: "#FFF", fontWeight: "800", fontSize: 12 }}>Accept &amp; Lock Escrow</Text>
            </Pressable>
          </View>

          <View style={styles.chatInputRow}>
            <TextInput
              value={chatInput}
              onChangeText={setChatInput}
              placeholder="Message safely (no mobile numbers)…"
              style={styles.chatInput}
              onSubmitEditing={sendChatMessage}
            />
            <Pressable style={styles.postBtn} onPress={sendChatMessage}>
              <Text style={{ color: "#FFF", fontWeight: "800" }}>Send</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: Spacing.lg, gap: Spacing.md, paddingBottom: 32 },
  card: { backgroundColor: Colors.surface, borderRadius: Radii.lg, padding: Spacing.md, borderWidth: 1, borderColor: Colors.border, gap: 8 },
  title: { fontSize: 15.5, fontWeight: "700", color: Colors.slate },
  author: { fontSize: 13, fontWeight: "700", color: Colors.brandDark },
  body: { fontSize: 13.5, color: Colors.slate, lineHeight: 19 },
  muted: { fontSize: 12, color: Colors.muted, flexShrink: 1 },
  input: { borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.md, padding: 10, minHeight: 68, textAlignVertical: "top", fontSize: 13 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  chip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: Radii.pill, backgroundColor: Colors.surfaceAlt, borderWidth: 1, borderColor: Colors.border },
  postBtn: { backgroundColor: Colors.brandDark, borderRadius: Radii.md, paddingHorizontal: 16, paddingVertical: 9, justifyContent: "center" },
  pill: { fontSize: 10.5, fontWeight: "700", color: Colors.warn, backgroundColor: Colors.warnBg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: Radii.pill },
  replyBtn: { backgroundColor: Colors.brandTint, borderWidth: 1, borderColor: "#99F6E4", borderRadius: Radii.pill, paddingHorizontal: 10, paddingVertical: 5 },
  replyBtnText: { fontSize: 11.5, fontWeight: "800", color: Colors.brandDeep },
  chatHeader: { backgroundColor: Colors.slate, padding: 14, paddingTop: 42, flexDirection: "row", alignItems: "center", gap: 10 },
  chatTitle: { color: "#FFF", fontSize: 15, fontWeight: "800" },
  chatSub: { color: "#99F6E4", fontSize: 11 },
  closeBtn: { backgroundColor: "rgba(255,255,255,0.18)", paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radii.sm },
  escrowBanner: { backgroundColor: Colors.emeraldBg, padding: 9, borderBottomWidth: 1, borderBottomColor: "#A7F3D0" },
  escrowText: { color: Colors.emerald, fontWeight: "800", fontSize: 12, textAlign: "center" },
  msgBubble: { maxWidth: "84%", padding: 10, borderRadius: 13 },
  msgMe: { alignSelf: "flex-end", backgroundColor: Colors.brandDark },
  msgPeer: { alignSelf: "flex-start", backgroundColor: "#FFF", borderWidth: 1, borderColor: Colors.border },
  msgText: { fontSize: 13, color: Colors.slate },
  errText: { color: Colors.danger, fontSize: 12, fontWeight: "700", marginTop: 4 },
  offerBar: { flexDirection: "row", gap: 8, padding: 8, backgroundColor: "#FFF", borderTopWidth: 1, borderTopColor: Colors.border },
  offerBtn: { flex: 1, backgroundColor: Colors.brandTint, borderWidth: 1, borderColor: Colors.brand, borderRadius: Radii.sm, paddingVertical: 8, alignItems: "center" },
  offerBtnText: { color: Colors.brandDeep, fontWeight: "800", fontSize: 12 },
  lockBtn: { flex: 1, backgroundColor: Colors.emerald, borderRadius: Radii.sm, paddingVertical: 8, alignItems: "center" },
  chatInputRow: { flexDirection: "row", gap: 8, padding: 8, backgroundColor: "#FFF", borderTopWidth: 1, borderTopColor: Colors.border },
  chatInput: { flex: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.sm, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
});
