/**
 * links.test.ts — Property-based tests for HTML link extraction.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { extractHtmlLinks, isIgnoredHost } from "./links.ts";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generates http or https URLs with arbitrary paths. */
const httpUrl = fc.oneof(
  fc.webUrl({ validSchemes: ["http"] }),
  fc.webUrl({ validSchemes: ["https"] })
);

/** Generates a private IPv4 address (10.*, 192.168.*, 172.16-31.*, 127.*). */
const privateIPv4 = fc.oneof(
  fc.tuple(fc.constant(10), fc.nat(255), fc.nat(255), fc.nat(255)),
  fc.tuple(fc.constant(192), fc.constant(168), fc.nat(255), fc.nat(255)),
  fc.tuple(fc.constant(172), fc.integer({ min: 16, max: 31 }), fc.nat(255), fc.nat(255)),
  fc.tuple(fc.constant(127), fc.nat(255), fc.nat(255), fc.nat(255))
).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`);

/** Generates a public hostname (not in .local, .test, .example, or example.com/org/net). */
const publicHostname = fc
  .domain()
  .filter((h) => {
    const lh = h.toLowerCase();
    if (lh === "localhost") return false;
    if (lh.endsWith(".local")) return false;
    if (lh.endsWith(".test")) return false;
    if (lh.endsWith(".example")) return false;
    if (lh === "example.com" || lh === "example.org" || lh === "example.net")
      return false;
    return true;
  });

// ---------------------------------------------------------------------------
// Property 1: Every URL returned by extractHtmlLinks appears in the HTML source.
// ---------------------------------------------------------------------------

test("property: every extracted URL appears in the HTML source", () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.constant("a"), fc.constant("href"), httpUrl), {
        minLength: 1,
        maxLength: 10,
      }),
      (linkData) => {
        // Build HTML with anchor tags
        const html = linkData
          .map(([tag, attr, url]) => `<${tag} ${attr}="${url}">link</${tag}>`)
          .join("\n");
        const results = extractHtmlLinks(html, { base: "http://base.test" });
        // Every result.url must appear as an attribute value in the HTML
        for (const { url } of results) {
          const found =
            html.includes(`"${url}"`) ||
            html.includes(`'${url}'`) ||
            html.includes(`=${url} `) ||
            html.includes(`=${url}>`);
          assert.ok(
            found,
            `Extracted URL ${url} not found as an attribute in HTML`
          );
        }
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 2: isIgnoredHost returns true for all private IPv4 addresses.
// ---------------------------------------------------------------------------

test("property: isIgnoredHost is true for private IPv4", () => {
  fc.assert(
    fc.property(privateIPv4, (ip) => {
      const url = `http://${ip}/path`;
      assert.ok(
        isIgnoredHost(url),
        `Expected isIgnoredHost(http://${ip}/path) to be true`
      );
    }),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// Property 3: isIgnoredHost returns false for arbitrary public hostnames.
// ---------------------------------------------------------------------------

