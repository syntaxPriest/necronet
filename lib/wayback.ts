// Thin client for the Internet Archive's public Wayback Machine APIs.
// Everything here talks to archive.org only; Necronet never proxies arbitrary hosts.

import { LRU } from "./lru.ts";

const WAYBACK = "https://web.archive.org";
const UA = "Necronet/0.1 (+https://github.com/necronet)";

export type Snapshot = { ts: string; original: string; length: number };
export type Vitals = {
  url: string;
  alive: boolean;
  status: number | null;
  cause: "ok" | "guarded" | "http-error" | "dns" | "timeout" | "refused" | "unknown";
  detail: string;
};

/** Accepts "geocities.com/foo", "http://x", "https://x" and returns an absolute http(s) URL, or null. */
export function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function isTimestamp(ts: string): boolean {
  return /^\d{4,14}$/.test(ts);
}

/** Raw capture URL. `id_` asks Wayback for the original bytes with no toolbar or rewriting. */
export function captureUrl(ts: string, url: string, flag = "id_"): string {
  return `${WAYBACK}/web/${ts}${flag}/${url}`;
}

/** Parses a final capture URL back into its real timestamp and original URL. */
export function parseCaptureUrl(captured: string): { ts: string; original: string } | null {
  const m = captured.match(/\/web\/(\d{4,14})[a-z_]*\/(.+)$/);
  if (!m) return null;
  return { ts: m[1], original: m[2] };
}

async function timedFetch(url: string, ms: number, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, headers: { "user-agent": UA, ...(init.headers ?? {}) } });
  } finally {
    clearTimeout(timer);
  }
}

// ── Retry ─────────────────────────────────────────────────────────────────────

/**
 * Pure function: decides whether a failed archive request is worth retrying.
 * Retryable: HTTP 5xx, 429 (rate-limited), and network timeouts (AbortError).
 * Not retried: 4xx other than 429, or any other error.
 */
export function shouldRetry(statusOrError: number | Error): boolean {
  if (typeof statusOrError === "number") {
    return statusOrError === 429 || statusOrError >= 500;
  }
  return statusOrError.name === "AbortError";
}

/** Returns a jittered delay between 300 ms and 900 ms. */
function jitteredDelay(): number {
  return 300 + Math.random() * 600;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps an async factory with a single retry on retryable failures.
 * On a network error the error is re-thrown after the retry attempt.
 */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    const result = await fn();
    // If result is a Response, check its status.
    if (result && typeof (result as unknown as Response).status === "number") {
      const res = result as unknown as Response;
      if (shouldRetry(res.status)) {
        await sleep(jitteredDelay());
        return fn();
      }
    }
    return result;
  } catch (err) {
    if (shouldRetry(err as Error)) {
      await sleep(jitteredDelay());
      return fn();
    }
    throw err;
  }
}

// ── Caches ────────────────────────────────────────────────────────────────────

/** Cache for successful fetchCapture results. Keyed by "ts\x00url". */
const captureCache = new LRU<string, Capture>({
  maxEntries: 200,
  maxBytes: 60 * 1024 * 1024,
  sizeOf: (c) => c.body.byteLength,
});

/** Cache for nearestGoodCapture results (including null). Keyed by "url\x00ts". */
const nearestCache = new LRU<string, { value: Snapshot | null; expiry: number }>({
  maxEntries: 500,
  // No byte limit needed here — Snapshot objects are tiny.
});

const NEAREST_TTL_MS = 10 * 60 * 1000; // 10 minutes

export type FetchErrorVerdict = Pick<Vitals, "alive" | "cause" | "detail">;

/**
 * Maps a fetch error name + undici error code to a Vitals verdict.
 * Pure and synchronous so it can be unit-tested without network access.
 */
export function classifyFetchError(name: string, code: string): FetchErrorVerdict {
  if (name === "AbortError") {
    return { alive: false, cause: "timeout", detail: "No pulse: the server never answered" };
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return { alive: false, cause: "dns", detail: "Domain is gone: DNS has no record of it" };
  }
  if (code === "ECONNREFUSED") {
    return { alive: false, cause: "refused", detail: "Connection refused" };
  }
  if (code === "UND_ERR_HEADERS_OVERFLOW") {
    return { alive: true, cause: "guarded", detail: "Alive (the server answered with oversized headers)" };
  }
  return { alive: false, cause: "unknown", detail: `Unreachable (${code || name || "error"})` };
}

/** Checks whether the live site still answers. No retry — this checks the live web, not the archive. */
export async function checkVitals(url: string): Promise<Vitals> {
  try {
    const res = await timedFetch(url, 7000, { redirect: "follow" });
    res.body?.cancel().catch(() => {});
    const moved = movedAway(url, res.url);
    if (res.status < 400 && moved) {
      return { url, alive: false, status: res.status, cause: "http-error", detail: `The page is gone: it now redirects to ${moved}` };
    }
    if (isGuarded(res.status)) {
      return { url, alive: true, status: res.status, cause: "guarded", detail: `Alive, but turns away strangers (HTTP ${res.status})` };
    }
    const alive = res.status < 400;
    return {
      url,
      alive,
      status: res.status,
      cause: alive ? "ok" : "http-error",
      detail: alive ? `Still breathing (HTTP ${res.status})` : `Flatlined with HTTP ${res.status}`,
    };
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    const verdict = classifyFetchError(e.name ?? "", e.cause?.code ?? "");
    return { url, status: null, ...verdict };
  }
}

