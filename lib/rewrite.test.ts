// Property-based tests for the reanimation engine. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { assetPath, findFlashUrls, isSwf, raisePath, resolveRef, resurrectHtml, rewriteCss } from "./rewrite.ts";
import { classifyFetchError, isGuarded, movedAway, normalizeUrl } from "./wayback.ts";

const BASE = "http://www.geocities.com/Area51/Shadowlands/6583/";
const TS = "19991009065556";
const segment = fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/);
const relPath = fc.array(segment, { minLength: 1, maxLength: 4 }).map((p) => p.join("/"));

test("every relative image is routed through the archive at the page's moment", () => {
  fc.assert(
    fc.property(relPath, (p) => {
      const { html, autopsy } = resurrectHtml(`<img src="${p}.gif">`, { base: BASE, ts: TS });
      const expected = assetPath(TS, new URL(`${p}.gif`, BASE).toString()).replace(/&/g, "&amp;");
      assert.ok(html.includes(expected), html);
      assert.equal(autopsy.imagesRestored, 1);
    }),
  );
});

test("page links stay inside the time bubble; asset links go to the asset proxy", () => {
  fc.assert(
    fc.property(relPath, fc.boolean(), (p, isAsset) => {
      const href = isAsset ? `${p}.zip` : `${p}.html`;
      const { html } = resurrectHtml(`<a href="${href}">x</a>`, { base: BASE, ts: TS });
      const abs = new URL(href, BASE).toString();
      const expected = (isAsset ? assetPath(TS, abs) : raisePath(TS, abs)).replace(/&/g, "&amp;");
      assert.ok(html.includes(expected));
    }),
  );
});

test("resurrection is idempotent: raising a raised page changes no URLs", () => {
  fc.assert(
    fc.property(relPath, (p) => {
      const once = resurrectHtml(`<img src="${p}.gif"><a href="${p}.html">x</a>`, { base: BASE, ts: TS });
      const twice = resurrectHtml(once.html, { base: BASE, ts: TS });
      assert.equal(twice.autopsy.imagesRestored, 0);
      assert.equal(twice.autopsy.linksRewired, 0);
    }),
  );
});

test("javascript:, mailto: and anchors are never touched", () => {
  for (const ref of ["javascript:void(0)", "mailto:me@aol.com", "#top", "data:image/gif;base64,R0lG"]) {
    assert.equal(resolveRef(ref, BASE), null);
  }
});

test("CSS url() rewriting preserves quoting and counts every url", () => {
  fc.assert(
    fc.property(relPath, fc.constantFrom("", "'", '"'), (p, q) => {
      const css = `body{background:url(${q}${p}.jpg${q})}`;
      const out = rewriteCss(css, BASE, TS);
      assert.ok(out.startsWith(`body{background:url(${q}/api/asset?`));
      assert.ok(out.endsWith(`${q})}`));
    }),
  );
});

test("flash pages get Ruffle injected, others don't", () => {
  const flash = resurrectHtml(`<embed src="intro.swf">`, { base: BASE, ts: TS });
  const plain = resurrectHtml(`<p>hi</p>`, { base: BASE, ts: TS });
  assert.equal(flash.autopsy.flash, 1);
  assert.ok(flash.html.includes("ruffle.js"));
  assert.ok(!plain.html.includes("ruffle.js"));
});

test("normalizeUrl accepts bare domains and rejects non-web schemes", () => {
  fc.assert(
    fc.property(segment.map((s) => s.toLowerCase()), segment.map((s) => s.toLowerCase()), (a, b) => {
      assert.equal(normalizeUrl(`${a}.${b}.com/x`), `http://${a}.${b}.com/x`);
    }),
  );
  assert.equal(normalizeUrl("ftp://x.com"), null);
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
});

test("a deep page that lands on another host or the homepage is dead", () => {
  assert.equal(movedAway("http://geocities.com/Area51/", "https://www.yahoo.com/"), "www.yahoo.com");
  assert.equal(movedAway("http://site.com/deep/page", "http://site.com/"), "site.com");
  assert.equal(movedAway("http://site.com/", "https://www.site.com/"), null);
});

test("bot walls are not death", () => {
  for (const s of [401, 403, 429, 999]) assert.equal(isGuarded(s), true);
  for (const s of [200, 404, 410, 500]) assert.equal(isGuarded(s), false);
});

