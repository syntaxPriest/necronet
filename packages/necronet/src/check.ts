// Checks whether a link still answers. Built to be trusted in CI: a link is only "dead"
// when the evidence is unambiguous. Anything flaky is "unconfirmed", never dead.

export type Verdict = "alive" | "dead" | "unconfirmed";

export type Cause =
  | "ok" // 2xx/3xx
  | "guarded" // 401/403/429/999…: someone is home, they just don't like robots
  | "not-found" // 404/410
  | "soft-404" // a deep link that now lands on a homepage
  | "dns" // the domain no longer resolves
  | "refused" // nothing listening
  | "timeout"
  | "server-error" // 5xx: maybe down, maybe a bad minute
  | "http-error" // other 4xx
  | "tls" // certificate or handshake problems
  | "unknown";

export type LinkStatus = {
  url: string;
  verdict: Verdict;
  cause: Cause;
  status: number | null;
  detail: string;
  /** Where the request finally landed, when it was redirected. */
  finalUrl?: string;
};

export type CheckOptions = {
  timeoutMs?: number;
  userAgent?: string;
  fetch?: typeof fetch;
};

export const DEFAULT_UA = "necronet-link-check/0.1 (+https://github.com/syntaxPriest/necronet)";

/** Bot walls and rate limits mean someone is home: 401, 403, 429, and non-standard codes like LinkedIn's 999. */
export function isGuarded(status: number): boolean {
  return status === 401 || status === 403 || status === 429 || status >= 600;
}

/** Pure: turns an HTTP status (plus where a redirect landed) into a verdict. */
export function judgeStatus(url: string, status: number, finalUrl?: string): Omit<LinkStatus, "url"> {
  if (status < 400) {
    if (finalUrl && isSoft404(url, finalUrl)) {
      return { verdict: "dead", cause: "soft-404", status, finalUrl, detail: `Now just redirects to the homepage of ${hostOf(finalUrl)}` };
    }
    return { verdict: "alive", cause: "ok", status, finalUrl, detail: `Still breathing (HTTP ${status})` };
  }
  if (isGuarded(status)) {
    return { verdict: "alive", cause: "guarded", status, finalUrl, detail: `Alive, but turns away robots (HTTP ${status})` };
  }
  if (status === 404 || status === 410) {
    return { verdict: "dead", cause: "not-found", status, finalUrl, detail: `Flatlined with HTTP ${status}` };
  }
  if (status >= 500) {
    return { verdict: "unconfirmed", cause: "server-error", status, finalUrl, detail: `Server error (HTTP ${status}); may be temporary` };
  }
  return { verdict: "unconfirmed", cause: "http-error", status, finalUrl, detail: `Answered HTTP ${status}` };
}

/** Pure: maps a fetch failure to a verdict. Only DNS and refused connections count as dead. */
export function judgeError(name: string, code: string): Omit<LinkStatus, "url"> {
  if (name === "AbortError" || name === "TimeoutError" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return { verdict: "unconfirmed", cause: "timeout", status: null, detail: "No answer before the timeout" };
  }
  if (code === "ENOTFOUND") {
    return { verdict: "dead", cause: "dns", status: null, detail: "Domain is gone: DNS has no record of it" };
  }
  if (code === "ECONNREFUSED") {
    return { verdict: "dead", cause: "refused", status: null, detail: "Connection refused" };
  }
  if (code === "UND_ERR_HEADERS_OVERFLOW") {
    return { verdict: "alive", cause: "guarded", status: null, detail: "Alive (answered with oversized headers)" };
  }
  if (/CERT|SSL|TLS|ERR_TLS/i.test(code)) {
    return { verdict: "unconfirmed", cause: "tls", status: null, detail: `Certificate or TLS problem (${code})` };
  }
  return { verdict: "unconfirmed", cause: "unknown", status: null, detail: `Unreachable (${code || name || "error"})` };
}

