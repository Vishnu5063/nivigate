import AsyncStorage from "@react-native-async-storage/async-storage";
import { setAuthToken } from "./api";
import type { RoleMode, UserProfile } from "./types";

const SESSION_KEY = "nivigate_auth_session_v1";

export interface AuthSession {
  token: string;
  user: UserProfile;
  roleMode: RoleMode;
}

export async function saveSession(session: AuthSession): Promise<void> {
  setAuthToken(session.token);
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function loadSession(): Promise<AuthSession | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed?.token) setAuthToken(parsed.token);
    return parsed;
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  setAuthToken(null);
  await AsyncStorage.removeItem(SESSION_KEY);
}
