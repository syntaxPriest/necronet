// Tests for lib/heal.ts link-extraction. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import * as cheerio from "cheerio";
import { extractLinks, getRegistrableDomain, linkRank } from "./heal.ts";

const BASE = "https://example.com/page/";
// A base on a different host, so links back to example.com are outbound from this base.
const BASE_OTHER = "https://other-site.org/page/";
const segment = fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/);

// ---------------------------------------------------------------------------
// Outbound filtering (default behaviour)
// ---------------------------------------------------------------------------

test("outbound links (different host) are returned", () => {
  const html = `<a href="https://external.com/page">link</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, ["https://external.com/page"]);
});

test("same-host links are excluded by default", () => {
  const html = `<a href="https://example.com/about">about</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, []);
});

test("relative links resolve to same host and are excluded by default", () => {
  const html = `<a href="../about.html">about</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, []);
});

test("root-relative links resolve to same host and are excluded by default", () => {
  const html = `<a href="/contact">contact</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, []);
});

test("www. prefix is normalised: www.example.com treated as same host as example.com", () => {
  const html = `<a href="https://www.example.com/page">link</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, []);
});

test("www. normalisation works in both directions: base is www., link is bare", () => {
  const html = `<a href="https://example.com/page">link</a>`;
  const links = extractLinks(html, "https://www.example.com/article");
  assert.deepEqual(links, []);
});

test("property: any relative path resolves to same host and is excluded", () => {
  fc.assert(
    fc.property(segment, segment, (a, b) => {
      const html = `<a href="${a}/${b}.html">x</a>`;
      const links = extractLinks(html, BASE);
      assert.equal(links.length, 0);
    }),
  );
});

// ---------------------------------------------------------------------------
// includeSameSite option re-includes same-host links
// ---------------------------------------------------------------------------

test("includeSameSite: same-host absolute link is included when option is true", () => {
  const html = `<a href="https://example.com/about">about</a>`;
  const links = extractLinks(html, BASE, { includeSameSite: true });
  assert.deepEqual(links, ["https://example.com/about"]);
});

test("includeSameSite: relative link is included when option is true", () => {
  const html = `<a href="../about.html">about</a>`;
  const links = extractLinks(html, BASE, { includeSameSite: true });
  assert.deepEqual(links, ["https://example.com/about.html"]);
});

test("includeSameSite: root-relative link is included when option is true", () => {
  const html = `<a href="/contact">contact</a>`;
  const links = extractLinks(html, BASE, { includeSameSite: true });
  assert.deepEqual(links, ["https://example.com/contact"]);
});

test("includeSameSite: cap still respected alongside same-site links", () => {
  const links = Array.from(
    { length: 20 },
    (_, i) => `<a href="/page-${i}">x</a>`,
  ).join("");
  const result = extractLinks(`<html><body>${links}</body></html>`, BASE, {
    includeSameSite: true,
    cap: 5,
  });
  assert.equal(result.length, 5);
});

test("includeSameSite: property: any relative path resolves and is included", () => {
  fc.assert(
    fc.property(segment, segment, (a, b) => {
      const html = `<a href="${a}/${b}.html">x</a>`;
      const links = extractLinks(html, BASE, { includeSameSite: true });
      assert.equal(links.length, 1);
      assert.ok(links[0].startsWith("https://example.com/"));
    }),
  );
});

// ---------------------------------------------------------------------------
// Archive hosts skipped (regardless of includeSameSite)
// ---------------------------------------------------------------------------

test("web.archive.org links are skipped", () => {
  const html = `<a href="https://web.archive.org/web/2010/https://example.com/">link</a>`;
  assert.deepEqual(extractLinks(html, BASE_OTHER), []);
});

test("archive.org links are skipped", () => {
  const html = `<a href="https://archive.org/details/something">link</a>`;
  assert.deepEqual(extractLinks(html, BASE_OTHER), []);
});

test("archive.today links are skipped", () => {
  const html = `<a href="https://archive.today/abc123">link</a>`;
  assert.deepEqual(extractLinks(html, BASE_OTHER), []);
});

test("archive.ph links are skipped", () => {
  const html = `<a href="https://archive.ph/abc123">link</a>`;
  assert.deepEqual(extractLinks(html, BASE_OTHER), []);
});

test("archive.is links are skipped", () => {
  const html = `<a href="https://archive.is/abc123">link</a>`;
  assert.deepEqual(extractLinks(html, BASE_OTHER), []);
});

test("archive hosts skipped even when includeSameSite is true", () => {
  // archive.org is a different host than example.com; it should still be skipped.
  const html = `<a href="https://archive.org/details/something">link</a>`;
  assert.deepEqual(extractLinks(html, BASE, { includeSameSite: true }), []);
});

// ---------------------------------------------------------------------------
// Absolute outbound links
// ---------------------------------------------------------------------------

test("absolute http links are returned (fragment stripped)", () => {
  const html = `<a href="https://other.com/page#section">link</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, ["https://other.com/page"]);
});

