/**
 * fix.test.ts — Property-based tests for in-place URL rewriting.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { applyFixes } from "./fix.ts";
import { extractHtmlLinks } from "./links.ts";
import { extractMarkdownLinks } from "./markdown.ts";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * URL safe for use inside a Markdown inline link `](url)`: no single/double
 * quotes, no spaces, no literal backticks, and not empty.  These chars would
 * cause the INLINE_LINK_RE regex to truncate the URL during extraction, making
 * the round-trip test inherently fail (the test would be testing a known
 * extractor limitation, not a fix.ts bug).
 */
const safeHttpUrl = fc.oneof(
  fc.webUrl({ validSchemes: ["http"] }),
  fc.webUrl({ validSchemes: ["https"] })
).filter((u) => !u.includes("'") && !u.includes('"') && !u.includes("`") && !u.includes(" "))
  // CommonMark only allows balanced parentheses in an unbracketed link target;
  // [x](https://a.aa/() is not a link at all, so don't generate it.
  .filter((u) => balancedParens(u));

function balancedParens(u: string): boolean {
  let depth = 0;
  for (const c of u) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

// Use safeHttpUrl for most tests; the broader httpUrl is not needed here.
const httpUrl = safeHttpUrl;

// ---------------------------------------------------------------------------
// Property 1: applyFixes with an empty map returns source unchanged, changed === 0.
// ---------------------------------------------------------------------------

test("property: applyFixes with empty map is identity", () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.constant("html"), fc.constant("markdown")),
      fc.string(),
      (kind, source) => {
        const result = applyFixes(source, kind, new Map());
        assert.strictEqual(result.output, source);
        assert.strictEqual(result.changed, 0);
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 2: applyFixes never modifies text inside a Markdown fenced code block.
// ---------------------------------------------------------------------------

test("property: applyFixes never touches Markdown fenced code block", () => {
  fc.assert(
    fc.property(
      fc.oneof(fc.constant("```"), fc.constant("~~~")),
      httpUrl,
      httpUrl,
      (fence, dead, archive) => {
        // Skip the degenerate case where dead and archive are the same string:
        // in that case result.output trivially contains archive (unchanged) and
        // the test cannot distinguish "not replaced" from "replaced with same value".
        fc.pre(dead !== archive);
        const md = `${fence}\n[link](${dead})\n${fence}`;
        const replacements = new Map([[dead, archive]]);
        const result = applyFixes(md, "markdown", replacements);
        // The fenced block should remain unchanged
        assert.ok(result.output.includes(dead));
        assert.ok(!result.output.includes(archive));
        assert.strictEqual(result.changed, 0);
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 3: applyFixes never modifies text inside a Markdown inline code span.
// ---------------------------------------------------------------------------

test("property: applyFixes never touches Markdown inline code span", () => {
  fc.assert(
    fc.property(httpUrl, httpUrl, (dead, archive) => {
      // Skip the degenerate case where dead === archive: the output trivially
      // contains both strings (they're the same), so we can't assert !includes(archive).
      fc.pre(dead !== archive);
      const md = `Use \`[link](${dead})\` in your docs.`;
      const replacements = new Map([[dead, archive]]);
      const result = applyFixes(md, "markdown", replacements);
      // The inline code span should remain unchanged
      assert.ok(result.output.includes(dead));
      assert.ok(!result.output.includes(archive));
      assert.strictEqual(result.changed, 0);
    }),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 4: After applyFixes, extracting links yields the archive URL, not the dead URL.
// ---------------------------------------------------------------------------

test("property: after applyFixes, extraction yields archive URL (HTML)", () => {
  fc.assert(
    fc.property(httpUrl, httpUrl, (dead, archive) => {
      const html = `<a href="${dead}">link</a>`;
      const replacements = new Map([[dead, archive]]);
      const result = applyFixes(html, "html", replacements);
      const links = extractHtmlLinks(result.output);
      assert.strictEqual(links.length, 1);
      assert.strictEqual(links[0].url, archive);
      assert.ok(result.changed > 0);
    }),
    { numRuns: 50 }
  );
});

test("property: after applyFixes, extraction yields archive URL (Markdown)", () => {
  fc.assert(
    fc.property(httpUrl, httpUrl, (dead, archive) => {
      const md = `[link](${dead})`;
      const replacements = new Map([[dead, archive]]);
      const result = applyFixes(md, "markdown", replacements);
      const links = extractMarkdownLinks(result.output);
      assert.strictEqual(links.length, 1);
      assert.strictEqual(links[0].url, archive);
      assert.ok(result.changed > 0);
    }),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 5: A URL that is a strict prefix of another is not partially replaced.
// ---------------------------------------------------------------------------

test("property: prefix URL is not partially replaced (Markdown)", () => {
  fc.assert(
    fc.property(
      httpUrl,
      // suffix must only contain URL-continuation characters so that
      // `${base}${suffix}` is a valid URL that extractMarkdownLinks will
      // actually return.  Spaces, quotes, backticks and parens would cause the
      // extractor to either reject or truncate the longer URL, making
      // `urls.includes(longer)` fail for a reason unrelated to fix.ts.
      fc.stringMatching(/^[a-zA-Z0-9\-_.~%/:@!$&+=?#]{1,20}$/),
      httpUrl,
      (base, suffix, archive) => {
        const shorter = base;
        const longer = `${base}${suffix}`;
        // Skip if longer is not a valid URL (e.g. double-scheme from suffix)
        try { new URL(longer); } catch { return; }
        // Skip degenerate cases
        fc.pre(shorter !== archive);
        fc.pre(longer !== shorter);
        const md = `[short](${shorter}) and [long](${longer})`;
        const replacements = new Map([[shorter, archive]]);
        const result = applyFixes(md, "markdown", replacements);
        const links = extractMarkdownLinks(result.output);
        const urls = links.map((l) => l.url);
        assert.ok(
          urls.includes(archive),
          `Expected archive URL ${archive} in result`
        );
        assert.ok(
          urls.includes(longer),
          `Expected longer URL ${longer} to remain unchanged`
        );
      }
    ),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Property 6: applyFixes is idempotent (applying twice with the same map yields the same result).
// ---------------------------------------------------------------------------

test("property: applyFixes is idempotent (HTML)", () => {
  fc.assert(
    fc.property(httpUrl, httpUrl, (dead, archive) => {
      const html = `<a href="${dead}">link</a>`;
      const replacements = new Map([[dead, archive]]);
      const first = applyFixes(html, "html", replacements);
      const second = applyFixes(first.output, "html", replacements);
      // The second application should change nothing, since `dead` is no longer present
      assert.strictEqual(second.output, first.output);
      assert.strictEqual(second.changed, 0);
    }),
    { numRuns: 50 }
  );
});

test("property: applyFixes is idempotent (Markdown)", () => {
  fc.assert(
    fc.property(httpUrl, httpUrl, (dead, archive) => {
      const md = `[link](${dead})`;
      const replacements = new Map([[dead, archive]]);
      const first = applyFixes(md, "markdown", replacements);
      const second = applyFixes(first.output, "markdown", replacements);
      // The second application should change nothing
      assert.strictEqual(second.output, first.output);
      assert.strictEqual(second.changed, 0);
    }),
    { numRuns: 50 }
  );
});

// ---------------------------------------------------------------------------
// Example-based tests
// ---------------------------------------------------------------------------

test("applyFixes rewrites HTML anchor href", () => {
  const html = `<a href="https://dead.com">link</a>`;
  const replacements = new Map([
    ["https://dead.com", "https://web.archive.org/web/20200101/https://dead.com"],
  ]);
  const result = applyFixes(html, "html", replacements);
  assert.ok(result.output.includes("https://web.archive.org/web/20200101/https://dead.com"));
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites HTML img src", () => {
  const html = `<img src="https://dead.com/image.png" />`;
  const replacements = new Map([
    ["https://dead.com/image.png", "https://web.archive.org/web/20200101/https://dead.com/image.png"],
  ]);
  const result = applyFixes(html, "html", replacements);
  assert.ok(result.output.includes("https://web.archive.org/web/20200101/https://dead.com/image.png"));
  assert.strictEqual(result.changed, 1);
});

test("applyFixes does not rewrite partial match in HTML", () => {
  const html = `<a href="https://dead.com">link</a> <a href="https://dead.com/extra">link2</a>`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(html, "html", replacements);
  // Only the exact match should be replaced
  assert.ok(result.output.includes("https://archive.org/dead"));
  assert.ok(result.output.includes("https://dead.com/extra"));
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown inline link", () => {
  const md = `[link](https://dead.com/page)`;
  const replacements = new Map([
    ["https://dead.com/page", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `[link](https://archive.org/dead)`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown inline link with title", () => {
  const md = `[link](https://dead.com "Title")`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `[link](https://archive.org/dead "Title")`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown image", () => {
  const md = `![alt](https://dead.com/img.png)`;
  const replacements = new Map([
    ["https://dead.com/img.png", "https://archive.org/img"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `![alt](https://archive.org/img)`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown angle autolink", () => {
  const md = `Visit <https://dead.com> for more.`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `Visit <https://archive.org/dead> for more.`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown reference definition", () => {
  const md = `[id]: https://dead.com "Title"`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `[id]: https://archive.org/dead "Title"`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites Markdown bare URL", () => {
  const md = `Visit https://dead.com for details.`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `Visit https://archive.org/dead for details.`);
  assert.strictEqual(result.changed, 1);
});

test("applyFixes does not rewrite bare URL that is a prefix", () => {
  const md = `Visit https://dead.com and https://dead.com/extra for details.`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  // Only the exact match (not followed by /) should be replaced
  assert.ok(result.output.includes("https://archive.org/dead"));
  assert.ok(result.output.includes("https://dead.com/extra"));
  assert.strictEqual(result.changed, 1);
});

test("applyFixes skips Markdown fenced code block", () => {
  const md = "```\n[link](https://dead.com)\n```";
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, md);
  assert.strictEqual(result.changed, 0);
});

test("applyFixes skips Markdown indented code block", () => {
  const md = "    [link](https://dead.com)";
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, md);
  assert.strictEqual(result.changed, 0);
});

test("applyFixes skips Markdown inline code span", () => {
  const md = "Use `[link](https://dead.com)` in docs.";
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, md);
  assert.strictEqual(result.changed, 0);
});

test("applyFixes rewrites after fenced block closes", () => {
  const md = "```\ncode\n```\n[link](https://dead.com)";
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.ok(result.output.includes("[link](https://archive.org/dead)"));
  assert.strictEqual(result.changed, 1);
});

test("applyFixes rewrites multiple occurrences", () => {
  const md = `[a](https://dead.com) and [b](https://dead.com)`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `[a](https://archive.org/dead) and [b](https://archive.org/dead)`);
  assert.strictEqual(result.changed, 2);
});

test("applyFixes handles multiple different URLs", () => {
  const md = `[a](https://dead1.com) and [b](https://dead2.com)`;
  const replacements = new Map([
    ["https://dead1.com", "https://archive.org/dead1"],
    ["https://dead2.com", "https://archive.org/dead2"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.strictEqual(result.output, `[a](https://archive.org/dead1) and [b](https://archive.org/dead2)`);
  assert.strictEqual(result.changed, 2);
});

test("applyFixes preserves line breaks", () => {
  const md = `[a](https://dead.com)\n\n[b](https://dead.com)`;
  const replacements = new Map([
    ["https://dead.com", "https://archive.org/dead"],
  ]);
  const result = applyFixes(md, "markdown", replacements);
  assert.ok(result.output.includes("\n\n"));
  assert.strictEqual(result.changed, 2);
});
