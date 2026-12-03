/**
 * links.ts — HTML link extraction and host-ignore logic.
 *
 * Pure module: no network access, no file I/O.
 */
import * as cheerio from "cheerio";
// ---------------------------------------------------------------------------
// Archive hosts — already archived copies, never candidates for rot
// ---------------------------------------------------------------------------
const ARCHIVE_HOSTS = new Set([
    "web.archive.org",
    "archive.org",
    "archive.today",
    "archive.ph",
]);
export function isArchiveHost(hostname) {
    return ARCHIVE_HOSTS.has(hostname) || hostname.endsWith(".archive.org");
}
// ---------------------------------------------------------------------------
// Private IP / ignored-host patterns
// ---------------------------------------------------------------------------
/**
 * Returns true when the URL's host should be silently skipped:
 * localhost, private IPv4 ranges, IPv6 loopback, .local/.test/.example TLDs,
 * and the literal example.{com,org,net} domains.
 *
 * Pass `extraPatterns` for additional user-supplied --ignore regexes.
 */
export function isIgnoredHost(url, extraPatterns) {
    let hostname;
    try {
        hostname = new URL(url).hostname.toLowerCase();
    }
    catch {
        return false;
    }
    // Strip IPv6 brackets
    const bare = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
    if (bare === "localhost")
        return true;
    if (bare === "::1")
        return true;
    // IPv4 private ranges
    if (isPrivateIPv4(bare))
        return true;
    // Hostname suffixes
    if (bare.endsWith(".local"))
        return true;
    if (bare.endsWith(".test"))
        return true;
    if (bare.endsWith(".example"))
        return true;
    // Literal example domains
    if (bare === "example.com" ||
        bare === "example.org" ||
        bare === "example.net")
        return true;
    // User-supplied patterns matched against the full URL
    if (extraPatterns) {
        for (const re of extraPatterns) {
            if (re.test(url))
                return true;
        }
    }
    return false;
}
/** Returns true for all IPv4 addresses in 10/8, 192.168/16, 172.16-31/12, 127/8. */
function isPrivateIPv4(host) {
    const parts = host.split(".");
    if (parts.length !== 4)
        return false;
    const octets = parts.map(Number);
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255))
        return false;
    const [a, b] = octets;
    if (a === 127)
        return true; // 127.0.0.0/8
    if (a === 10)
        return true; // 10.0.0.0/8
    if (a === 192 && b === 168)
        return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31)
        return true; // 172.16.0.0/12
    return false;
}
// ---------------------------------------------------------------------------
// Schemes to skip outright
// ---------------------------------------------------------------------------
const IGNORED_SCHEMES = new Set([
    "javascript:",
    "mailto:",
    "tel:",
    "data:",
]);
function hasIgnoredScheme(raw) {
    const lower = raw.trim().toLowerCase();
    for (const scheme of IGNORED_SCHEMES) {
        if (lower.startsWith(scheme))
            return true;
    }
    // bare anchors
    if (lower.startsWith("#"))
        return true;
    return false;
}
// ---------------------------------------------------------------------------
// Element → attribute mapping for link extraction
// ---------------------------------------------------------------------------
const URL_ATTRS = [
    { selector: "a", attr: "href" },
    { selector: "img", attr: "src" },
    { selector: "script", attr: "src" },
    { selector: "link", attr: "href" },
    { selector: "iframe", attr: "src" },
    { selector: "source", attr: "src" },
    { selector: "source", attr: "srcset" },
];
// ---------------------------------------------------------------------------
// Line-number helpers
// ---------------------------------------------------------------------------
/**
 * Given the raw HTML source and a character offset within it, return the
 * 1-based line number at that offset.
 */
function offsetToLine(source, offset) {
    let line = 1;
    for (let i = 0; i < offset && i < source.length; i++) {
        if (source[i] === "\n")
            line++;
    }
    return line;
}
/**
 * Find the first occurrence of `attrValue` as an attribute value in `source`
 * starting from `startOffset`, and return its 1-based line number.
 * Returns 1 as a fallback if not found.
 */
