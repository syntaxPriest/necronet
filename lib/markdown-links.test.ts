// Tests for lib/markdown-links.ts. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { extractMarkdownLinks, stripCode } from "./markdown-links.ts";

const segment = fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/);
const host = fc.tuple(segment, fc.constantFrom("com", "org", "net", "io")).map(([a, b]) => `${a.toLowerCase()}.${b}`);
const httpUrl = fc
  .tuple(fc.constantFrom("http", "https"), host, fc.array(segment, { maxLength: 3 }))
  .map(([s, h, path]) => new URL(`${s}://${h}/${path.join("/")}`).toString());

// ---------------------------------------------------------------------------
// Link forms
// ---------------------------------------------------------------------------

test("inline links", () => {
  assert.deepEqual(extractMarkdownLinks("See [the docs](https://docs.example.com/start)."), [
    "https://docs.example.com/start",
  ]);
});

test("inline links with a title", () => {
  assert.deepEqual(extractMarkdownLinks('[x](https://a.com/p "A title")'), ["https://a.com/p"]);
});

test("inline links with balanced parentheses in the URL", () => {
  assert.deepEqual(extractMarkdownLinks("[film](https://en.wikipedia.org/wiki/Space_Jam_(film))"), [
    "https://en.wikipedia.org/wiki/Space_Jam_(film)",
  ]);
});

test("angle-bracket destinations", () => {
  assert.deepEqual(extractMarkdownLinks("[x](<https://a.com/with space>)"), ["https://a.com/with%20space"]);
});

test("images, and badges wrapped in links", () => {
  const md = "[![build](https://img.shields.io/badge/x-y-green)](https://ci.example.com/run)";
  assert.deepEqual(extractMarkdownLinks(md), ["https://img.shields.io/badge/x-y-green", "https://ci.example.com/run"]);
});

test("autolinks", () => {
  assert.deepEqual(extractMarkdownLinks("Mail us at <https://contact.example.org/form>"), [
    "https://contact.example.org/form",
  ]);
});

test("reference definitions", () => {
  const md = "Read [the spec][spec].\n\n[spec]: https://spec.example.com/v1 \"Spec\"";
  assert.deepEqual(extractMarkdownLinks(md), ["https://spec.example.com/v1"]);
});

test("raw HTML anchors and images", () => {
  const md = '<p align="center"><a href="https://site.example.com"><img src="https://cdn.example.net/logo.png"></a></p>';
  assert.deepEqual(extractMarkdownLinks(md), ["https://site.example.com/", "https://cdn.example.net/logo.png"]);
});

test("bare URLs drop trailing punctuation and unbalanced brackets", () => {
  const md = "Go to https://a.com/x. Or (see https://b.com/y) or https://c.com/z, then stop!";
  assert.deepEqual(extractMarkdownLinks(md), ["https://a.com/x", "https://b.com/y", "https://c.com/z"]);
});

test("bare URLs keep balanced parentheses", () => {
  assert.deepEqual(extractMarkdownLinks("https://en.wikipedia.org/wiki/Foo_(bar)"), [
    "https://en.wikipedia.org/wiki/Foo_(bar)",
  ]);
});

test("a URL used as its own link text is counted once", () => {
  assert.deepEqual(extractMarkdownLinks("[https://a.com/p](https://a.com/p)"), ["https://a.com/p"]);
});

// ---------------------------------------------------------------------------
// Things to skip
// ---------------------------------------------------------------------------

test("fenced code blocks are skipped (backticks and tildes)", () => {
  const md = [
    "Before https://keep.com/1",
    "```bash",
    "curl https://skip.com/1",
    "```",
    "~~~",
    "[x](https://skip.com/2)",
    "~~~",
    "After https://keep.com/2",
  ].join("\n");
  assert.deepEqual(extractMarkdownLinks(md), ["https://keep.com/1", "https://keep.com/2"]);
});

test("a longer closing fence is required for a longer opening fence", () => {
  const md = "````\n```\nhttps://skip.com/inner\n```\n````\nhttps://keep.com/";
  assert.deepEqual(extractMarkdownLinks(md), ["https://keep.com/"]);
});

test("inline code spans are skipped", () => {
  assert.deepEqual(extractMarkdownLinks("Run `curl https://skip.com/x` then visit https://keep.com/y"), [
    "https://keep.com/y",
  ]);
});

test("relative links, mailto and other schemes are skipped", () => {
  const md = "[docs](./docs/README.md) [mail](mailto:a@b.com) [ftp](ftp://x.com/f) [top](#top)";
  assert.deepEqual(extractMarkdownLinks(md), []);
});

test("archive hosts are skipped", () => {
  const md = "[a](https://web.archive.org/web/2001/http://x.com) [b](https://archive.ph/abc) [c](https://ok.com)";
  assert.deepEqual(extractMarkdownLinks(md), ["https://ok.com/"]);
});

test("skipHosts drops the page's own host, www-insensitive", () => {
  const md = "[a](https://github.com/o/r/issues) [b](https://www.github.com/x) [c](https://gist.github.com/1)";
  assert.deepEqual(extractMarkdownLinks(md, { skipHosts: ["github.com"] }), ["https://gist.github.com/1"]);
});

test("fragments are stripped and duplicates removed", () => {
  const md = "[a](https://a.com/p#one) [b](https://a.com/p#two) https://a.com/p";
  assert.deepEqual(extractMarkdownLinks(md), ["https://a.com/p"]);
});

test("stripCode leaves non-code lines alone", () => {
  assert.equal(stripCode("line one\nline two"), "line one\nline two");
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

test("property: every inline link in prose is found, in order", () => {
  fc.assert(
    fc.property(fc.uniqueArray(httpUrl, { minLength: 1, maxLength: 8 }), (urls) => {
      const md = urls.map((u, i) => `Item ${i}: [link ${i}](${u}) and more text.`).join("\n\n");
      assert.deepEqual(extractMarkdownLinks(md), urls);
    }),
  );
});

test("property: nothing inside a fenced block is ever returned", () => {
  fc.assert(
    fc.property(fc.array(httpUrl, { minLength: 1, maxLength: 6 }), (urls) => {
      const md = "```\n" + urls.map((u) => `[x](${u}) ${u}`).join("\n") + "\n```\n";
      assert.deepEqual(extractMarkdownLinks(md), []);
    }),
  );
});

test("property: output respects the cap, is unique, and is absolute http(s)", () => {
  fc.assert(
    fc.property(fc.array(httpUrl, { maxLength: 30 }), fc.integer({ min: 0, max: 20 }), (urls, cap) => {
      const md = urls.map((u) => `- ${u}`).join("\n");
      const out = extractMarkdownLinks(md, { cap });
      assert.ok(out.length <= cap);
      assert.equal(new Set(out).size, out.length);
      for (const u of out) assert.match(u, /^https?:\/\//);
    }),
  );
});

test("property: arbitrary text never throws", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 400 }), (s) => {
      extractMarkdownLinks(s);
    }),
  );
});
