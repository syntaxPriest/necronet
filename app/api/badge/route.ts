import { checkVitals, normalizeUrl, type Vitals } from "@/lib/wayback";
import { extractLinks } from "@/lib/heal";
import { extractMarkdownLinks } from "@/lib/markdown-links";
import { badgeFor, renderBadge, tally, type Tally } from "@/lib/badge";

export const runtime = "nodejs";
export const maxDuration = 10;

const SITE = "https://necronet-nu.vercel.app";
const UA = "Necronet/0.1 (+https://github.com/necronet)";
const LINK_CAP = 40;
const CONCURRENCY = 8;
/** Whole request must finish well inside Vercel's 10 s function limit. */
const BUDGET_MS = 8_000;
/** Time reserved for fetching the page or README itself. */
const PAGE_TIMEOUT_MS = 4_000;
/** Don't start a new link check with less than this left; it would just be cut off. */
const MIN_CHECK_MS = 600;

const CACHE_OK = "public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400";
// A failed scan shouldn't stick for six hours; try again soon.
const CACHE_ERR = "public, max-age=300, s-maxage=600, stale-while-revalidate=3600";

const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

type Target = { kind: "page"; url: string } | { kind: "repo"; repo: string };

function svgResponse(t: Tally | null, link: string, cache: string): Response {
  const { message, color } = badgeFor(t);
  return new Response(renderBadge({ label: "links", message, color, link }), {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": cache,
      "x-content-type-options": "nosniff",
      ...(t ? { "x-necronet-tally": `total=${t.total}; checked=${t.checked}; dead=${t.dead}; unconfirmed=${t.unconfirmed}` } : {}),
    },
  });
}

async function fetchText(url: string, ms: number): Promise<{ text: string; finalUrl: string; contentType: string } | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": UA } });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return null;
    }
    return { text: await res.text(), finalUrl: res.url || url, contentType: res.headers.get("content-type") ?? "" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves the list of links to check, or null when the page or README can't be read. */
async function linksFor(target: Target, deadline: number): Promise<string[] | null> {
  // Leave at least a couple of seconds for the link checks themselves.
  const pageMs = () => Math.min(PAGE_TIMEOUT_MS, deadline - Date.now() - 2_000);
  if (target.kind === "repo") {
    for (const name of ["README.md", "readme.md"]) {
      if (pageMs() <= 0) return null;
      const got = await fetchText(`https://raw.githubusercontent.com/${target.repo}/HEAD/${name}`, pageMs());
      if (got) return extractMarkdownLinks(got.text, { cap: LINK_CAP, skipHosts: ["github.com"] });
    }
    return null;
  }
  const got = await fetchText(target.url, pageMs());
  if (!got) return null;
  const ct = got.contentType;
  if (ct && !ct.includes("text/html") && !ct.includes("text/plain")) return null;
  return extractLinks(got.text, got.finalUrl, LINK_CAP);
}

/**
 * Checks links with at most CONCURRENCY in flight, stopping at `deadline`.
 * A link that hasn't answered by the deadline is left null: unconfirmed, not dead.
 */
async function checkWithin(links: string[], deadline: number): Promise<(Vitals | null)[]> {
  const results: (Vitals | null)[] = new Array(links.length).fill(null);
  let next = 0;
  async function worker() {
    while (next < links.length && deadline - Date.now() > MIN_CHECK_MS) {
      const i = next++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cutoff = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
      });
      results[i] = await Promise.race([checkVitals(links[i]).catch(() => null), cutoff]);
      clearTimeout(timer);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, links.length) }, worker));
  return results;
}

// GET /api/badge?url=<page>  or  /api/badge?repo=owner/name -> "links | N dead" SVG.
export async function GET(req: Request) {
  const started = Date.now();
  const params = new URL(req.url).searchParams;
  const repo = (params.get("repo") ?? "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "");
  const rawUrl = params.get("url") ?? "";

  let target: Target | null = null;
  let detailsUrl = `${SITE}/heal`;
  if (repo) {
    if (REPO_RE.test(repo)) {
      target = { kind: "repo", repo };
      detailsUrl = `${SITE}/heal?url=${encodeURIComponent(`https://raw.githubusercontent.com/${repo}/HEAD/README.md`)}`;
    }
  } else {
    const url = normalizeUrl(rawUrl);
    if (url) {
      target = { kind: "page", url };
      detailsUrl = `${SITE}/heal?url=${encodeURIComponent(url)}`;
    }
  }
  if (!target) return svgResponse(null, detailsUrl, CACHE_ERR);

  const deadline = started + BUDGET_MS;
  const links = await linksFor(target, deadline);
  if (!links) return svgResponse(null, detailsUrl, CACHE_ERR);

  const vitals = await checkWithin(links, deadline);
  const t = tally(vitals);
  // Nothing answered in time: say so briefly rather than caching a guess for hours.
  const cache = t.total > 0 && t.checked === 0 ? CACHE_ERR : CACHE_OK;
  return svgResponse(t, detailsUrl, cache);
}