/** A deep link that lands on a bare homepage is a soft 404: the page is gone, the site just won't say so. */
export function isSoft404(requested: string, landed: string): boolean {
  try {
    const a = new URL(requested);
    const b = new URL(landed);
    let path = a.pathname.replace(/\/+$/, "");
    // GitHub/GitLab project sites live at /<project>: that first folder is the site's home, not a deep page.
    if (/\.(github|gitlab)\.io$/i.test(a.hostname)) path = path.split("/").slice(2).join("/");
    const deep = path.length > 0;
    const home = b.pathname.replace(/\/+$/, "") === "" && !b.search;
    return deep && home;
  } catch {
    return false;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

async function request(url: string, method: "HEAD" | "GET", opts: Required<Pick<CheckOptions, "timeoutMs" | "userAgent">> & { fetch: typeof fetch }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  try {
    const res = await opts.fetch(url, {
      method,
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "user-agent": opts.userAgent, accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
    });
    res.body?.cancel().catch(() => {});
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks one URL. Tries HEAD first (cheap), falls back to GET when the server
 * dislikes HEAD or answers it with an error, and retries a timeout once.
 */
export async function checkUrl(url: string, options: CheckOptions = {}): Promise<LinkStatus> {
  const opts = {
    timeoutMs: options.timeoutMs ?? 10_000,
    userAgent: options.userAgent ?? DEFAULT_UA,
    fetch: options.fetch ?? fetch,
  };
  let last: Omit<LinkStatus, "url"> | null = null;
  for (const method of ["HEAD", "GET", "GET"] as const) {
    try {
      const res = await request(url, method, opts);
      const judged = judgeStatus(url, res.status, res.url && res.url !== url ? res.url : undefined);
      // HEAD is often unsupported or mis-implemented; only trust it when it says the link is fine.
      if (method === "HEAD" && judged.verdict !== "alive") {
        last = judged;
        continue;
      }
      return { url, ...judged };
    } catch (err) {
      const e = err as { name?: string; code?: string; cause?: { code?: string } };
      last = judgeError(e.name ?? "", e.cause?.code ?? e.code ?? "");
      // DNS and refused connections won't change on a retry.
      if (last.verdict === "dead") return { url, ...last };
    }
  }
  return { url, ...(last ?? judgeError("", "")) };
}

/** Runs `fn` over `items` with at most `limit` in flight overall and `perHost` per hostname. */
export async function pooled<T, R>(items: T[], limit: number, keyOf: (item: T) => string, perHost: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const active = new Map<string, number>();
  const waiting = items.map((item, index) => ({ item, index }));
  let running = 0;
  return new Promise((resolve, reject) => {
    const pump = () => {
      if (!waiting.length && running === 0) return resolve(results);
      for (let i = 0; i < waiting.length && running < limit; ) {
        const { item, index } = waiting[i];
        const key = keyOf(item);
        if ((active.get(key) ?? 0) >= perHost) {
          i++;
          continue;
        }
        waiting.splice(i, 1);
        running++;
        active.set(key, (active.get(key) ?? 0) + 1);
        fn(item)
          .then((r) => {
            results[index] = r;
          })
          .catch(reject)
          .finally(() => {
            running--;
            active.set(key, (active.get(key) ?? 1) - 1);
            pump();
          });
      }
    };
    pump();
  });
}

export type CheckManyOptions = CheckOptions & {
  concurrency?: number;
  perHost?: number;
  onResult?: (status: LinkStatus, done: number, total: number) => void;
};

/** Checks many URLs politely: deduplicated, bounded concurrency, at most 2 at a time per host. */
export async function checkUrls(urls: string[], options: CheckManyOptions = {}): Promise<LinkStatus[]> {
  const unique = [...new Set(urls)];
  let done = 0;
  return pooled(unique, options.concurrency ?? 8, hostOf, options.perHost ?? 2, async (url) => {
    const status = await checkUrl(url, options);
    options.onResult?.(status, ++done, unique.length);
    return status;
  });
}
