import React, { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { apiFetch } from "../services/api";
import { loadSupportHistory, queueOfflineSupportMessage, saveSupportHistory } from "../services/offlineCache";
import { Colors, Radii, Spacing } from "../theme/colors";
import type { SupportMessage, UserProfile } from "../services/types";

interface Props {
  user: UserProfile | null;
  offline: boolean;
}

const LANGS: { code: "en" | "te" | "hi"; label: string; greet: string; chips: string[] }[] = [
  {
    code: "en",
    label: "English",
    greet: "Hi! Ask niviGate Assist about ID/Face Check, Fair Fare, Offline Maps, Luggage, or type SOS for instant escalation.",
    chips: ["Verify ID & Face Check", "Download Offline Maps", "How Fair Fare works", "SOS"],
  },
  {
    code: "te",
    label: "తెలుగు",
    greet: "నమస్కారం! ID & ఫేస్ చెక్, ఆఫ్‌లైన్ మ్యాప్స్, ఫెయిర్ ఫేర్, లగేజ్ లేదా SOS గురించి అడగండి.",
    chips: ["ID & ఫేస్ చెక్ ఎలా?", "ఆఫ్‌లైన్ మ్యాప్స్", "ఫెయిర్ ఫేర్ వివరాలు", "SOS"],
  },
  {
    code: "hi",
    label: "हिन्दी",
    greet: "नमस्ते! ID और फेस चेक, ऑफलाइन मैप्स, किराया, लगेज या SOS के बारे में पूछें।",
    chips: ["ID और फेस चेक", "ऑफलाइन मैप्स", "किराया कैसे बनता है", "SOS"],
  },
];

export function SupportScreen({ user, offline }: Props) {
  const [lang, setLang] = useState<"en" | "te" | "hi">("en");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [sending, setSending] = useState(false);

  const activeLang = LANGS.find((l) => l.code === lang) || LANGS[0];

  useEffect(() => {
    loadSupportHistory().then((hist) => {
      if (hist.length) setMessages(hist);
      else {
        setMessages([
          { id: "init", role: "assistant", lang: "en", text: LANGS[0].greet, ts: new Date().toISOString() },
        ]);
      }
    });
  }, []);

  async function sendMessage(override?: string) {
    const text = (override ?? input).trim();
    if (!text) return;
    setInput("");
    const userMsg: SupportMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      lang,
      text,
      queued: offline,
      ts: new Date().toISOString(),
    };
    const next = [...messages, userMsg];
    setMessages(next);
    saveSupportHistory(next);

    if (offline) {
      await queueOfflineSupportMessage({ userId: user?.user_id || "u-guest", message: text, lang });
      const botOffline: SupportMessage = {
        id: `b-${Date.now()}`,
        role: "assistant",
        lang,
        text:
          lang === "te"
            ? "మీరు ఆఫ్‌లైన్‌లో ఉన్నారు. మీ సందేశం క్యూలో ఉంది. అత్యవసరమైతే వెంటనే 112 కు కాల్ చేయండి."
            : lang === "hi"
            ? "आप ऑफलाइन हैं। आपका संदेश कतार में सेव है। आपात स्थिति में तुरंत 112 पर कॉल करें।"
            : "You're offline. Message queued and will auto-send when back online. For emergencies call 112 immediately.",
        priority: "NORMAL",
        ts: new Date().toISOString(),
      };
      const withReply = [...next, botOffline];
      setMessages(withReply);
      saveSupportHistory(withReply);
      return;
    }

    setSending(true);
    try {
      const res = await apiFetch("/api/support/chat", {
        method: "POST",
        body: { user_id: user?.user_id || "u-guest", message: text, lang },
      });
      const botMsg: SupportMessage = {
        id: res.msg_id || `b-${Date.now()}`,
        role: "assistant",
        lang: res.lang || lang,
        text: `${String(res.reply || "").replace(/\*\*/g, "")}${res.ticket_id ? `\n[Ticket ${res.ticket_id}]` : ""}`,
        priority: res.priority,
        ticketId: res.ticket_id,
        ts: res.ts || new Date().toISOString(),
      };
      const updated = [...next, botMsg];
      setMessages(updated);
      saveSupportHistory(updated);
      if (res.priority === "CRITICAL") {
        Alert.alert("Safety Alert Raised", `Ticket ${res.ticket_id} sent to Human Safety Officer. Call 112 if in danger.`);
      }
    } catch {
      const errReply: SupportMessage = {
        id: `e-${Date.now()}`,
        role: "assistant",
        lang,
        text: "Assistant temporarily unreachable. For emergencies call 112.",
        priority: "CRITICAL",
        ts: new Date().toISOString(),
      };
      setMessages([...next, errReply]);
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
      <View style={styles.langBar}>
        {LANGS.map((l) => (
          <Pressable
            key={l.code}
            onPress={() => setLang(l.code)}
            style={[styles.langBtn, lang === l.code && styles.langBtnActive]}
          >
            <Text style={[styles.langText, lang === l.code && { color: "#FFF" }]}>{l.label}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView contentContainerStyle={styles.chatArea}>
        {messages.map((m) => (
          <View
            key={m.id}
            style={[
              styles.bubble,
              m.role === "user" ? styles.userBubble : styles.botBubble,
              m.priority === "CRITICAL" && styles.criticalBubble,
            ]}
          >
            <Text style={[styles.bubbleText, m.role === "user" && { color: "#FFF" }]}>{m.text}</Text>
            {m.queued ? <Text style={styles.queuedTag}>Queued offline</Text> : null}
          </View>
        ))}
      </ScrollView>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsWrap}>
        {activeLang.chips.map((c) => (
          <Pressable key={c} style={styles.chip} onPress={() => sendMessage(c)}>
            <Text style={styles.chipText}>{c}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <View style={styles.inputRow}>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Ask in English / తెలుగు / हिन्दी…"
          style={styles.input}
          onSubmitEditing={() => sendMessage()}
        />
        <Pressable style={styles.sendBtn} onPress={() => sendMessage()} disabled={sending}>
          <Text style={{ color: "#FFF", fontWeight: "700" }}>{sending ? "…" : "Send"}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  langBar: { flexDirection: "row", padding: Spacing.sm, gap: 8, backgroundColor: Colors.surface, borderBottomWidth: 1, borderBottomColor: Colors.border },
  langBtn: { flex: 1, paddingVertical: 7, borderRadius: Radii.pill, alignItems: "center", backgroundColor: Colors.surfaceAlt },
  langBtnActive: { backgroundColor: Colors.brandDark },
  langText: { fontSize: 12.5, fontWeight: "700", color: Colors.slate },
  chatArea: { padding: Spacing.md, gap: 8, paddingBottom: 20 },
  bubble: { maxWidth: "88%", padding: 10, borderRadius: 14 },
  userBubble: { alignSelf: "flex-end", backgroundColor: Colors.brandDark, borderBottomRightRadius: 4 },
  botBubble: { alignSelf: "flex-start", backgroundColor: Colors.surface, borderWidth: 1, borderColor: Colors.border, borderBottomLeftRadius: 4 },
  criticalBubble: { borderColor: Colors.danger, backgroundColor: Colors.dangerBg },
  bubbleText: { fontSize: 13, lineHeight: 18, color: Colors.slate },
  queuedTag: { fontSize: 10, color: "#CCFBF1", marginTop: 3 },
  chipsWrap: { maxHeight: 44, paddingHorizontal: Spacing.sm, backgroundColor: Colors.surface, borderTopWidth: 1, borderTopColor: Colors.border },
  chip: { marginVertical: 7, marginRight: 7, paddingHorizontal: 10, paddingVertical: 5, borderRadius: Radii.pill, backgroundColor: Colors.brandTint, borderWidth: 1, borderColor: "#99F6E4" },
  chipText: { fontSize: 11.5, fontWeight: "600", color: Colors.brandDeep },
  inputRow: { flexDirection: "row", padding: Spacing.sm, gap: 8, backgroundColor: Colors.surface, borderTopWidth: 1, borderTopColor: Colors.border },
  input: { flex: 1, borderWidth: 1, borderColor: Colors.border, borderRadius: Radii.md, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13 },
  sendBtn: { backgroundColor: Colors.slate, borderRadius: Radii.md, paddingHorizontal: 16, justifyContent: "center" },
});