test("classifyFetchError maps error codes to correct verdicts", () => {
  // Timeout: AbortError name, any code
  const timeout = classifyFetchError("AbortError", "");
  assert.equal(timeout.alive, false);
  assert.equal(timeout.cause, "timeout");

  // DNS gone: ENOTFOUND
  const dns1 = classifyFetchError("Error", "ENOTFOUND");
  assert.equal(dns1.alive, false);
  assert.equal(dns1.cause, "dns");

  // DNS gone: EAI_AGAIN (transient resolver failure)
  const dns2 = classifyFetchError("Error", "EAI_AGAIN");
  assert.equal(dns2.alive, false);
  assert.equal(dns2.cause, "dns");

  // Connection refused
  const refused = classifyFetchError("Error", "ECONNREFUSED");
  assert.equal(refused.alive, false);
  assert.equal(refused.cause, "refused");

  // Oversized response headers: server DID answer, so the link is alive
  const overflow = classifyFetchError("Error", "UND_ERR_HEADERS_OVERFLOW");
  assert.equal(overflow.alive, true);
  assert.equal(overflow.cause, "guarded");
  assert.match(overflow.detail, /alive/i);

  // Unknown errors fall through
  const unknown = classifyFetchError("TypeError", "SOMETHING_ELSE");
  assert.equal(unknown.alive, false);
  assert.equal(unknown.cause, "unknown");
});

test("unarchived Flash becomes a plaque, and Ruffle stays home", () => {
  const raw = `<html><head></head><body><object classid="clsid:D27CDB6E-AE6D-11cf-96B8-444553540000" width="640" height="480"><param name="movie" value="atom.swf"><embed src="atom.swf" width="640" height="480"></object></body></html>`;
  const base = "http://www.example.com/";
  const urls = findFlashUrls(raw, base);
  assert.deepEqual(urls, ["http://www.example.com/atom.swf"]);
  const { html, autopsy } = resurrectHtml(raw, { base, ts: "19981212031345", lostFlash: new Set(urls) });
  assert.equal(autopsy.flashLost, 1);
  assert.equal(autopsy.flash, 0);
  assert.match(html, /data-necronet-flash-lost/);
  assert.doesNotMatch(html, /ruffle/i);
  const kept = resurrectHtml(raw, { base, ts: "19981212031345" });
  assert.equal(kept.autopsy.flashLost, 0);
  assert.match(kept.html, /ruffle/i);
});

test("only FWS/CWS/ZWS bytes count as Flash", () => {
  assert.equal(isSwf(new TextEncoder().encode("FWS\x05")), true);
  assert.equal(isSwf(new TextEncoder().encode("CWS\x09")), true);
  assert.equal(isSwf(new TextEncoder().encode("<!DOCTYPE html>")), false);
  assert.equal(isSwf(new Uint8Array()), false);
});

test("a page with <bgsound> gets the MIDI player control, bgsound is removed, and midiRestored is 1", () => {
  const { html, autopsy } = resurrectHtml(
    `<html><head></head><body><bgsound src="song.mid" loop="-1"><p>Welcome</p></body></html>`,
    { base: BASE, ts: TS },
  );
  // bgsound tag must be gone
  assert.doesNotMatch(html, /<bgsound/i);
  // player button script injected
  assert.match(html, /data-necronet-midi/);
  assert.match(html, /Play the soundtrack/);
  assert.match(html, /Summoning the soundtrack/);
  // counts
  assert.equal(autopsy.midi, 1);
  assert.equal(autopsy.midiRestored, 1);
});

test("a page without MIDI gets no player script or control", () => {
  const { html, autopsy } = resurrectHtml(
    `<html><head></head><body><p>No music here.</p></body></html>`,
    { base: BASE, ts: TS },
  );
  assert.doesNotMatch(html, /data-necronet-midi/);
  assert.doesNotMatch(html, /Play the soundtrack/);
  assert.equal(autopsy.midi, 0);
  assert.equal(autopsy.midiRestored, 0);
});

test("property: midiRestored never exceeds the number of MIDI tags", () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom("bgsound", "embed", "object"), { minLength: 0, maxLength: 8 }),
      (tagTypes) => {
        const tags = tagTypes
          .map((t) => {
            if (t === "bgsound") return `<bgsound src="music.mid">`;
            if (t === "embed") return `<embed src="music.mid">`;
            return `<object data="music.mid"></object>`;
          })
          .join("\n");
        const { autopsy } = resurrectHtml(`<html><head></head><body>${tags}</body></html>`, {
          base: BASE,
          ts: TS,
        });
        assert.ok(
          autopsy.midiRestored <= autopsy.midi,
          `midiRestored (${autopsy.midiRestored}) > midi (${autopsy.midi})`,
        );
      },
    ),
  );
});
