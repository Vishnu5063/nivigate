import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StatusBar, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import NetInfo from "@react-native-community/netinfo";
import { apiFetch } from "./src/services/api";
import { clearSession, loadSession, saveSession } from "./src/services/auth";
import { flushSupportQueue, loadOfflinePack } from "./src/services/offlineCache";
import { AuthScreen } from "./src/screens/AuthScreen";
import { RideScreen } from "./src/screens/RideScreen";
import { DriverScreen } from "./src/screens/DriverScreen";
import { PoolScreen } from "./src/screens/PoolScreen";
import { PulseScreen } from "./src/screens/PulseScreen";
import { SupportScreen } from "./src/screens/SupportScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { Colors } from "./src/theme/colors";
import type { Hub, OfflinePack, RoleMode, RouteGeo, UserProfile } from "./src/services/types";

type TabKey = "home" | "pool" | "pulse" | "support" | "profile";

export default function App() {
  const [booting, setBooting] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [roleMode, setRoleMode] = useState<RoleMode>("RIDER");
  const [tab, setTab] = useState<TabKey>("home");
  const [offline, setOffline] = useState(false);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const [routes, setRoutes] = useState<Record<string, RouteGeo>>({});
  const [offlinePack, setOfflinePack] = useState<OfflinePack | null>(null);

  const bootstrapData = useCallback(async () => {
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
    } catch {}
  }, []);

  useEffect(() => {
    (async () => {
      const sess = await loadSession();
      if (sess) {
        setToken(sess.token);
        setUser(sess.user);
        setRoleMode(sess.roleMode || "RIDER");
      }
      await bootstrapData();
      setBooting(false);
    })();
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
  }, [bootstrapData]);

  async function handleSignedIn(newToken: string, newUser: UserProfile, nextRole: RoleMode) {
    setToken(newToken);
    setUser(newUser);
    setRoleMode(nextRole);
    setTab("home");
    await saveSession({ token: newToken, user: newUser, roleMode: nextRole });
    bootstrapData();
  }

  async function handleToggleRole() {
    if (!token || !user) return;
    const next: RoleMode = roleMode === "RIDER" ? "GIVER" : "RIDER";
    setRoleMode(next);
    setTab("home");
    await saveSession({ token, user, roleMode: next });
  }

  async function handleUserUpdated(updated: UserProfile) {
    setUser(updated);
    if (token) await saveSession({ token, user: updated, roleMode });
  }

  async function handleLogout() {
    await clearSession();
    setToken(null);
    setUser(null);
  }

  const tabs: { key: TabKey; label: string; icon: string }[] = [
    { key: "home", label: roleMode === "GIVER" ? "Drive" : "Ride", icon: roleMode === "GIVER" ? "⚡" : "◈" },
    { key: "pool", label: "Pool", icon: "⇄" },
    { key: "pulse", label: "Pulse", icon: "◎" },
    { key: "support", label: "Assist", icon: "✦" },
    { key: "profile", label: "ID", icon: "◉" },
  ];

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={["top", "bottom"]}>
        <StatusBar barStyle="light-content" />

        {booting ? (
          <View style={styles.loader}>
            <ActivityIndicator size="large" color={Colors.brand} />
            <Text style={{ color: "#99F6E4", marginTop: 10, fontWeight: "700" }}>Loading niviGate…</Text>
          </View>
        ) : !user || !token ? (
          <AuthScreen onSignedIn={handleSignedIn} />
        ) : (
          <>
            {/* Deep Teal + Midnight Slate App Header with instant Rider ↔ Give Lift switch */}
            <View style={styles.header}>
              <View style={styles.brandRow}>
                <View style={styles.badge}><Text style={styles.badgeText}>nG</Text></View>
                <View>
                  <Text style={styles.brandTitle}>niviGate · {roleMode === "GIVER" ? "Lift Giver" : "Rider"}</Text>
                  <Text style={styles.brandSub}>
                    {offline ? "Offline · Cached Maps" : user.display_name.split(" ")[0] + " · ₹0 Fee"}
                  </Text>
                </View>
              </View>
              <Pressable onPress={handleToggleRole} style={[styles.modePill, roleMode === "GIVER" ? styles.modeGiver : styles.modeRider]}>
                <Text style={styles.modeText}>{roleMode === "GIVER" ? "Switch → Rider" : "Give Lift ⚡"}</Text>
              </Pressable>
            </View>

            <View style={styles.body}>
              {tab === "home" ? (
                roleMode === "GIVER" ? (
                  <DriverScreen
                    user={user}
                    offline={offline}
                    onUserUpdated={handleUserUpdated}
                    onOpenFaceCheck={() => setTab("profile")}
                  />
                ) : (
                  <RideScreen
                    hubs={hubs}
                    routes={routes}
                    user={user}
                    offline={offline}
                    offlinePack={offlinePack}
                    onOpenFaceCheck={() => setTab("profile")}
                  />
                )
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
                  onUserUpdated={handleUserUpdated}
                  onLogout={handleLogout}
                  onRefresh={bootstrapData}
                />
              ) : null}
            </View>

            <View style={styles.tabBar}>
              {tabs.map((t) => {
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
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.slate },
  loader: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: Colors.slate },
  header: { backgroundColor: Colors.slate, paddingHorizontal: 14, paddingVertical: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  badge: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.brand, alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  brandTitle: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
  brandSub: { color: "#99F6E4", fontSize: 11 },
  modePill: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999 },
  modeRider: { backgroundColor: Colors.brand },
  modeGiver: { backgroundColor: "#065F46", borderWidth: 1, borderColor: "#34D399" },
  modeText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "800" },
  body: { flex: 1, backgroundColor: Colors.bg },
  tabBar: { flexDirection: "row", backgroundColor: Colors.surface, borderTopWidth: 1, borderTopColor: Colors.border, paddingVertical: 7 },
  tabBtn: { flex: 1, alignItems: "center", gap: 2 },
  tabIcon: { fontSize: 16, color: Colors.subtle },
  tabLabel: { fontSize: 10.5, fontWeight: "600", color: Colors.muted },
});
