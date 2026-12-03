// Finds the Wayback Machine copy to replace a dead link with.
const CDX = "https://web.archive.org/cdx/search/cdx";
const NECRONET = "https://necronet-nu.vercel.app";
export function waybackUrl(ts, url) {
    return `https://web.archive.org/web/${ts}/${url}`;
}
export function necronetUrl(ts, url) {
    return `${NECRONET}/?url=${encodeURIComponent(url)}&ts=${ts}`;
}
export function nowTimestamp(date = new Date()) {
    const p = (n) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`;
}
/** Pure: parses a CDX JSON response (header row + data rows) into the first capture, if any. */
export function parseCdx(text, requested) {
    if (!text.trim())
        return null;
    let rows;
    try {
        rows = JSON.parse(text);
    }
    catch {
        return null;
    }
    const row = rows[1];
    if (!row || !/^\d{14}$/.test(row[0]))
        return null;
    const original = row[1] || requested;
    return { ts: row[0], original, archiveUrl: waybackUrl(row[0], original), necronetUrl: necronetUrl(row[0], original) };
}
/**
 * The capture closest to `closestTo` (default: now) that the archive recorded as a successful
 * HTML-or-anything 200. Returns null when the archive never kept the page or doesn't answer.
 */
export async function findCapture(url, options = {}) {
    const q = new URLSearchParams({
        url,
        output: "json",
        fl: "timestamp,original",
        closest: options.closestTo ?? nowTimestamp(),
        sort: "closest",
        limit: "1",
    });
    q.append("filter", "statuscode:200");
    const doFetch = options.fetch ?? fetch;
    for (let attempt = 0; attempt < 2; attempt++) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), options.timeoutMs ?? 20_000);
        try {
            const res = await doFetch(`${options.cdxEndpoint ?? CDX}?${q}`, { signal: ctrl.signal, headers: { "user-agent": "necronet-link-check/0.1" } });
            if (res.status === 429 || res.status >= 500)
                throw new Error(`archive HTTP ${res.status}`);
            if (!res.ok)
                return null;
            return parseCdx(await res.text(), url);
        }
        catch {
            if (attempt === 1)
                return null;
            await new Promise((r) => setTimeout(r, 600 + Math.random() * 600));
        }
        finally {
            clearTimeout(timer);
        }
    }
    return null;
}