/** Bot walls and rate limits mean someone is home: 401, 403, 429, and non-standard codes like LinkedIn's 999. */
export function isGuarded(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 600;
}

/** A deep page that now lands on another site, or on the bare homepage, is effectively dead. Returns where it went. */
export function movedAway(requested: string, landed: string): string | null {
  try {
    const a = new URL(requested);
    const b = new URL(landed);
    const host = (h: string) => h.replace(/^www\./, "");
    if (host(a.hostname) !== host(b.hostname)) return b.hostname;
    const deep = a.pathname.replace(/\/+$/, "").length > 0;
    if (deep && b.pathname.replace(/\/+$/, "") === "") return b.hostname;
    return null;
  } catch {
    return null;
  }
}

/** One capture per month, oldest first, HTML 200s only. */
export async function listSnapshots(url: string): Promise<Snapshot[]> {
  const q = new URLSearchParams({
    url,
    output: "json",
    fl: "timestamp,original,length",
    collapse: "timestamp:6",
    limit: "600",
  });
  q.append("filter", "statuscode:200");
  q.append("filter", "mimetype:text/html");
  const cdxUrl = `${WAYBACK}/cdx/search/cdx?${q}`;

  const res = await withRetry(() => timedFetch(cdxUrl, 20000));
  if (!res.ok) throw new Error(`Wayback index returned HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim()) return [];
  const rows = JSON.parse(text) as string[][];
  return rows.slice(1).map(([ts, original, length]) => ({ ts, original, length: Number(length) || 0 }));
}

export type Capture = { body: ArrayBuffer; contentType: string; ts: string; original: string; status: number };

/** Fetches the raw archived bytes for a URL at (or nearest to) a timestamp. Cached per ts+url. */
export async function fetchCapture(ts: string, url: string, ms = 25000): Promise<Capture> {
  const requestKey = `${ts}\x00${url}`;

  // Check cache by request key first (fast path for exact repeat).
  const hit = captureCache.get(requestKey);
  if (hit) return hit;

  const res = await withRetry(() => timedFetch(captureUrl(ts, url), ms, { redirect: "follow" }));
  const parsed = parseCaptureUrl(res.url) ?? { ts, original: url };
  const capture: Capture = {
    body: await res.arrayBuffer(),
    contentType: res.headers.get("content-type") ?? "application/octet-stream",
    ts: parsed.ts,
    original: parsed.original,
    status: res.status,
  };

  // Cache only successful captures (status < 400).
  if (capture.status < 400) {
    captureCache.set(requestKey, capture);
    // Also cache by resolved key so the same capture hit via a different ts resolves from cache.
    const resolvedKey = `${capture.ts}\x00${capture.original}`;
    if (resolvedKey !== requestKey) {
      captureCache.set(resolvedKey, capture);
    }
  }

  return capture;
}

/** The closest capture to `ts` that the archive itself recorded as a 200 HTML page. Result cached for 10 min. */
export async function nearestGoodCapture(url: string, ts: string): Promise<Snapshot | null> {
  const cacheKey = `${url}\x00${ts}`;
  const cached = nearestCache.get(cacheKey);
  if (cached && Date.now() < cached.expiry) return cached.value;

  const q = new URLSearchParams({ url, output: "json", fl: "timestamp,original,length", closest: ts, sort: "closest", limit: "1" });
  q.append("filter", "statuscode:200");
  q.append("filter", "mimetype:text/html");

  const res = await withRetry(() => timedFetch(`${WAYBACK}/cdx/search/cdx?${q}`, 15000));
  if (!res.ok) {
    // Don't cache errors; they may be transient.
    return null;
  }
  const text = await res.text();
  if (!text.trim()) {
    nearestCache.set(cacheKey, { value: null, expiry: Date.now() + NEAREST_TTL_MS });
    return null;
  }
  const row = (JSON.parse(text) as string[][])[1];
  const result = row ? { ts: row[0], original: row[1], length: Number(row[2]) || 0 } : null;
  nearestCache.set(cacheKey, { value: result, expiry: Date.now() + NEAREST_TTL_MS });
  return result;
}

/** Old pages are rarely UTF-8. Header first, then <meta charset>, then the web's real default: windows-1252. */
export function decodeHtml(body: ArrayBuffer, contentType: string): { text: string; charset: string } {
  const fromHeader = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  const head = new TextDecoder("latin1").decode(body.slice(0, 4096));
  const fromMeta =
    head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ?? head.match(/<meta[^>]+content=["'][^"']*charset=([\w-]+)/i)?.[1];
  const candidates = [fromHeader, fromMeta, "windows-1252"].filter(Boolean) as string[];
  for (const label of candidates) {
    try {
      return { text: new TextDecoder(label, { fatal: false }).decode(body), charset: label.toLowerCase() };
    } catch {
      // unknown label, try the next one
    }
  }
  return { text: new TextDecoder("utf-8").decode(body), charset: "utf-8" };
}
