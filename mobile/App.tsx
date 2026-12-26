import React, { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import NetInfo from "@react-native-community/netinfo";
import { apiFetch } from "./src/services/api";
import { flushSupportQueue, loadOfflinePack } from "./src/services/offlineCache";
import { RideScreen } from "./src/screens/RideScreen";
import { PoolScreen } from "./src/screens/PoolScreen";
import { PulseScreen } from "./src/screens/PulseScreen";
import { SupportScreen } from "./src/screens/SupportScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { Colors } from "./src/theme/colors";
import type { Hub, OfflinePack, RouteGeo, UserProfile } from "./src/services/types";

type TabKey = "ride" | "pool" | "pulse" | "support" | "profile";

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: "ride", label: "Ride", icon: "◈" },
  { key: "pool", label: "Pool", icon: "⇄" },
  { key: "pulse", label: "Pulse", icon: "◎" },
  { key: "support", label: "Assist", icon: "✦" },
  { key: "profile", label: "ID", icon: "◉" },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>("ride");
  const [offline, setOffline] = useState(false);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const [routes, setRoutes] = useState<Record<string, RouteGeo>>({});
  const [user, setUser] = useState<UserProfile | null>(null);
  const [offlinePack, setOfflinePack] = useState<OfflinePack | null>(null);

  const bootstrap = useCallback(async () => {
    const savedPack = await loadOfflinePack();
    if (savedPack) {
      setOfflinePack(savedPack);
      if (savedPack.hubs?.length) setHubs(savedPack.hubs);
      if (savedPack.routes) setRoutes(savedPack.routes);
    }
    try {
      const data = await apiFetch<any>("/api/bootstrap");
      if (Array.isArray(data.hubs)) setHubs(data.hubs);
      if (data.routes) setRoutes(data.routes);
      if (Array.isArray(data.users) && data.users.length) {
        setUser(data.users.find((u: UserProfile) => u.user_id === "u-ananya") || data.users[0]);
      }
    } catch {
      // Offline bootstrap silently falls back to downloaded corridor pack
    }
  }, []);

  useEffect(() => {
    bootstrap();
    const unsub = NetInfo.addEventListener((state) => {
      const isOff = state.isConnected === false;
      setOffline(isOff);
      if (!isOff) {
        flushSupportQueue().then((count) => {
          if (count > 0) Alert.alert("Back Online", `Synced ${count} queued support message(s).`);
        });
      }
    });
    return () => unsub();
  }, [bootstrap]);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
        <StatusBar barStyle="light-content" />

        {/* Deep Teal + Midnight Slate App Header */}
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <View style={styles.badge}>
              <Text style={styles.badgeText}>nG</Text>
            </View>
            <View>
              <Text style={styles.brandTitle}>niviGate · VIT-AP</Text>
              <Text style={styles.brandSub}>
                {offline ? "Offline Mode · Cached Maps Active" : "Zero-Profit Student Mobility"}
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => setTab("profile")}
            style={[styles.facePill, user?.face_status?.valid ? styles.faceOk : styles.faceExp]}
          >
            <Text style={styles.faceText}>{user?.face_status?.valid ? "Face ✓" : "Verify ID"}</Text>
          </Pressable>
        </View>

        <View style={styles.body}>
          {tab === "ride" ? (
            <RideScreen
              hubs={hubs}
              routes={routes}
              user={user}
              offline={offline}
              offlinePack={offlinePack}
              onOpenFaceCheck={() => setTab("profile")}
            />
          ) : null}
          {tab === "pool" ? <PoolScreen user={user} offline={offline} /> : null}
          {tab === "pulse" ? <PulseScreen user={user} offline={offline} /> : null}
          {tab === "support" ? <SupportScreen user={user} offline={offline} /> : null}
          {tab === "profile" ? (
            <ProfileScreen
              user={user}
              offline={offline}
              offlinePack={offlinePack}
              onPackChanged={setOfflinePack}
              onRefresh={bootstrap}
            />
          ) : null}
        </View>

        {/* Native 5-Tab Bottom Bar */}
        <View style={styles.tabBar}>
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable key={t.key} style={styles.tabBtn} onPress={() => setTab(t.key)}>
                <Text style={[styles.tabIcon, active && { color: Colors.brandDark }]}>{t.icon}</Text>
                <Text style={[styles.tabLabel, active && { color: Colors.brandDark, fontWeight: "800" }]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.slate },
  header: {
    backgroundColor: Colors.slate,
    paddingHorizontal: 16,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: Colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  brandTitle: { color: "#FFFFFF", fontSize: 15.5, fontWeight: "800" },
  brandSub: { color: "#99F6E4", fontSize: 11 },
  facePill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  faceOk: { backgroundColor: "#065F46" },
  faceExp: { backgroundColor: "#991B1B" },
  faceText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  body: { flex: 1, backgroundColor: Colors.bg },
  tabBar: {
    flexDirection: "row",
    backgroundColor: Colors.surface,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    paddingVertical: 7,
  },
  tabBtn: { flex: 1, alignItems: "center", gap: 2 },
  tabIcon: { fontSize: 16, color: Colors.subtle },
  tabLabel: { fontSize: 10.5, fontWeight: "600", color: Colors.muted },
});
