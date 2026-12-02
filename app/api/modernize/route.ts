import Anthropic from "@anthropic-ai/sdk";
import { decodeHtml, fetchCapture, isTimestamp, normalizeUrl } from "@/lib/wayback";
import { extractEssence } from "@/lib/rewrite";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_BODY_CHARS = 60000;

const SYSTEM = `You are Necronet's reanimator. You receive the surviving content of a website captured by the Wayback Machine years ago, and you rebuild it as a single modern web page.

Rules:
- Output one complete HTML document and nothing else: no markdown fences, no commentary.
- Keep every piece of real content: all text, every image (use the given src values exactly), and every link (use the given href values exactly). Do not invent facts, people, prices or links.
- Keep the site's soul: its colours, voice, jokes, and era-specific charm (visitor-counter energy, "under construction" pride). Translate that personality into a clean, responsive, accessible layout.
- Inline CSS in a <style> tag. System font stacks or Google Fonts only. No JavaScript frameworks. Small vanilla JS is fine.
- Semantic HTML, alt text on images, readable contrast, works at phone width.
- Start with a small fixed badge in the corner that reads "Raised by Necronet · originally captured <date>".`;

// GET -> whether Reborn is configured on this server, so the UI can hide it when it isn't.
export async function GET() {
  return Response.json({ enabled: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) });
}

// POST { url, ts } -> streams a rebuilt, modern version of the archived page as text/html.
export async function POST(req: Request) {
  const { url: rawUrl, ts } = (await req.json().catch(() => ({}))) as { url?: string; ts?: string };
  const url = normalizeUrl(rawUrl ?? "");
  if (!url || !ts || !isTimestamp(ts)) return new Response("Bad request", { status: 400 });
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    return new Response("Modern rebuilds need ANTHROPIC_API_KEY on the server.", { status: 501 });
  }

  const cap = await fetchCapture(ts, url);
  if (cap.status >= 400) return new Response("No capture to rebuild.", { status: 404 });
  const { text } = decodeHtml(cap.body, cap.contentType);
  const essence = extractEssence(text, { base: cap.original, ts: cap.ts });
  const truncated = essence.body.length > MAX_BODY_CHARS;
  const body = truncated ? essence.body.slice(0, MAX_BODY_CHARS) : essence.body;
  const date = `${cap.ts.slice(0, 4)}-${cap.ts.slice(4, 6) || "01"}-${cap.ts.slice(6, 8) || "01"}`;

  const prompt = [
    `Original URL: ${cap.original}`,
    `Captured: ${date}`,
    `Title: ${essence.title || "(none)"}`,
    `Original palette: background ${essence.palette.bg || "default"}, text ${essence.palette.text || "default"}, links ${essence.palette.link || "default"}`,
    truncated ? `Note: the page text was longer than ${MAX_BODY_CHARS} characters; only the first part is included. Add a note at the end saying the rest is in the original view.` : "",
    `\n<images>\n${essence.images.map((i) => `${i.src} | alt: ${i.alt || "(none)"}`).join("\n")}\n</images>`,
    `\n<links>\n${essence.links.map((l) => `${l.href} | ${l.text}`).join("\n")}\n</links>`,
    `\n<page_text>\n${body}\n</page_text>`,
  ].join("\n");

  const client = new Anthropic();
  const stream = client.beta.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: SYSTEM,
    messages: [{ role: "user", content: prompt }],
  });

  const encoder = new TextEncoder();
  const out = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") {
          controller.enqueue(encoder.encode("\n<!-- necronet: the rebuild was declined -->"));
        }
      } catch (err) {
        const msg = err instanceof Anthropic.APIError ? `API error ${err.status}` : "stream interrupted";
        controller.enqueue(encoder.encode(`\n<!-- necronet: ${msg} -->`));
      } finally {
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });

  return new Response(out, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
