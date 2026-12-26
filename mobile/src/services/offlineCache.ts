import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiFetch } from "./api";
import type { Corridor, Hub, OfflinePack, RouteGeo, SupportMessage } from "./types";

const KEYS = {
  OFFLINE_PACK: "nivigate_offline_pack_v1",
  LAST_PIN: "nivigate_last_start_pin",
  SUPPORT_QUEUE: "nivigate_support_offline_queue",
  SUPPORT_HISTORY: "nivigate_support_history",
} as const;

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function downloadOfflineCorridorPack(): Promise<OfflinePack> {
  const [corridors, routes, hubs] = await Promise.all([
    apiFetch<Corridor[]>("/api/corridors"),
    apiFetch<Record<string, RouteGeo>>("/api/routes/geojson"),
    apiFetch<Hub[]>("/api/hubs"),
  ]);

  const pack: OfflinePack = {
    version: "v1",
    downloaded_at: new Date().toISOString(),
    corridor_count: corridors.length,
    hub_count: hubs.length,
    size_bytes: 0,
    corridors,
    routes,
    hubs,
  };
  const serialized = JSON.stringify(pack);
  pack.size_bytes = serialized.length;
  await AsyncStorage.setItem(KEYS.OFFLINE_PACK, JSON.stringify(pack));
  return pack;
}

export async function loadOfflinePack(): Promise<OfflinePack | null> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.OFFLINE_PACK);
    return raw ? (JSON.parse(raw) as OfflinePack) : null;
  } catch {
    return null;
  }
}

export async function clearOfflinePack(): Promise<void> {
  await AsyncStorage.removeItem(KEYS.OFFLINE_PACK);
}

export async function cacheStartPin(pinInfo: {
  rideId: string;
  pin: string;
  pickup: string;
  drop: string;
}) {
  await AsyncStorage.setItem(
    KEYS.LAST_PIN,
    JSON.stringify({ ...pinInfo, savedAt: new Date().toISOString() })
  );
}

export async function readCachedStartPin(): Promise<{
  rideId: string;
  pin: string;
  pickup: string;
  drop: string;
  savedAt: string;
} | null> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.LAST_PIN);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function queueOfflineSupportMessage(item: {
  userId: string;
  message: string;
  lang: "en" | "te" | "hi";
}) {
  const raw = await AsyncStorage.getItem(KEYS.SUPPORT_QUEUE);
  const queue = raw ? JSON.parse(raw) : [];
  queue.push({ ...item, queuedAt: new Date().toISOString() });
  await AsyncStorage.setItem(KEYS.SUPPORT_QUEUE, JSON.stringify(queue));
}

export async function flushSupportQueue(): Promise<number> {
  const raw = await AsyncStorage.getItem(KEYS.SUPPORT_QUEUE);
  const queue: { userId: string; message: string; lang: "en" | "te" | "hi" }[] = raw
    ? JSON.parse(raw)
    : [];
  if (!queue.length) return 0;

  let flushed = 0;
  const remaining = [];
  for (const item of queue) {
    try {
      await apiFetch("/api/support/chat", {
        method: "POST",
        body: { user_id: item.userId, message: item.message, lang: item.lang },
      });
      flushed++;
    } catch {
      remaining.push(item);
    }
  }
  await AsyncStorage.setItem(KEYS.SUPPORT_QUEUE, JSON.stringify(remaining));
  return flushed;
}

export async function saveSupportHistory(msgs: SupportMessage[]) {
  await AsyncStorage.setItem(KEYS.SUPPORT_HISTORY, JSON.stringify(msgs.slice(-40)));
}

export async function loadSupportHistory(): Promise<SupportMessage[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.SUPPORT_HISTORY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
