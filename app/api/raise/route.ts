import { decodeHtml, fetchCapture, isTimestamp, nearestGoodCapture, normalizeUrl } from "@/lib/wayback";
import { assetPath, findFlashUrls, isSwf, resurrectHtml } from "@/lib/rewrite";

export const runtime = "nodejs";

// GET /api/raise?ts=19990101&url=http://... -> the archived page, rewired to work again.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const ts = params.get("ts") ?? "";
  const url = normalizeUrl(params.get("url") ?? "");
  if (!url || !isTimestamp(ts)) return new Response("Bad request", { status: 400 });

  let capture: Awaited<ReturnType<typeof fetchCapture>>;
  try {
    capture = await fetchCapture(ts, url);
  } catch (err) {
    return tombstone(url, `The archive timed out (${(err as Error).name}). Try another year.`);
  }
  if (capture.status >= 400) {
    // The nearest capture was a dead redirect or an error page. Ask the index for one that really loaded.
    const good = await nearestGoodCapture(url, ts).catch(() => null);
    if (good) capture = await fetchCapture(good.ts, good.original).catch(() => capture);
  }
  if (capture.status >= 400) return tombstone(url, `No capture of this page exists near ${ts.slice(0, 4)}.`);

  // Sometimes a "page" link is really an image or file. Hand it over untouched.
  if (!/html|xml/i.test(capture.contentType)) {
    return Response.redirect(new URL(assetPath(capture.ts, capture.original), req.url), 302);
  }

  const { text, charset } = decodeHtml(capture.body, capture.contentType);
  const lostFlash = await findLostFlash(text, capture.original, capture.ts);
  const { html, autopsy } = resurrectHtml(text, { base: capture.original, ts: capture.ts, charset, lostFlash });

  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-necronet-autopsy": JSON.stringify(autopsy),
      "x-necronet-capture": JSON.stringify({ ts: capture.ts, original: capture.original }),
      "cache-control": "public, max-age=86400",
    },
  });
}

/** Checks each Flash movie the page wants; the archive often kept an error page instead of the SWF. */
async function findLostFlash(html: string, base: string, ts: string): Promise<Set<string>> {
  const urls = findFlashUrls(html, base).slice(0, 8);
  const lost = new Set<string>();
  await Promise.all(
    urls.map(async (u) => {
      try {
        const cap = await fetchCapture(ts, u, 10000);
        if (cap.status >= 400 || !isSwf(new Uint8Array(cap.body.slice(0, 3)))) lost.add(u);
      } catch {
        // A timeout is not proof of death; let Ruffle try.
      }
    }),
  );
  return lost;
}

function tombstone(url: string, reason: string) {
  const safe = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(
    `<!doctype html><meta charset=utf-8><body style="margin:0;display:grid;place-items:center;height:100vh;background:#fff;color:#6f6f6b;font:14px system-ui,sans-serif;text-align:center"><div><div style="width:10px;height:10px;border-radius:50%;background:#e5322d;margin:0 auto 18px"></div><p>${safe(url)}</p><p style="opacity:.6">${safe(reason)}</p></div>`,
    { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
