/**
 * markdown.test.ts — Property-based tests for Markdown link extraction.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { extractMarkdownLinks } from "./markdown.ts";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generates http or https URLs. */
const httpUrl = fc.oneof(
  fc.webUrl({ validSchemes: ["http"] }),
  fc.webUrl({ validSchemes: ["https"] })
);

/** Generates a Markdown line with an inline link. */
const inlineLink = fc
  .tuple(fc.string(), httpUrl)
  .map(([text, url]) => `[${text.replace(/[\[\]]/g, "")}](${url})`);

/** Generates a Markdown line with an image. */
const imageLink = fc
  .tuple(fc.string(), httpUrl)
  .map(([alt, url]) => `![${alt.replace(/[\[\]]/g, "")}](${url})`);

/** Generates a Markdown line with an angle autolink. */
const angleLink = httpUrl.map((url) => `<${url}>`);

/** Generates a Markdown reference definition. */
const refDef = fc
  .tuple(fc.string(), httpUrl)
  .map(([id, url]) => `[${id.replace(/[\[\]]/g, "")}]: ${url}`);

/** Generates a bare URL in prose. */
const bareUrl = httpUrl;

// ---------------------------------------------------------------------------
// Property 1: Every URL returned appears verbatim in the source Markdown.
// ---------------------------------------------------------------------------

