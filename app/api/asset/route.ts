import { decodeHtml, fetchCapture, isTimestamp, normalizeUrl } from "@/lib/wayback";
import { isSwf, rewriteCss } from "@/lib/rewrite";

export const runtime = "nodejs";

// GET /api/asset?ts=...&url=... -> an archived image/script/stylesheet/swf, served same-origin.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const ts = params.get("ts") ?? "";
  const url = normalizeUrl(params.get("url") ?? "");
  if (!url || !isTimestamp(ts)) return new Response("Bad request", { status: 400 });

  try {
    const cap = await fetchCapture(ts, url, 20000);
    if (cap.status >= 400) return new Response("Lost to time", { status: 404 });

    let contentType = cap.contentType;
    // Wayback often serves SWFs as octet-stream; Ruffle wants the real type.
    if (/\.swf(\?|$)/i.test(cap.original)) {
      if (!isSwf(new Uint8Array(cap.body.slice(0, 3)))) return new Response("Lost to time", { status: 404 });
      contentType = "application/x-shockwave-flash";
    }
    // Wayback often serves MIDI files as octet-stream; html-midi-player needs audio/midi.
    if (/\.midi?(\?|$)/i.test(cap.original) && /octet-stream/i.test(contentType)) {
      contentType = "audio/midi";
    }

    const headers = {
      "content-type": contentType,
      "cache-control": "public, max-age=31536000, immutable",
      "access-control-allow-origin": "*",
    };

    if (/text\/css/i.test(contentType) || /\.css(\?|$)/i.test(cap.original)) {
      const { text } = decodeHtml(cap.body, contentType);
      return new Response(rewriteCss(text, cap.original, cap.ts), {
        headers: { ...headers, "content-type": "text/css; charset=utf-8" },
      });
    }
    return new Response(cap.body, { headers });
  } catch {
    return new Response("The archive timed out", { status: 504 });
  }
}