function findAttrLine(source, attrValue, startOffset) {
    const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Look for the value wrapped in quotes (single or double) or unquoted
    const re = new RegExp(`(?:"|')${escaped}(?:"|')|=${escaped}(?:\\s|>)`, "g");
    re.lastIndex = startOffset;
    const m = re.exec(source);
    if (m)
        return offsetToLine(source, m.index);
    // Fallback: plain substring search from startOffset
    const idx = source.indexOf(attrValue, startOffset);
    if (idx !== -1)
        return offsetToLine(source, idx);
    return offsetToLine(source, startOffset);
}
// ---------------------------------------------------------------------------
// Main extraction function
// ---------------------------------------------------------------------------
export function extractHtmlLinks(html, opts = {}) {
    const { base, file } = opts;
    const $ = cheerio.load(html, { sourceCodeLocationInfo: true });
    const results = [];
    const seen = new Set();
    for (const { selector, attr } of URL_ATTRS) {
        $(selector).each((_i, el) => {
            if (el.type !== "tag" && el.type !== "script")
                return;
            let raw;
            if (attr === "srcset") {
                // srcset: take the first token (URL before optional width descriptor)
                const srcset = $(el).attr("srcset");
                if (!srcset)
                    return;
                raw = srcset.trim().split(/[\s,]+/)[0];
            }
            else {
                raw = $(el).attr(attr);
            }
            if (!raw)
                return;
            raw = raw.trim();
            if (!raw)
                return;
            if (hasIgnoredScheme(raw))
                return;
            // Determine the final URL text to report (original unless relative).
            // For relative URLs, resolve against base; for absolute, keep original text.
            let reportedUrl = raw;
            if (base) {
                try {
                    const resolved = new URL(raw, base);
                    // Only keep http/https
                    if (resolved.protocol !== "http:" && resolved.protocol !== "https:")
                        return;
                    // For relative URLs (those that required the base to parse), use resolved href.
                    // For absolute URLs, keep the original text.
                    let isAbsolute = false;
                    try {
                        new URL(raw);
                        isAbsolute = true;
                    }
                    catch {
                        isAbsolute = false;
                    }
                    if (!isAbsolute) {
                        // relative → resolved href
                        reportedUrl = resolved.href;
                    }
                    else {
                        // absolute → keep original text, but validate protocol
                        reportedUrl = raw;
                    }
                }
                catch {
                    return; // unparseable even with base — skip
                }
            }
            else {
                // Without a base, skip non-absolute URLs
                let parsed;
                try {
                    parsed = new URL(raw);
                }
                catch {
                    return;
                }
                if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
                    return;
                // Keep original text
                reportedUrl = raw;
            }
            // Validate protocol of reportedUrl
            try {
                const p = new URL(reportedUrl);
                if (p.protocol !== "http:" && p.protocol !== "https:")
                    return;
                // Skip archive hosts
                if (isArchiveHost(p.hostname))
                    return;
                // NOTE: isIgnoredHost is NOT called here. Filtering ignored hosts
                // (localhost, private IPs, example.com, etc.) is the scanner's job.
                // scan.ts calls isIgnoredHost and counts ignored links separately.
            }
            catch {
                return;
            }
            // Compute line number from cheerio source location info
            let line = 1;
            const loc = el.sourceCodeLocation;
            if (loc?.startLine != null) {
                line = loc.startLine;
            }
            else if (loc?.startOffset != null) {
                line = offsetToLine(html, loc.startOffset);
            }
            else {
                // Fallback: search raw HTML for the attribute value
                line = findAttrLine(html, raw, 0);
            }
            // Deduplicate by (url, line) — not by url alone, so every file:line is reported
            const dedupeKey = `${reportedUrl}\0${line}`;
            if (seen.has(dedupeKey))
                return;
            seen.add(dedupeKey);
            results.push({ url: reportedUrl, file, line, kind: "html" });
        });
    }
    return results;
}
