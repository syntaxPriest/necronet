// Pure link-extraction utilities for the link-rot healer.
// No network calls here so the functions can be tested with node --test.
import * as cheerio from "cheerio";
import type { AnyNode, Element } from "domhandler";

const DEFAULT_CAP = 60;

/** Hosts that are themselves archives — not candidates for rot. */
const ARCHIVE_HOSTS = new Set([
  "web.archive.org",
  "archive.org",
  "archive.today",
  "archive.ph",
  "archive.is",
  "archive.li",
  "archive.fo",
]);

/**
 * Second-level suffixes that, when combined with a 2-letter TLD, form a
 * three-label registrable domain (e.g. example.co.uk, example.com.ng).
 * Only matched when the TLD is exactly 2 letters.
 */
const COMMON_SLD_SUFFIXES = new Set([
  "co", "com", "org", "net", "ac", "gov", "edu", "ne",
]);

/**
 * Returns the registrable domain for a hostname: the last two labels,
 * or the last three when the second-to-last label is a common SLD suffix
 * and the TLD is exactly 2 letters.
 *
 * Examples:
 *   en.wikipedia.org  → wikipedia.org
 *   fr.wikipedia.org  → wikipedia.org
 *   www.example.co.uk → example.co.uk
 *   foo.example.com   → example.com
 *   example.com       → example.com
 *   localhost         → localhost
 */
export function getRegistrableDomain(hostname: string): string {
  const lower = hostname.toLowerCase();
  const labels = lower.split(".");
  if (labels.length <= 2) return lower;

  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];

  // Three-label registrable domain: e.g. example.co.uk
  if (tld.length === 2 && COMMON_SLD_SUFFIXES.has(sld)) {
    return labels.slice(-3).join(".");
  }

  return labels.slice(-2).join(".");
}

/**
 * Link rank for ordering before the cap is applied.
 *   0 = high priority  : inside citation / reference / main article content
 *   1 = default        : everything else
 *   2 = low priority   : inside nav / header / footer / aside, hreflang,
 *                        or inside .interlanguage-link / #p-lang
 */
export function linkRank(
  el: AnyNode,
  $: cheerio.CheerioAPI,
): 0 | 1 | 2 {
  const $el = $(el);

  // Low-priority: hreflang attribute on the <a> itself
  if ($el.attr("hreflang")) return 2;

  // Walk ancestors once; collect both high- and low-priority signals.
  let highPriority = false;
  let lowPriority = false;

  $el.parents().each((_, ancestor) => {
    const $a = $(ancestor);
    const tagName = (ancestor as Element).tagName?.toLowerCase() ?? "";
    const cls = ($a.attr("class") ?? "").toLowerCase();
    const id = ($a.attr("id") ?? "").toLowerCase();
    const role = ($a.attr("role") ?? "").toLowerCase();

    // High-priority containers
    if (
      tagName === "cite" ||
      tagName === "article" ||
      tagName === "main" ||
      role === "main" ||
      cls.includes("reference") || // .reference, .references, .reflist
      cls.includes("reflist") ||
      id === "content" ||
      id === "mw-content-text" ||
      cls.includes("post") ||
      cls.includes("entry-content")
    ) {
      highPriority = true;
    }

    // Low-priority containers
    if (
      tagName === "nav" ||
      tagName === "header" ||
      tagName === "footer" ||
      tagName === "aside" ||
      cls.includes("interlanguage-link") ||
      id === "p-lang"
    ) {
      lowPriority = true;
    }
  });

  // High priority wins over low priority (a cite inside a nav is still useful).
  if (highPriority) return 0;
  if (lowPriority) return 2;
  return 1;
}

export interface ExtractLinksOptions {
  /**
   * Maximum number of links to return. Defaults to 60.
   */
  cap?: number;
  /**
   * When true, same-site links (links whose registrable domain matches the
   * base page's registrable domain) are included in the results.
   * Defaults to false: only outbound links to other registrable domains are returned.
   */
  includeSameSite?: boolean;
}

