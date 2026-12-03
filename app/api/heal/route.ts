import { NextResponse } from "next/server";
import { checkVitals, nearestGoodCapture, normalizeUrl } from "@/lib/wayback";
import { extractLinks } from "@/lib/heal";
import { extractMarkdownLinks } from "@/lib/markdown-links";

export const runtime = "nodejs";

const WAYBACK = "https://web.archive.org";
const UA = "Necronet/0.1 (+https://github.com/necronet)";
const CONCURRENCY = 8;
const LINK_CAP = 60;
const FETCH_TIMEOUT_MS = 10_000;

export type DeadLink = {
  url: string;
  cause: string;
  detail: string;
  ts: string | null;
  archiveUrl: string | null;
  necronetUrl: string | null;
};

export type HealResult = {
  scanned: number;
  live: number;
  dead: DeadLink[];
  uncertain: DeadLink[];
};

/** Runs `tasks` with at most `limit` in flight at once. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;

  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      results[i] = await tasks[i]();
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

// GET /api/heal?url=... -> scan that page's outbound links and report dead ones.
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get("url") ?? "";
  const url = normalizeUrl(raw);
  if (!url) {
    return NextResponse.json({ error: "That doesn't look like a web address." }, { status: 400 });
  }

  // Fetch the target page.
  let html: string;
  let finalUrl: string;
  let contentType = "";
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: { "user-agent": UA },
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      return NextResponse.json(
        { error: `The page answered with HTTP ${res.status}. Nothing to scan.` },
        { status: 422 },
      );
    }
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("text/html") && !ct.includes("text/plain") && !ct.includes("markdown") && ct !== "") {
      return NextResponse.json(
        { error: `The URL returned ${ct}, not an HTML page.` },
        { status: 422 },
      );
    }
    html = await res.text();
    finalUrl = res.url || url;
    contentType = ct;
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    const code = e.cause?.code ?? "";
    if (e.name === "AbortError") {
      return NextResponse.json({ error: "No response from the page within 10 seconds." }, { status: 504 });
    }
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      return NextResponse.json({ error: "Domain not found. Check the address and try again." }, { status: 422 });
    }
    return NextResponse.json({ error: `Could not reach the page: ${code || e.name || "unknown error"}` }, { status: 502 });
  }

  // READMEs and docs: a raw Markdown file has no <a> tags, so read its Markdown links instead.
  const isMarkdown = /\.(md|mdx|markdown)(\?|$)/i.test(new URL(finalUrl).pathname) || /markdown/i.test(contentType);
  const links = isMarkdown
    ? extractMarkdownLinks(html, { cap: LINK_CAP, skipHosts: ["github.com"] })
    : extractLinks(html, finalUrl, LINK_CAP);
  if (!links.length) {
    return NextResponse.json({ scanned: 0, live: 0, dead: [], uncertain: [] } satisfies HealResult);
  }

  // Timestamp for nearestGoodCapture: 14-digit YYYYMMDDHHmmss.
  const now = new Date();
  const pad = (n: number, d = 2) => String(n).padStart(d, "0");
  const ts = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;

  // Check vitals with limited concurrency.
  const vitalTasks = links.map((link) => () => checkVitals(link));
  const vitals = await pool(vitalTasks, CONCURRENCY);

  // For each dead link, find nearest good capture (also pooled).
  // Definite causes: dns, refused, http-error. Uncertain: timeout, unknown.
  const DEFINITE_CAUSES = new Set(["dns", "refused", "http-error"]);
  const deadIndices = vitals.flatMap((v, i) =>
    !v.alive && v.cause !== "guarded" && DEFINITE_CAUSES.has(v.cause) ? [i] : [],
  );
  const uncertainIndices = vitals.flatMap((v, i) =>
    !v.alive && (v.cause === "timeout" || v.cause === "unknown") ? [i] : [],
  );

  const allBrokenIndices = [...deadIndices, ...uncertainIndices];
  // One archive hiccup must not sink the whole scan: a failed lookup just means "no capture found".
  const captureTasks = allBrokenIndices.map((i) => () => nearestGoodCapture(links[i], ts).catch(() => null));
  const captures = await pool(captureTasks, CONCURRENCY);

  function buildDeadLink(linkIdx: number, ci: number): DeadLink {
    const v = vitals[linkIdx];
    const snap = captures[ci];
    return {
      url: links[linkIdx],
      cause: v.cause,
      detail: v.detail,
      ts: snap?.ts ?? null,
      archiveUrl: snap ? `${WAYBACK}/web/${snap.ts}/${links[linkIdx]}` : null,
      necronetUrl: snap ? `/?url=${encodeURIComponent(links[linkIdx])}&ts=${snap.ts}` : null,
    };
  }

  const dead: DeadLink[] = deadIndices.map((linkIdx, ci) => buildDeadLink(linkIdx, ci));
  const uncertain: DeadLink[] = uncertainIndices.map((linkIdx, ci) =>
    buildDeadLink(linkIdx, deadIndices.length + ci),
  );

  const live = vitals.filter((v) => v.alive || v.cause === "guarded").length;

  return NextResponse.json(
    { scanned: links.length, live, dead, uncertain } satisfies HealResult,
    { headers: { "cache-control": "no-store" } },
  );
}