test("absolute https links are returned", () => {
  const html = `<a href="https://docs.example.org/guide">link</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, ["https://docs.example.org/guide"]);
});

// ---------------------------------------------------------------------------
// Duplicates removed
// ---------------------------------------------------------------------------

test("duplicate URLs (after resolution) appear only once", () => {
  const html = `
    <a href="https://other.com/page">first</a>
    <a href="https://other.com/page">second</a>
    <a href="https://other.com/page#section">with fragment</a>
  `;
  const links = extractLinks(html, BASE);
  assert.equal(links.length, 1);
  assert.equal(links[0], "https://other.com/page");
});

test("property: duplicate outbound links produce a single entry", () => {
  fc.assert(
    fc.property(segment, (p) => {
      const url = `https://dup.external.com/${p}`;
      const html = `<a href="${url}">a</a><a href="${url}">b</a><a href="${url}">c</a>`;
      const links = extractLinks(html, BASE);
      assert.equal(links.length, 1);
      assert.equal(links[0], url);
    }),
  );
});

// ---------------------------------------------------------------------------
// Skip mailto / javascript / # and other non-http
// ---------------------------------------------------------------------------

test("mailto: links are skipped", () => {
  const html = `<a href="mailto:me@example.com">mail</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("javascript: links are skipped", () => {
  const html = `<a href="javascript:void(0)">js</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("data: links are skipped", () => {
  const html = `<a href="data:text/plain,hello">data</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("ftp: links are skipped", () => {
  const html = `<a href="ftp://files.example.com/pub">ftp</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("bare # anchor (same page) is skipped", () => {
  const html = `<a href="#">top</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("fragment-only links that resolve to the base page are skipped", () => {
  const html = `<a href="#section-2">skip me</a>`;
  assert.deepEqual(extractLinks(html, BASE), []);
});

test("links to other pages with fragments are kept (fragment stripped)", () => {
  const html = `<a href="https://other.com/article#refs">link</a>`;
  const links = extractLinks(html, BASE);
  assert.deepEqual(links, ["https://other.com/article"]);
});

// ---------------------------------------------------------------------------
// Cap respected
// ---------------------------------------------------------------------------

test("result is capped at the specified numeric limit", () => {
  const links = Array.from(
    { length: 100 },
    (_, i) => `<a href="https://site${i}.com/">x</a>`,
  ).join("");
  const result = extractLinks(`<html><body>${links}</body></html>`, BASE, 10);
  assert.equal(result.length, 10);
});

test("result is capped when cap provided in options object", () => {
  const links = Array.from(
    { length: 100 },
    (_, i) => `<a href="https://site${i}.com/">x</a>`,
  ).join("");
  const result = extractLinks(`<html><body>${links}</body></html>`, BASE, { cap: 10 });
  assert.equal(result.length, 10);
});

test("default cap is 60", () => {
  const links = Array.from(
    { length: 80 },
    (_, i) => `<a href="https://site${i}.com/">x</a>`,
  ).join("");
  const result = extractLinks(`<html><body>${links}</body></html>`, BASE);
  assert.equal(result.length, 60);
});

test("cap of 0 returns empty array", () => {
  const html = `<a href="https://other.com/">link</a>`;
  assert.deepEqual(extractLinks(html, BASE, 0), []);
});

// ---------------------------------------------------------------------------
// Mixed content
// ---------------------------------------------------------------------------

test("mixed links: only outbound http/https links survive", () => {
  const html = `
    <a href="https://good.com/">good outbound</a>
    <a href="mailto:x@x.com">mail</a>
    <a href="javascript:x">js</a>
    <a href="/relative">same-site relative — excluded</a>
    <a href="#">anchor</a>
    <a href="https://also-good.com/page">another outbound</a>
    <a href="https://example.com/internal">same-site — excluded</a>
    <a href="https://web.archive.org/web/2010/https://example.com/">archive — excluded</a>
  `;
  const result = extractLinks(html, BASE);
  assert.deepEqual(result, ["https://good.com/", "https://also-good.com/page"]);
});

test("empty HTML returns empty array", () => {
  assert.deepEqual(extractLinks("", BASE), []);
});

test("HTML with no <a> tags returns empty array", () => {
  assert.deepEqual(
    extractLinks("<html><body><p>No links here.</p></body></html>", BASE),
    [],
  );
});

// ---------------------------------------------------------------------------
// getRegistrableDomain — registrable domain heuristic
// ---------------------------------------------------------------------------

test("getRegistrableDomain: simple two-label hostname stays as-is", () => {
  assert.equal(getRegistrableDomain("example.com"), "example.com");
});

test("getRegistrableDomain: subdomain stripped to two labels", () => {
  assert.equal(getRegistrableDomain("sub.example.com"), "example.com");
});

test("getRegistrableDomain: en.wikipedia.org → wikipedia.org", () => {
  assert.equal(getRegistrableDomain("en.wikipedia.org"), "wikipedia.org");
});

test("getRegistrableDomain: fr.wikipedia.org → wikipedia.org (same as en.)", () => {
  assert.equal(getRegistrableDomain("fr.wikipedia.org"), "wikipedia.org");
});

test("getRegistrableDomain: de.wikipedia.org → wikipedia.org", () => {
  assert.equal(getRegistrableDomain("de.wikipedia.org"), "wikipedia.org");
});

test("getRegistrableDomain: donate.wikimedia.org → wikimedia.org", () => {
  assert.equal(getRegistrableDomain("donate.wikimedia.org"), "wikimedia.org");
});

test("getRegistrableDomain: example.co.uk uses three-label rule", () => {
  assert.equal(getRegistrableDomain("example.co.uk"), "example.co.uk");
});

test("getRegistrableDomain: www.example.co.uk → example.co.uk", () => {
  assert.equal(getRegistrableDomain("www.example.co.uk"), "example.co.uk");
});

test("getRegistrableDomain: example.com.ng uses three-label rule", () => {
  assert.equal(getRegistrableDomain("example.com.ng"), "example.com.ng");
});

test("getRegistrableDomain: sub.example.com.ng → example.com.ng", () => {
  assert.equal(getRegistrableDomain("sub.example.com.ng"), "example.com.ng");
});

test("getRegistrableDomain: example.ac.uk uses three-label rule", () => {
  assert.equal(getRegistrableDomain("example.ac.uk"), "example.ac.uk");
});

test("getRegistrableDomain: example.gov.uk uses three-label rule", () => {
  assert.equal(getRegistrableDomain("example.gov.uk"), "example.gov.uk");
});

test("getRegistrableDomain: example.net.au uses three-label rule", () => {
  // 'net' is in COMMON_SLD_SUFFIXES and 'au' is a 2-letter TLD, so three-label rule applies.
  assert.equal(getRegistrableDomain("example.net.au"), "example.net.au");
});

test("getRegistrableDomain: single label (localhost) returned unchanged", () => {
  assert.equal(getRegistrableDomain("localhost"), "localhost");
});

test("getRegistrableDomain: uppercase normalised", () => {
  assert.equal(getRegistrableDomain("EN.WIKIPEDIA.ORG"), "wikipedia.org");
});

test("property: getRegistrableDomain always returns a string with no leading dot", () => {
  fc.assert(
    fc.property(
      fc.array(fc.stringMatching(/^[a-z0-9-]{1,10}$/), { minLength: 1, maxLength: 5 }),
      (labels) => {
        const hostname = labels.join(".");
        const result = getRegistrableDomain(hostname);
        assert.equal(typeof result, "string");
        assert.ok(!result.startsWith("."));
        assert.ok(result.length > 0);
      },
    ),
  );
});

// ---------------------------------------------------------------------------
// Registrable-domain same-site filtering in extractLinks
// ---------------------------------------------------------------------------

test("language subdomains of wikipedia.org treated as same site as en.wikipedia.org base", () => {
  const base = "https://en.wikipedia.org/wiki/Space_Jam_(film)";
  // fr, de, es are all wikipedia.org — should be excluded
  const html = `
    <a href="https://fr.wikipedia.org/wiki/Space_Jam">fr</a>
    <a href="https://de.wikipedia.org/wiki/Space_Jam">de</a>
    <a href="https://apnews.com/article/space-jam">apnews</a>
  `;
  const links = extractLinks(html, base);
  // fr and de are same registrable domain (wikipedia.org), only apnews survives
  assert.deepEqual(links, ["https://apnews.com/article/space-jam"]);
});

test("donate.wikimedia.org and commons.wikimedia.org excluded when base is wikimedia.org", () => {
  const base = "https://www.wikimedia.org/page";
  const html = `
    <a href="https://donate.wikimedia.org/give">donate</a>
    <a href="https://commons.wikimedia.org/wiki/Main_Page">commons</a>
    <a href="https://apnews.com/article">apnews</a>
  `;
  const links = extractLinks(html, base);
  assert.deepEqual(links, ["https://apnews.com/article"]);
});

test("wikidata.org and wikiquote.org are different registrable domains from wikipedia.org", () => {
  const base = "https://en.wikipedia.org/wiki/Test";
  const html = `
    <a href="https://www.wikidata.org/wiki/Q123">wikidata</a>
    <a href="https://en.wikiquote.org/wiki/Test">wikiquote</a>
  `;
  // wikidata.org and wikiquote.org differ from wikipedia.org — both outbound
  const links = extractLinks(html, base);
  assert.deepEqual(links, [
    "https://www.wikidata.org/wiki/Q123",
    "https://en.wikiquote.org/wiki/Test",
  ]);
});

test(".co.uk registrable domain: sub.bbfc.co.uk same site as bbfc.co.uk base", () => {
  const base = "https://bbfc.co.uk/releases/space-jam";
  const html = `
    <a href="https://sub.bbfc.co.uk/other">sub</a>
    <a href="https://apnews.com/article">apnews</a>
  `;
  const links = extractLinks(html, base);
  assert.deepEqual(links, ["https://apnews.com/article"]);
});

test(".com.ng registrable domain: two subdomains of example.com.ng are same site", () => {
  const base = "https://www.example.com.ng/page";
  const html = `
    <a href="https://blog.example.com.ng/post">blog subdomain</a>
    <a href="https://other.com/page">outbound</a>
  `;
  const links = extractLinks(html, base);
  assert.deepEqual(links, ["https://other.com/page"]);
});

// ---------------------------------------------------------------------------
// linkRank — ranking function
// ---------------------------------------------------------------------------

test("linkRank: plain link (no special ancestor) gets rank 1", () => {
  const $ = cheerio.load(`<div><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 1);
});

test("linkRank: link inside <cite> gets rank 0", () => {
  const $ = cheerio.load(`<cite><a href="https://x.com">x</a></cite>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside .reference gets rank 0", () => {
  const $ = cheerio.load(`<span class="reference"><a href="https://x.com">x</a></span>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside .references gets rank 0", () => {
  const $ = cheerio.load(`<div class="references"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside .reflist gets rank 0", () => {
  const $ = cheerio.load(`<div class="reflist"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside <article> gets rank 0", () => {
  const $ = cheerio.load(`<article><a href="https://x.com">x</a></article>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside <main> gets rank 0", () => {
  const $ = cheerio.load(`<main><a href="https://x.com">x</a></main>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside [role=main] gets rank 0", () => {
  const $ = cheerio.load(`<div role="main"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside #content gets rank 0", () => {
  const $ = cheerio.load(`<div id="content"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside #mw-content-text gets rank 0", () => {
  const $ = cheerio.load(`<div id="mw-content-text"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside .post gets rank 0", () => {
  const $ = cheerio.load(`<div class="post"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside .entry-content gets rank 0", () => {
  const $ = cheerio.load(`<div class="entry-content"><a href="https://x.com">x</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

test("linkRank: link inside <nav> gets rank 2", () => {
  const $ = cheerio.load(`<nav><a href="https://x.com">x</a></nav>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link inside <header> gets rank 2", () => {
  const $ = cheerio.load(`<header><a href="https://x.com">x</a></header>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link inside <footer> gets rank 2", () => {
  const $ = cheerio.load(`<footer><a href="https://x.com">x</a></footer>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link inside <aside> gets rank 2", () => {
  const $ = cheerio.load(`<aside><a href="https://x.com">x</a></aside>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link with hreflang attribute gets rank 2", () => {
  const $ = cheerio.load(`<div><a href="https://fr.x.com" hreflang="fr">fr</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link inside .interlanguage-link gets rank 2", () => {
  const $ = cheerio.load(`<li class="interlanguage-link"><a href="https://fr.x.com">fr</a></li>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: link inside #p-lang gets rank 2", () => {
  const $ = cheerio.load(`<div id="p-lang"><a href="https://fr.x.com">fr</a></div>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 2);
});

test("linkRank: cite inside nav — high priority (rank 0) beats low priority (rank 2)", () => {
  // cite is a high-priority container even if it lives inside nav
  const $ = cheerio.load(`<nav><cite><a href="https://x.com">x</a></cite></nav>`);
  const el = $("a").get(0)!;
  assert.equal(linkRank(el, $), 0);
});

// ---------------------------------------------------------------------------
// extractLinks: ranking determines order and cap selection
// ---------------------------------------------------------------------------

test("citation link ranked before nav link even when nav link appears first in document", () => {
  // nav link comes first in the DOM; citation link comes second
  const html = `
    <nav><a href="https://nav-site.com/">nav</a></nav>
    <div class="references"><a href="https://apnews.com/article">citation</a></div>
  `;
  const links = extractLinks(html, BASE, { cap: 2 });
  // citation (rank 0) should come before nav (rank 2)
  assert.equal(links[0], "https://apnews.com/article");
  assert.equal(links[1], "https://nav-site.com/");
});

test("hreflang links ranked last: cap drops them before default-rank links", () => {
  // 3 hreflang links, 2 default links; cap=2 → only the default links survive
  const html = `
    <a href="https://fr.other.com/" hreflang="fr">fr</a>
    <a href="https://de.other.com/" hreflang="de">de</a>
    <a href="https://es.other.com/" hreflang="es">es</a>
    <div><a href="https://apnews.com/">apnews</a></div>
    <div><a href="https://bbfc.co.uk/">bbfc</a></div>
  `;
  const links = extractLinks(html, BASE, { cap: 2 });
  assert.equal(links.length, 2);
  assert.ok(links.includes("https://apnews.com/"));
  assert.ok(links.includes("https://bbfc.co.uk/"));
  assert.ok(!links.includes("https://fr.other.com/"));
});

test("rank 0 links fill the cap before rank 2 links", () => {
  // 2 citation links and 2 nav links, cap=2 → only citations
  const html = `
    <nav><a href="https://nav1.com/">n1</a></nav>
    <nav><a href="https://nav2.com/">n2</a></nav>
    <div class="references">
      <a href="https://cite1.com/">c1</a>
      <a href="https://cite2.com/">c2</a>
    </div>
  `;
  const links = extractLinks(html, BASE, { cap: 2 });
  assert.deepEqual(links, ["https://cite1.com/", "https://cite2.com/"]);
});

test("document order preserved within same rank", () => {
  // Three default-rank (rank 1) outbound links in a plain div
  const html = `
    <div>
      <a href="https://first.com/">1</a>
      <a href="https://second.com/">2</a>
      <a href="https://third.com/">3</a>
    </div>
  `;
  const links = extractLinks(html, BASE, { cap: 3 });
  assert.deepEqual(links, [
    "https://first.com/",
    "https://second.com/",
    "https://third.com/",
  ]);
});

test("full Wikipedia-like scenario: language subdomains excluded, citations ranked first", () => {
  const base = "https://en.wikipedia.org/wiki/Space_Jam_(film)";
  const html = `
    <nav>
      <li class="interlanguage-link"><a href="https://fr.wikipedia.org/wiki/Space_Jam" hreflang="fr">fr</a></li>
      <li class="interlanguage-link"><a href="https://de.wikipedia.org/wiki/Space_Jam" hreflang="de">de</a></li>
    </nav>
    <nav><a href="https://donate.wikimedia.org/give">donate</a></nav>
    <div id="mw-content-text">
      <div class="references">
        <a href="https://apnews.com/article/space-jam">AP News citation</a>
        <a href="https://bbfc.co.uk/releases/space-jam">BBFC citation</a>
      </div>
      <a href="https://www.wikidata.org/wiki/Q123">Wikidata body link</a>
    </div>
    <footer><a href="https://wikimediafoundation.org/">WMF footer</a></footer>
  `;
  // With cap=3: fr/de excluded (same registrable domain + hreflang),
  // donate.wikimedia.org is different registrable domain but nav → rank 2,
  // apnews/bbfc are rank 0, wikidata body link is rank 0, WMF footer is rank 2.
  const links = extractLinks(html, base, { cap: 3 });
  // Rank 0 items first: apnews, bbfc, wikidata (all inside #mw-content-text)
  assert.equal(links[0], "https://apnews.com/article/space-jam");
  assert.equal(links[1], "https://bbfc.co.uk/releases/space-jam");
  assert.equal(links[2], "https://www.wikidata.org/wiki/Q123");
});

test("property: ranked output never exceeds cap", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 20 }),
      fc.integer({ min: 0, max: 30 }),
      (cap, n) => {
        const links = Array.from(
          { length: n },
          (_, i) => `<a href="https://site${i}.com/">x</a>`,
        ).join("");
        const result = extractLinks(`<html><body>${links}</body></html>`, BASE, { cap });
        assert.ok(result.length <= cap);
      },
    ),
  );
});

test("property: all returned URLs are unique", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 20 }), (n) => {
      const links = Array.from(
        { length: n },
        (_, i) => `<a href="https://unique${i}.com/">x</a>`,
      ).join("");
      const result = extractLinks(`<html><body>${links}</body></html>`, BASE);
      assert.equal(result.length, new Set(result).size);
    }),
  );
});
