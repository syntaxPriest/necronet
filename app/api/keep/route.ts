import * as cheerio from "cheerio";
import { isTimestamp, normalizeUrl } from "@/lib/wayback";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_ASSETS = 150;
const MAX_ASSET_BYTES = 2_000_000;
const MAX_TOTAL_BYTES = 12_000_000;
const CONCURRENCY = 8;
const WAYBACK = "https://web.archive.org";

/** Turns a same-origin Necronet path back into the archive URL it stands for. */
function archiveHref(path: string): string | null {
  if (!path.startsWith("/api/raise?") && !path.startsWith("/api/asset?")) return null;
  const p = new URLSearchParams(path.slice(path.indexOf("?") + 1));
  const ts = p.get("ts");
  const url = p.get("url");
  return ts && url ? `${WAYBACK}/web/${ts}/${url}` : null;
}

// GET /api/keep?ts=...&url=... -> the raised page as one self-contained HTML file to download.
// Images and stylesheets are baked in; links point at the Wayback Machine so they keep working anywhere.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const ts = params.get("ts") ?? "";
  const url = normalizeUrl(params.get("url") ?? "");
  if (!url || !isTimestamp(ts)) return new Response("Bad request", { status: 400 });
  const origin = new URL(req.url).origin;

  const raised = await fetch(`${origin}/api/raise?ts=${ts}&url=${encodeURIComponent(url)}`).catch(() => null);
  if (!raised || !raised.ok) return new Response("Could not raise that page.", { status: 502 });
  const capture = JSON.parse(raised.headers.get("x-necronet-capture") ?? "null") as { ts: string; original: string } | null;
  const $ = cheerio.load(await raised.text());

  // Necronet's own players need our server; a kept page is a quiet, static copy.
  $("script").remove();

  const cache = new Map<string, Promise<string | null>>();
  let total = 0;
  let count = 0;
  const queue: (() => Promise<void>)[] = [];

  async function inline(path: string): Promise<string | null> {
    if (!path.startsWith("/api/asset?")) return null;
    if (!cache.has(path)) {
      if (count >= MAX_ASSETS) return null;
      count++;
      cache.set(
        path,
        (async () => {
          const res = await fetch(origin + path).catch(() => null);
          if (!res || !res.ok) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > MAX_ASSET_BYTES || total + buf.length > MAX_TOTAL_BYTES) return null;
          total += buf.length;
          const type = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0];
          return `data:${type};base64,${buf.toString("base64")}`;
        })(),
      );
    }
    return cache.get(path)!;
  }

  async function inlineCss(css: string): Promise<string> {
    const paths = [...new Set([...css.matchAll(/url\(\s*["']?(\/api\/asset\?[^"')]+)["']?\s*\)/g)].map((m) => m[1]))];
    const datas = await Promise.all(paths.map((p) => inline(p.replace(/&amp;/g, "&"))));
    paths.forEach((p, i) => {
      css = css.split(p).join(datas[i] ?? archiveHref(p.replace(/&amp;/g, "&")) ?? p);
    });
    return css;
  }

  $("img[src], input[type=image][src]").each((_, el) => {
    const src = $(el).attr("src")!;
    queue.push(async () => {
      const data = await inline(src);
      $(el).attr("src", data ?? archiveHref(src) ?? src);
    });
  });
  $("[background]").each((_, el) => {
    const bg = $(el).attr("background")!;
    queue.push(async () => {
      const data = await inline(bg);
      $(el).attr("background", data ?? archiveHref(bg) ?? bg);
    });
  });
  $("link[rel~=stylesheet][href]").each((_, el) => {
    const href = $(el).attr("href")!;
    queue.push(async () => {
      if (!href.startsWith("/api/asset?")) return;
      const res = await fetch(origin + href).catch(() => null);
      if (!res || !res.ok) {
        $(el).attr("href", archiveHref(href) ?? href);
        return;
      }
      $(el).replaceWith(`<style>${await inlineCss(await res.text())}</style>`);
    });
  });
  $("style").each((_, el) => {
    queue.push(async () => {
      $(el).text(await inlineCss($(el).text()));
    });
  });
  $("[style]").each((_, el) => {
    queue.push(async () => {
      $(el).attr("style", await inlineCss($(el).attr("style")!));
    });
  });

  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < queue.length) await queue[next++]();
    }),
  );

  // Everything left that points at Necronet (links, frames, embeds) goes to the archive instead.
  for (const attr of ["href", "src", "action", "data"]) {
    $(`[${attr}]`).each((_, el) => {
      const v = $(el).attr(attr)!;
      const a = archiveHref(v);
      if (a) $(el).attr(attr, a);
    });
  }

  const when = capture?.ts ?? ts;
  const original = capture?.original ?? url;
  const date = `${when.slice(0, 4)}-${when.slice(4, 6)}-${when.slice(6, 8)}`;
  $("head").prepend(
    `\n<!-- Kept with Necronet. Raised from the Wayback Machine capture of ${original} taken ${date}: ${WAYBACK}/web/${when}/${original} -->\n`,
  );

  const host = (() => {
    try {
      return new URL(original).hostname.replace(/^www\./, "");
    } catch {
      return "page";
    }
  })();
  const filename = `${host.replace(/[^a-z0-9.-]/gi, "-")}-${when.slice(0, 4)}.html`;

  return new Response($.html(), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "public, max-age=86400",
    },
  });
}