test("property: every extracted URL appears in the Markdown source", () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(inlineLink, imageLink, angleLink, refDef, bareUrl), {
        minLength: 1,
        maxLength: 10,
      }),
      (lines) => {
        const md = lines.join("\n");
        const results = extractMarkdownLinks(md);
        for (const { url } of results) {
          assert.ok(
            md.includes(url),
            `Extracted URL ${url} not found in Markdown`
          );
        }
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 2: No URL extracted from inside a fenced code block (``` or ~~~).
// ---------------------------------------------------------------------------

test("property: no URLs extracted from inside fenced code blocks", () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.constant("```"), fc.constant("~~~")),
      httpUrl,
      (fence, url) => {
        const md = `${fence}\n[link](${url})\n${fence}`;
        const results = extractMarkdownLinks(md);
        // The URL inside the fence should not be extracted
        assert.strictEqual(
          results.length,
          0,
          `Expected no URLs inside ${fence} fence, but got: ${JSON.stringify(
            results
          )}`
        );
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 3: No URL extracted from inside an inline code span.
// ---------------------------------------------------------------------------

test("property: no URLs extracted from inline code spans", () => {
  fc.assert(
    fc.property(httpUrl, (url) => {
      const md = `Check out \`[link](${url})\` in the docs.`;
      const results = extractMarkdownLinks(md);
      assert.strictEqual(
        results.length,
        0,
        `Expected no URLs inside inline code, but got: ${JSON.stringify(
          results
        )}`
      );
    }),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 4: Extracting from a string with no URLs returns an empty array.
// ---------------------------------------------------------------------------

test("property: empty result when no URLs present", () => {
  fc.assert(
    fc.property(
      fc.array(fc.string().filter((s) => !s.includes("http")), {
        minLength: 1,
        maxLength: 10,
      }),
      (lines) => {
        const md = lines.join("\n");
        const results = extractMarkdownLinks(md);
        assert.strictEqual(results.length, 0);
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 5: All returned line numbers are >= 1 and <= number of lines.
// ---------------------------------------------------------------------------

test("property: all line numbers are valid", () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(inlineLink, imageLink, angleLink, refDef, bareUrl), {
        minLength: 1,
        maxLength: 20,
      }),
      (lines) => {
        const md = lines.join("\n");
        const results = extractMarkdownLinks(md);
        const lineCount = md.split("\n").length;
        for (const { line } of results) {
          assert.ok(
            line >= 1 && line <= lineCount,
            `Line number ${line} out of range [1, ${lineCount}]`
          );
        }
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Example-based tests
// ---------------------------------------------------------------------------

test("extractMarkdownLinks extracts inline link", () => {
  const md = `See [this page](https://example.com/page) for details.`;
  const links = extractMarkdownLinks(md, "test.md");
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/page");
  assert.strictEqual(links[0].file, "test.md");
  assert.strictEqual(links[0].kind, "markdown");
  assert.strictEqual(links[0].line, 1);
});

test("extractMarkdownLinks extracts image", () => {
  const md = `![alt text](https://example.com/image.png)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/image.png");
});

test("extractMarkdownLinks extracts angle autolink", () => {
  const md = `Visit <https://example.com> for more.`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com");
});

test("extractMarkdownLinks extracts reference definition", () => {
  const md = `[id]: https://example.com/ref "Title"`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/ref");
});

test("extractMarkdownLinks extracts reference definition with angle brackets", () => {
  const md = `[id]: <https://example.com/ref> "Title"`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/ref");
});

test("extractMarkdownLinks extracts bare URL", () => {
  const md = `Check out https://example.com/page for info.`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/page");
});

test("extractMarkdownLinks strips trailing punctuation from bare URL", () => {
  const md = `Visit https://example.com/page, then continue.`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/page");
});

test("extractMarkdownLinks strips unbalanced closing paren", () => {
  const md = `See https://example.com/page).`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com/page");
});

test("extractMarkdownLinks keeps balanced parens in URL", () => {
  const md = `Visit https://en.wikipedia.org/wiki/Link_(The_Legend_of_Zelda).`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(
    links[0].url,
    "https://en.wikipedia.org/wiki/Link_(The_Legend_of_Zelda)"
  );
});

test("extractMarkdownLinks skips fenced code block with backticks", () => {
  const md = `\`\`\`\n[link](https://example.com)\n\`\`\``;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 0);
});

test("extractMarkdownLinks skips fenced code block with tildes", () => {
  const md = `~~~\n[link](https://example.com)\n~~~`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 0);
});

test("extractMarkdownLinks skips indented code block", () => {
  const md = `    [link](https://example.com)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 0);
});

test("extractMarkdownLinks skips inline code span", () => {
  const md = "Use `[link](https://example.com)` in Markdown.";
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 0);
});

test("extractMarkdownLinks handles double-backtick code span", () => {
  const md = "Use ``[link](https://example.com)`` in Markdown.";
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 0);
});

test("extractMarkdownLinks extracts after fenced block closes", () => {
  const md = `\`\`\`\ncode\n\`\`\`\n[link](https://example.com)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "https://example.com");
});

test("extractMarkdownLinks deduplicates by (url, line)", () => {
  const md = `[a](https://example.com) and [b](https://example.com)`;
  const links = extractMarkdownLinks(md);
  // Both links are on the same line and have the same URL, so only one is kept
  assert.strictEqual(links.length, 1);
});

test("extractMarkdownLinks extracts same URL on different lines", () => {
  const md = `[link](https://example.com)\n[link](https://example.com)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 2);
  assert.strictEqual(links[0].line, 1);
  assert.strictEqual(links[1].line, 2);
});

// Extractors do NOT filter localhost/private IPs/example.com — that is the scanner's job.
test("extractMarkdownLinks does NOT filter localhost (scanner's job)", () => {
  const md = `[local](http://localhost:3000)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 1);
  assert.strictEqual(links[0].url, "http://localhost:3000");
});

test("extractMarkdownLinks does NOT filter private IPs (scanner's job)", () => {
  const md = `[ten](http://10.0.0.1) [oneNineTwo](http://192.168.1.1)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 2);
});

test("extractMarkdownLinks does NOT filter example.com/org/net (scanner's job)", () => {
  const md = `[ex](http://example.com) [exo](http://example.org) [exn](http://example.net)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 3);
});

test("extractMarkdownLinks does NOT filter ignored TLDs (scanner's job)", () => {
  const md = `[local](http://host.local) [test](http://host.test) [ex](http://host.example)`;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 3);
});

test("extractMarkdownLinks extracts multiple types", () => {
  const md = `
# Heading

[inline](https://example.com/a)
![image](https://example.com/b)
<https://example.com/c>
[ref]: https://example.com/d
Bare: https://example.com/e
  `;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 5);
  assert.ok(links.some((l) => l.url === "https://example.com/a"));
  assert.ok(links.some((l) => l.url === "https://example.com/b"));
  assert.ok(links.some((l) => l.url === "https://example.com/c"));
  assert.ok(links.some((l) => l.url === "https://example.com/d"));
  assert.ok(links.some((l) => l.url === "https://example.com/e"));
});

test("extractMarkdownLinks extracts from real-world README snippet", () => {
  const md = `
## Installation

Install via npm:

\`\`\`bash
npm install necronet
\`\`\`

See the [documentation](https://necronet-nu.vercel.app) for more.
Visit https://github.com/syntaxPriest/necronet to contribute.
  `;
  const links = extractMarkdownLinks(md);
  assert.strictEqual(links.length, 2);
  assert.ok(links.some((l) => l.url === "https://necronet-nu.vercel.app"));
  assert.ok(
    links.some((l) => l.url === "https://github.com/syntaxPriest/necronet")
  );
});

test("extractMarkdownLinks skips links that already point at an archive", () => {
  const md = "Old copy: [es6](https://web.archive.org/web/2024/http://es6-features.org/) and <https://archive.ph/abc>";
  assert.deepStrictEqual(extractMarkdownLinks(md), []);
});