/**
 * Extracts unique outbound http(s) links from an HTML document.
 *
 * Rules:
 * - Only <a href> tags.
 * - Scheme must be http or https after resolving against `base`.
 * - Relative URLs are resolved against `base`.
 * - Deduplicates by the final resolved URL string.
 * - Skips bare same-page anchors (href="#", href="#fragment" where the full
 *   resolved URL with fragment stripped equals `base` stripped of its own fragment).
 * - Skips javascript:, mailto:, data:, tel:, about: and similar.
 * - By default, skips links whose **registrable domain** matches the base page's
 *   registrable domain. fr.wikipedia.org and en.wikipedia.org are the same site.
 * - Skips links to known archive hosts (web.archive.org, archive.org, archive.today,
 *   archive.ph, etc.) regardless of includeSameSite, since those are already archived
 *   copies, not candidates for rot.
 * - Ranks candidates before applying the cap:
 *     rank 0 (kept first) — links inside cite, .reference, .references, .reflist,
 *                           article, main, [role=main], #content, #mw-content-text,
 *                           .post, .entry-content
 *     rank 1 (default)    — everything else
 *     rank 2 (kept last)  — links inside nav, header, footer, aside,
 *                           links with an hreflang attribute, links inside
 *                           .interlanguage-link or #p-lang
 *   Document order is preserved within each rank.
 * - Returns at most `cap` links (default 60).
 */
export function extractLinks(
  html: string,
  base: string,
  capOrOptions: number | ExtractLinksOptions = DEFAULT_CAP,
): string[] {
  // Support old positional-cap call signature alongside new options object.
  const cap =
    typeof capOrOptions === "number" ? capOrOptions : (capOrOptions.cap ?? DEFAULT_CAP);
  const includeSameSite =
    typeof capOrOptions === "object" ? (capOrOptions.includeSameSite ?? false) : false;

  const $ = cheerio.load(html, { scriptingEnabled: false });
  const seen = new Set<string>();

  // Normalise the base so we can compare without fragments.
  let baseNoFrag: string;
  let baseRegistrable: string;
  try {
    const u = new URL(base);
    u.hash = "";
    baseNoFrag = u.toString();
    baseRegistrable = getRegistrableDomain(u.hostname);
  } catch {
    baseNoFrag = base;
    baseRegistrable = "";
  }

  // Collect all candidates with their rank and document order index.
  type Candidate = { url: string; rank: 0 | 1 | 2; index: number };
  const candidates: Candidate[] = [];
  let docIndex = 0;

  $("a[href]").each((_, el) => {
    const raw = $(el).attr("href") ?? "";
    const trimmed = raw.trim().replace(/[\n\r\t]/g, "");
    if (!trimmed) return;

    // Skip non-http schemes explicitly (javascript:, mailto:, data:, ftp:, …)
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:/i.test(trimmed)) return;

    let resolved: string;
    let linkHostname: string;
    let linkRegistrable: string;
    try {
      const u = new URL(trimmed, base);
      if (u.protocol !== "http:" && u.protocol !== "https:") return;
      // Strip fragment before dedup and comparison.
      u.hash = "";
      resolved = u.toString();
      linkHostname = u.hostname;
      linkRegistrable = getRegistrableDomain(u.hostname);
    } catch {
      return;
    }

    // After fragment-stripping, skip anything that resolves back to the page itself.
    if (resolved === baseNoFrag) return;

    // Skip known archive hosts — they are already archived copies.
    // Check both the exact hostname (web.archive.org) and registrable domain (archive.org).
    if (ARCHIVE_HOSTS.has(linkHostname) || ARCHIVE_HOSTS.has(linkRegistrable)) return;

    // Skip same-site links unless the caller opts in.
    if (!includeSameSite && linkRegistrable === baseRegistrable) return;

    if (seen.has(resolved)) return;
    seen.add(resolved);

    candidates.push({ url: resolved, rank: linkRank(el, $), index: docIndex++ });
  });

  // Sort: rank ascending, then document order ascending.
  candidates.sort((a, b) => a.rank - b.rank || a.index - b.index);

  // Apply cap.
  return candidates.slice(0, cap).map((c) => c.url);
}
