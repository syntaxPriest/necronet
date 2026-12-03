/**
 * fix.ts — In-place URL rewriting for HTML and Markdown sources.
 *
 * Pure module: no network access, no file I/O.
 *
 * applyFixes(source, kind, replacements) rewrites every dead URL to its
 * Wayback Machine copy wherever it appears as a link target.  It never
 * touches text content, code blocks, code spans, or URLs that are prefixes
 * of longer URLs in the source.
 */

import * as cheerio from "cheerio";
import { urlSpansInLine, stripCodeSpans as sharedStripCodeSpans } from "./markdown.ts";

import { load as loadHtml } from "cheerio";
import type { CheerioAPI } from "cheerio";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface FixResult {
  output: string;
  changed: number;
}

/**
 * Replace each key in `replacements` with its value, only where the key
 * appears as a link target (HTML attribute values or Markdown link targets).
 *
 * HTML mode:  rewrites href/src attribute values in place using source offsets.
 * Markdown mode:  rewrites inline links, images, angle autolinks, reference
 *                 definitions, and bare URLs — never inside code blocks or spans.
 *
 * A URL is replaced only when it matches exactly (not as a prefix of a longer URL).
 */
export function applyFixes(
  source: string,
  kind: "html" | "markdown",
  replacements: Map<string, string>
): FixResult {
  if (replacements.size === 0) return { output: source, changed: 0 };
  if (kind === "html") return applyHtmlFixes(source, replacements);
  return applyMarkdownFixes(source, replacements);
}

// ---------------------------------------------------------------------------
// HTML rewriting (in-place using sourceCodeLocationInfo)
// ---------------------------------------------------------------------------

const HTML_LINK_ATTRS: Array<{ selector: string; attr: string }> = [
  { selector: "a", attr: "href" },
  { selector: "img", attr: "src" },
  { selector: "script", attr: "src" },
  { selector: "link", attr: "href" },
  { selector: "iframe", attr: "src" },
  { selector: "source", attr: "src" },
];

interface TagElementWithLocation {
  type: string;
  sourceCodeLocation?: {
    attrs?: Record<string, { startOffset: number; endOffset: number }>;
  };
}

function applyHtmlFixes(
  html: string,
  replacements: Map<string, string>
): FixResult {
  const $ = cheerio.load(html, {
    sourceCodeLocationInfo: true,
    xmlMode: false,
  });

  // Collect all edits as (startOffset, endOffset, newText) tuples.
  const edits: Array<{ start: number; end: number; replacement: string }> = [];

  for (const { selector, attr } of HTML_LINK_ATTRS) {
    $(selector).each((_i, el) => {
      if (el.type !== "tag" && el.type !== "script") return;
      const val = $(el).attr(attr);
      if (!val) return;
      const trimmed = val.trim();
      const replacement = replacements.get(trimmed);
      if (replacement === undefined) return;

      // Find the source location of this attribute in the original HTML.
      const loc = (el as unknown as TagElementWithLocation).sourceCodeLocation;
      if (!loc?.attrs || !loc.attrs[attr]) {
        // No source location info — fall back to substring search (not ideal)
        // but we avoid re-serializing the whole doc.
        // This should not happen when sourceCodeLocationInfo is enabled.
        return;
      }

      const attrLoc = loc.attrs[attr];
      // attrLoc.startOffset points to the start of the attribute name, e.g.:
      //   <a href="http://dead.com">
      //       ^--- startOffset
      // attrLoc.endOffset points past the closing quote.
      // We need to find the quote-delimited value inside.
      const attrText = html.slice(attrLoc.startOffset, attrLoc.endOffset);
      // attrText looks like: href="http://dead.com"
      // We need to find the quote style and the value span.
      const eqIdx = attrText.indexOf("=");
      if (eqIdx === -1) return; // malformed
      let afterEq = eqIdx + 1;
      while (afterEq < attrText.length && /\s/.test(attrText[afterEq])) afterEq++;
      if (afterEq >= attrText.length) return; // no value

      const quote = attrText[afterEq];
      let valueStart: number;
      let valueEnd: number;
      if (quote === '"' || quote === "'") {
        valueStart = afterEq + 1;
        valueEnd = attrText.indexOf(quote, valueStart);
        if (valueEnd === -1) valueEnd = attrText.length; // unclosed quote
      } else {
        // unquoted attribute value
        valueStart = afterEq;
        valueEnd = attrText.length;
        // trim trailing whitespace
        while (valueEnd > valueStart && /\s/.test(attrText[valueEnd - 1])) valueEnd--;
      }

      const absoluteValueStart = attrLoc.startOffset + valueStart;
      const absoluteValueEnd = attrLoc.startOffset + valueEnd;

      edits.push({
        start: absoluteValueStart,
        end: absoluteValueEnd,
        replacement,
      });
    });
  }

  if (edits.length === 0) return { output: html, changed: 0 };

  // Sort edits by start position (descending) so we can apply them back-to-front.
  edits.sort((a, b) => b.start - a.start);

  let output = html;
  for (const { start, end, replacement } of edits) {
    output = output.slice(0, start) + replacement + output.slice(end);
  }

  return { output, changed: edits.length };
}