test("property: isIgnoredHost is false for public hostnames", () => {
  fc.assert(
    fc.property(publicHostname, (host) => {
      const url = `https://${host}/path`;
      assert.ok(
        !isIgnoredHost(url),
        `Expected isIgnoredHost(https://${host}/path) to be false`
      );
    }),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 4: No extracted URL has an ignored scheme (javascript:, mailto:, tel:, data:).
// ---------------------------------------------------------------------------

test("property: no extracted URL has an ignored scheme", () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.oneof(
          fc.tuple(fc.constant("a"), fc.constant("href"), httpUrl),
          fc
            .tuple(
              fc.constant("a"),
              fc.constant("href"),
              fc.oneof(
                fc.constant("javascript:alert(1)"),
                fc.constant("mailto:test@example.com"),
                fc.constant("tel:+1234567890"),
                fc.constant("data:text/plain,hello")
              )
            )
            .map(([tag, attr, _]) => [
              tag,
              attr,
              fc.sample(
                fc.oneof(
                  fc.constant("javascript:alert(1)"),
                  fc.constant("mailto:test@example.com"),
                  fc.constant("tel:+1234567890"),
                  fc.constant("data:text/plain,hello")
                ),
                1
              )[0],
            ] as [string, string, string])
        ),
        { minLength: 1, maxLength: 10 }
      ),
      (linkData) => {
        const html = linkData
          .map(([tag, attr, url]) => `<${tag} ${attr}="${url}">link</${tag}>`)
          .join("\n");
        const results = extractHtmlLinks(html, { base: "http://base.test" });
        for (const { url } of results) {
          assert.ok(
            !url.startsWith("javascript:") &&
              !url.startsWith("mailto:") &&
              !url.startsWith("tel:") &&
              !url.startsWith("data:"),
            `Extracted URL ${url} has an ignored scheme`
          );
        }
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 5: Parsing HTML twice yields the same result (idempotency of extraction).
// ---------------------------------------------------------------------------

test("property: extractHtmlLinks is idempotent", () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.constant("a"), fc.constant("href"), httpUrl), {
        minLength: 1,
        maxLength: 10,
      }),
      (linkData) => {
        const html = linkData
          .map(([tag, attr, url]) => `<${tag} ${attr}="${url}">link</${tag}>`)
          .join("\n");
        const first = extractHtmlLinks(html, { base: "http://base.test" });
        const second = extractHtmlLinks(html, { base: "http://base.test" });
        // Both runs should produce identical results
        assert.deepStrictEqual(first, second);
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Example-based tests
// ---------------------------------------------------------------------------

test("extractHtmlLinks extracts anchor href", () => {
  const html = `<a href="https://example.com/page">link</a>`;
  const links = extractHtmlLinks(html, { file: "test.html" });
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/page");
  assert.strictEqual(links[0].file, "test.html");
  assert.strictEqual(links[0].kind, "html");
  assert.ok(links[0].line >= 1);
});

test("extractHtmlLinks skips javascript: URLs", () => {
  const html = `<a href="javascript:alert('x')">click</a>`;
  const links = extractHtmlLinks(html, { base: "http://base.test" });
  assert.strictEqual(links.length, 0);
});

// Extractors no longer filter localhost/private IPs/example.com — that is
// the scanner's job (scan.ts calls isIgnoredHost).  The extractor does return
// localhost links so the scanner can count and report them.
test("extractHtmlLinks does NOT filter localhost (scanner's job)", () => {
  const html = `<a href="http://localhost:3000">local</a>`;
  const links = extractHtmlLinks(html, { base: "http://base.test" });
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "http://localhost:3000");
});

test("extractHtmlLinks resolves relative URLs against base", () => {
  const html = `<a href="/relative">link</a>`;
  const links = extractHtmlLinks(html, { base: "http://test.com/page" });
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "http://test.com/relative");
});

test("extractHtmlLinks extracts img src", () => {
  const html = `<img src="https://example.com/image.png" alt="img" />`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/image.png");
});

test("extractHtmlLinks extracts script src", () => {
  const html = `<script src="https://cdn.example.com/lib.js"></script>`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://cdn.example.com/lib.js");
});

test("extractHtmlLinks extracts link href", () => {
  const html = `<link rel="stylesheet" href="https://example.com/style.css" />`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/style.css");
});

test("extractHtmlLinks extracts iframe src", () => {
  const html = `<iframe src="https://example.com/widget"></iframe>`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/widget");
});

test("extractHtmlLinks extracts source src", () => {
  const html = `<source src="https://example.com/video.mp4" />`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/video.mp4");
});

test("extractHtmlLinks extracts first URL from srcset", () => {
  const html = `<source srcset="https://example.com/img.png 2x, https://other.com/img2.png 3x" />`;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/img.png");
});

test("extractHtmlLinks skips archive hosts", () => {
  const html = `
    <a href="https://web.archive.org/web/20200101000000/http://example.com">archived</a>
    <a href="https://archive.org/details/item">item</a>
    <a href="https://archive.today/abcd">snapshot</a>
    <a href="https://archive.ph/xyz">snapshot</a>
  `;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 0);
});

// Extractors do NOT filter private IPs — that is the scanner's job.
test("extractHtmlLinks does NOT filter private IPs (scanner's job)", () => {
  const html = `
    <a href="http://10.0.0.1">ten</a>
    <a href="http://192.168.1.1">oneNineTwo</a>
    <a href="http://172.20.0.1">oneSeven</a>
    <a href="http://127.0.0.1">localhost</a>
  `;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 4);
});

// Extractors do NOT filter .local/.test/.example/example.com — that is the scanner's job.
test("extractHtmlLinks does NOT filter ignored TLDs/domains (scanner's job)", () => {
  const html = `
    <a href="http://host.local">local</a>
    <a href="http://host.test">test</a>
    <a href="http://host.example">example</a>
    <a href="http://example.com">examplecom</a>
    <a href="http://example.org">exampleorg</a>
    <a href="http://example.net">examplenet</a>
  `;
  const links = extractHtmlLinks(html);
  assert.strictEqual(links.length, 6);
});

test("extractHtmlLinks deduplicates by (url, line)", () => {
  const html = `<a href="https://example.com/page">link1</a><a href="https://example.com/page">link2</a>`;
  const links = extractHtmlLinks(html);
  // Both anchors are on the same line (line 1) with the same URL → deduplicated to 1
  assert.strictEqual(links.length, 1);
});

test("extractHtmlLinks extracts same URL on different lines", () => {
  const html = `<a href="https://example.com/page">link1</a>
<a href="https://example.com/page">link2</a>`;
  const links = extractHtmlLinks(html);
  // Same URL on two different lines (line 1 and line 2) → 2 results
  assert.strictEqual(links.length, 2);
});

test("extractHtmlLinks skips bare # anchors", () => {
  const html = `<a href="#">top</a>`;
  const links = extractHtmlLinks(html, { base: "http://base.test" });
  assert.strictEqual(links.length, 0);
});

test("isIgnoredHost with extraPatterns", () => {
  const url = "https://docs.example.com/path";
  const extra = [/docs\.example\.com/];
  assert.ok(isIgnoredHost(url, extra));
});
