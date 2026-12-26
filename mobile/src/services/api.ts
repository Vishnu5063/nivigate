const DEFAULT_HOST = "https://nivigate-vitap.onrender.com";

let activeApiUrl =
  (typeof process !== "undefined" && process.env?.EXPO_PUBLIC_API_URL) ||
  DEFAULT_HOST;

let activeAuthToken: string | null = null;

export function getApiUrl() {
  return activeApiUrl.replace(/\/$/, "");
}

export function setApiUrl(url: string) {
  activeApiUrl = url.trim().replace(/\/$/, "") || DEFAULT_HOST;
}

export function setAuthToken(token: string | null) {
  activeAuthToken = token;
}

/** Pure JS RFC4122-style idempotency key (zero native dependency) */
export function makeIdempotencyKey(prefix = "mob"): string {
  const rand = () => Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
  return `${prefix}-${Date.now().toString(36)}-${rand()}-${rand()}`;
}

export interface RequestOptions {
  method?: "GET" | "POST" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs?: number;
  retries?: number;
}

/**
 * Resilient HTTP client with:
 * - Automatic Bearer JWT header when signed in
 * - Automatic Idempotency-Key on POST mutations (prevents double-booking on flaky 4G)
 * - Bounded timeout + exponential backoff retry on transient 502/503/504 glitches
 */
export async function apiFetch<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method || "GET";
  const timeoutMs = opts.timeoutMs ?? 12000;
  const maxRetries = opts.retries ?? (method === "GET" ? 2 : 1);
  const idemKey = method === "POST" ? opts.idempotencyKey || makeIdempotencyKey("req") : undefined;

  let lastErr: Error = new Error("Network request failed");

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (opts.body !== undefined) headers["Content-Type"] = "application/json";
      if (activeAuthToken) headers["Authorization"] = `Bearer ${activeAuthToken}`;
      if (idemKey) headers["Idempotency-Key"] = idemKey;

      const res = await fetch(`${getApiUrl()}${path}`, {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 502 && res.status <= 504 && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
          continue;
        }
        const err = new Error(data?.error || `HTTP ${res.status}`) as Error & {
          status?: number;
          code?: string;
        };
        err.status = res.status;
        err.code = data?.code;
        throw err;
      }
      return data as T;
    } catch (e: any) {
      lastErr = e;
      if (e?.status && e.status < 500) throw e;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