// ---------------------------------------------------------------------------
// Markdown rewriting
// ---------------------------------------------------------------------------

/** Escape special regex characters in a literal string. */
function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Fenced code block helpers (mirrors markdown.ts)

interface FenceState {
  inFence: boolean;
  fenceChar: string;
  fenceLen: number;
}

function opensFence(line: string): FenceState | null {
  const m = line.match(/^(\s{0,3})(```+|~~~+)(.*)$/);
  if (!m) return null;
  const fence = m[2];
  return { inFence: true, fenceChar: fence[0], fenceLen: fence.length };
}

function closesFence(line: string, state: FenceState): boolean {
  const re = new RegExp(
    `^\\s{0,3}(${reEscape(state.fenceChar)}{${state.fenceLen},})\\s*$`
  );
  return re.test(line);
}

function isIndentedCode(line: string): boolean {
  return /^(?:\t| {4})/.test(line);
}

/**
 * Strip all inline code spans from a line, replacing each with a placeholder
 * of the same length to preserve offsets. Handles both single-backtick and
 * double-backtick spans.
 */
function stripCodeSpans(line: string): string {
  return line.replace(/(`{1,2})([^`]|`(?!`))*?\1/g, (match) =>
    "\x00".repeat(match.length)
  );
}

/**
 * Rewrite one Markdown line (outside any code block). Uses the same tokenizer
 * as extractMarkdownLinks, so a URL is replaced only where the extractor would
 * report exactly that URL: never as a prefix of a longer one, never inside a
 * code span.
 */
function rewriteMarkdownLine(raw: string, replacements: Map<string, string>): [string, number] {
  const spans = urlSpansInLine(sharedStripCodeSpans(raw)).filter((sp) => replacements.has(sp.url));
  if (!spans.length) return [raw, 0];
  let result = raw;
  for (const sp of [...spans].sort((x, y) => y.start - x.start)) {
    result = result.slice(0, sp.start) + replacements.get(sp.url)! + result.slice(sp.end);
  }
  return [result, spans.length];
}

function applyMarkdownFixes(
  md: string,
  replacements: Map<string, string>
): FixResult {
  const rawLines = md.split("\n");
  const outLines: string[] = [];
  let totalChanged = 0;

  const fence: FenceState = { inFence: false, fenceChar: "", fenceLen: 0 };

  for (const rawLine of rawLines) {
    // Fenced code block state machine
    if (fence.inFence) {
      if (closesFence(rawLine, fence)) {
        fence.inFence = false;
        fence.fenceChar = "";
        fence.fenceLen = 0;
      }
      outLines.push(rawLine);
      continue;
    }

    const maybeOpen = opensFence(rawLine);
    if (maybeOpen) {
      fence.inFence = true;
      fence.fenceChar = maybeOpen.fenceChar;
      fence.fenceLen = maybeOpen.fenceLen;
      outLines.push(rawLine);
      continue;
    }

    // Indented code block: skip
    if (isIndentedCode(rawLine)) {
      outLines.push(rawLine);
      continue;
    }

    // Rewrite the line
    const [rewritten, lineChanged] = rewriteMarkdownLine(rawLine, replacements);
    outLines.push(rewritten);
    totalChanged += lineChanged;
  }

  const output = outLines.join("\n");
  return { output, changed: totalChanged };
}
