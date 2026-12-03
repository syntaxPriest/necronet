import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import fc from "fast-check";
import { checkUrl, checkUrls, isSoft404, judgeError, judgeStatus, pooled } from "./check.ts";
import { findCapture, parseCdx } from "./archive.ts";

async function withServer(handler: http.RequestListener, fn: (base: string) => Promise<void>) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

test("judgeStatus: 2xx/3xx alive, guarded alive, 404/410 dead, 5xx and other 4xx unconfirmed", () => {
  fc.assert(
    fc.property(fc.integer({ min: 100, max: 999 }), (status) => {
      const v = judgeStatus("https://a.com/x", status).verdict;
      if (status < 400) return v === "alive";
      if (status === 401 || status === 403 || status === 429 || status >= 600) return v === "alive";
      if (status === 404 || status === 410) return v === "dead";
      return v === "unconfirmed";
    }),
  );
});

test("judgeError: only DNS and refused connections are dead; timeouts never are", () => {
  assert.equal(judgeError("", "ENOTFOUND").verdict, "dead");
  assert.equal(judgeError("", "ECONNREFUSED").verdict, "dead");
  assert.equal(judgeError("AbortError", "").verdict, "unconfirmed");
  assert.equal(judgeError("", "CERT_HAS_EXPIRED").cause, "tls");
  fc.assert(
    fc.property(fc.string(), fc.string(), (name, code) => {
      const v = judgeError(name, code).verdict;
      return v !== "dead" || code === "ENOTFOUND" || code === "ECONNREFUSED";
    }),
  );
});

test("isSoft404: deep link landing on a bare homepage", () => {
  assert.equal(isSoft404("https://a.com/blog/post", "https://a.com/"), true);
  assert.equal(isSoft404("https://a.com/blog/post", "https://b.com"), true);
  assert.equal(isSoft404("https://a.com/", "https://a.com/"), false);
  assert.equal(isSoft404("https://a.com/old", "https://a.com/new"), false);
  assert.equal(isSoft404("https://a.com/x", "https://a.com/?lang=en"), false);
  // A GitHub Pages project site moving to its own domain is a move, not a death.
  assert.equal(isSoft404("https://user.github.io/Project", "https://project.org/"), false);
  assert.equal(isSoft404("https://user.github.io/Project/docs/page", "https://project.org/"), true);
});

test("checkUrl against a live local server", async () => {
  await withServer(
    (req, res) => {
      const u = req.url ?? "/";
      if (u === "/ok") return res.writeHead(200).end("ok");
      if (u === "/gone") return res.writeHead(410).end();
      if (u === "/missing") return res.writeHead(404).end();
      if (u === "/robots") return res.writeHead(999).end();
      if (u === "/boom") return res.writeHead(503).end();
      if (u === "/nohead") return req.method === "HEAD" ? res.writeHead(405).end() : res.writeHead(200).end("fine");
      if (u === "/moved") return res.writeHead(301, { location: "/" }).end();
      if (u === "/") return res.writeHead(200).end("home");
      if (u === "/slow") return; // never answers
      res.writeHead(500).end();
    },
    async (base) => {
      const v = async (p: string) => (await checkUrl(base + p, { timeoutMs: 400 })).verdict;
      assert.equal(await v("/ok"), "alive");
      assert.equal(await v("/gone"), "dead");
      assert.equal(await v("/missing"), "dead");
      assert.equal(await v("/robots"), "alive");
      assert.equal(await v("/boom"), "unconfirmed");
      assert.equal(await v("/nohead"), "alive", "falls back to GET when HEAD is refused");
      const moved = await checkUrl(base + "/moved", { timeoutMs: 400 });
      assert.equal(moved.cause, "soft-404");
      assert.equal(await v("/slow"), "unconfirmed", "a timeout is never dead");
    },
  );
});

test("checkUrl: refused connection is dead", async () => {
  // Grab a free port, then close it so nothing is listening.
  const server = http.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((r) => server.close(() => r()));
  const s = await checkUrl(`http://127.0.0.1:${port}/x`, { timeoutMs: 1000 });
  assert.equal(s.verdict, "dead");
  assert.equal(s.cause, "refused");
});

test("checkUrls dedupes and reports progress", async () => {
  await withServer(
    (_req, res) => res.writeHead(200).end(),
    async (base) => {
      const seen: number[] = [];
      const out = await checkUrls([base + "/a", base + "/a", base + "/b"], { onResult: (_s, done) => seen.push(done) });
      assert.equal(out.length, 2);
      assert.deepEqual(seen, [1, 2]);
    },
  );
});

test("pooled never exceeds the global or per-host limits and keeps order", async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.constantFrom("a", "b", "c"), { maxLength: 30 }), fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 3 }), async (hosts, limit, perHost) => {
      let running = 0;
      let peak = 0;
      const perHostNow = new Map<string, number>();
      let perHostPeak = 0;
      const out = await pooled(hosts, limit, (h) => h, perHost, async (h) => {
        running++;
        peak = Math.max(peak, running);
        perHostNow.set(h, (perHostNow.get(h) ?? 0) + 1);
        perHostPeak = Math.max(perHostPeak, perHostNow.get(h)!);
        await new Promise((r) => setTimeout(r, 1));
        running--;
        perHostNow.set(h, perHostNow.get(h)! - 1);
        return h.toUpperCase();
      });
      assert.deepEqual(out, hosts.map((h) => h.toUpperCase()));
      return peak <= limit && perHostPeak <= perHost;
    }),
    { numRuns: 40 },
  );
});

test("parseCdx and findCapture", async () => {
  assert.equal(parseCdx("", "x"), null);
  assert.equal(parseCdx("not json", "x"), null);
  const cap = parseCdx('[["timestamp","original"],["20190405123000","http://a.com/x"]]', "http://a.com/x");
  assert.equal(cap?.archiveUrl, "https://web.archive.org/web/20190405123000/http://a.com/x");
  assert.match(cap!.necronetUrl, /ts=20190405123000/);

  await withServer(
    (req, res) => {
      const q = new URL(req.url ?? "/", "http://x").searchParams;
      if (q.get("url") === "http://kept.com/") return res.writeHead(200).end('[["timestamp","original"],["20100101000000","http://kept.com/"]]');
      res.writeHead(200).end("");
    },
    async (base) => {
      assert.equal((await findCapture("http://kept.com/", { cdxEndpoint: base }))?.ts, "20100101000000");
      assert.equal(await findCapture("http://never.com/", { cdxEndpoint: base }), null);
    },
  );
});
