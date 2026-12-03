// Tests for lib/badge.ts. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { BADGE_COLORS, badgeFor, escapeXml, isDead, renderBadge, tally, textWidth } from "./badge.ts";

test("textWidth sums per-character widths", () => {
  assert.equal(textWidth(""), 0);
  assert.ok(Math.abs(textWidth("links") - (3.02 + 3.02 + 6.96 + 6.51 + 5.73)) < 1e-9);
  assert.ok(textWidth("W") > textWidth("i"));
});

test("property: textWidth is additive and positive", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }), (a, b) => {
      assert.ok(Math.abs(textWidth(a + b) - (textWidth(a) + textWidth(b))) < 1e-6);
      if (a.length) assert.ok(textWidth(a) > 0);
    }),
  );
});

test("escapeXml escapes the five specials", () => {
  assert.equal(escapeXml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;");
});

test("renderBadge produces a titled, accessible SVG sized to its text", () => {
  const svg = renderBadge({ label: "links", message: "3 dead", color: BADGE_COLORS.dead });
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  assert.match(svg, /<title>links: 3 dead<\/title>/);
  assert.match(svg, /aria-label="links: 3 dead"/);
  assert.match(svg, /fill="#e5322d"/);
  const width = Number(svg.match(/width="(\d+)"/)![1]);
  const expected = Math.round(textWidth("links") + 10) + Math.round(textWidth("3 dead") + 10);
  assert.equal(width, expected);
});

test("renderBadge wraps in a link when given one and escapes it", () => {
  const svg = renderBadge({ label: "links", message: "0 dead", color: BADGE_COLORS.alive, link: "https://x.com/?a=1&b=2" });
  assert.match(svg, /<a target="_blank" href="https:\/\/x.com\/\?a=1&amp;b=2">/);
});

test("property: renderBadge never leaks raw markup from its inputs", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 30 }), fc.string({ maxLength: 30 }), (label, message) => {
      const svg = renderBadge({ label, message, color: "#4c1" });
      const text = svg.replace(/<[^>]*>/g, "");
      assert.ok(!text.includes("<") && !text.includes(">"));
    }),
  );
});

test("isDead follows the healer: http-error, dns, refused only", () => {
  assert.equal(isDead({ alive: false, cause: "http-error" }), true);
  assert.equal(isDead({ alive: false, cause: "dns" }), true);
  assert.equal(isDead({ alive: false, cause: "refused" }), true);
  assert.equal(isDead({ alive: false, cause: "timeout" }), false);
  assert.equal(isDead({ alive: false, cause: "unknown" }), false);
  assert.equal(isDead({ alive: true, cause: "guarded" }), false);
  assert.equal(isDead({ alive: true, cause: "ok" }), false);
});

test("tally counts unchecked links as unconfirmed, never dead", () => {
  const t = tally([
    { alive: true, cause: "ok" },
    { alive: false, cause: "dns" },
    { alive: false, cause: "timeout" },
    { alive: true, cause: "guarded" },
    null,
  ]);
  assert.deepEqual(t, { total: 5, checked: 4, dead: 1, unconfirmed: 2 });
});

test("badgeFor picks message and colour", () => {
  assert.deepEqual(badgeFor(null), { message: "unknown", color: BADGE_COLORS.unknown });
  assert.deepEqual(badgeFor({ total: 0, checked: 0, dead: 0, unconfirmed: 0 }).color, BADGE_COLORS.unknown);
  assert.deepEqual(badgeFor({ total: 4, checked: 4, dead: 0, unconfirmed: 0 }), { message: "0 dead", color: BADGE_COLORS.alive });
  assert.deepEqual(badgeFor({ total: 4, checked: 4, dead: 3, unconfirmed: 0 }), { message: "3 dead", color: BADGE_COLORS.dead });
  assert.deepEqual(badgeFor({ total: 4, checked: 0, dead: 0, unconfirmed: 4 }).message, "unknown");
});

test("property: dead count never exceeds checked, and checked + unchecked = total", () => {
  const cause = fc.constantFrom("ok", "guarded", "http-error", "dns", "timeout", "refused", "unknown") as fc.Arbitrary<
    "ok" | "guarded" | "http-error" | "dns" | "timeout" | "refused" | "unknown"
  >;
  const result = fc.option(fc.record({ alive: fc.boolean(), cause }), { nil: null });
  fc.assert(
    fc.property(fc.array(result, { maxLength: 50 }), (rs) => {
      const t = tally(rs);
      assert.ok(t.dead <= t.checked);
      assert.equal(t.checked + rs.filter((r) => r === null).length, t.total);
    }),
  );
});
