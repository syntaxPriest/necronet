/**
 * markdown.ts — Link extraction from Markdown source.
 *
 * Pure module: no network access, no file I/O.
 *
 * Extracts http(s) URLs from:
 *   - Inline links:          [text](url "title")
 *   - Inline images:         ![alt](url)
 *   - Angle autolinks:       <https://...>
 *   - Reference definitions: [id]: url "title"
 *   - Bare https?:// URLs in prose
 *
 * Skips content inside:
 *   - Fenced code blocks (``` or ~~~)
 *   - Indented code blocks (4-space / tab indent, simplified)
 *   - Inline code spans (`...`)
 */

import { isArchiveHost, type LinkRef } from "./links.ts";

export type { LinkRef };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Escape special regex characters in a literal string. */
function reEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Strip trailing punctuation that is unlikely to be part of the URL. */
function stripTrailingPunct(url: string): string {
  // Strip trailing .,;:!? repeatedly
  url = url.replace(/[.,;:!?]+$/, "");
  // Strip a trailing ) only if the URL contains no unmatched (
  if (url.endsWith(")")) {
    const opens = (url.match(/\(/g) ?? []).length;
    const closes = (url.match(/\)/g) ?? []).length;
    if (closes > opens) {
      url = url.slice(0, -1);
      // Re-strip punct after removing )
      url = url.replace(/[.,;:!?]+$/, "");
    }
  }
  return url;
}

/**
 * Return true if the URL should be kept (http/https scheme, parseable).
 * Ignored-host filtering (localhost, private IPs, example.com, etc.) is the
 * scanner's job (scan.ts calls isIgnoredHost); extractors return every link.
 */
function keep(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    // Already an archived copy: not a candidate for rot (same rule as HTML).
    if (isArchiveHost(parsed.hostname)) return false;
  } catch {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Inline code span stripping
//
// Replaces all `...` spans (handling doubled backtick `` ... ``) with a
// placeholder string of the same length so that subsequent regex matches
// preserve the original character offsets (and thus the line numbers).
// ---------------------------------------------------------------------------

export function stripCodeSpans(line: string): string {
  // Handle both single-backtick and double-backtick spans
  // `` ... `` takes priority over ` ... `
  return line.replace(/(`{1,2})([^`]|`(?!`))*?\1/g, (match) =>
    "\x00".repeat(match.length)
  );
}

// ---------------------------------------------------------------------------
// Fenced code block detection
// ---------------------------------------------------------------------------

export interface FenceState {
  inFence: boolean;
  fenceChar: string; // ` or ~
  fenceLen: number;  // number of opening fence chars
}

export function opensFence(line: string): FenceState | null {
  const m = line.match(/^(\s{0,3})(```+|~~~+)(.*)$/);
  if (!m) return null;
  const fence = m[2];
  return { inFence: true, fenceChar: fence[0], fenceLen: fence.length };
}

export function closesFence(line: string, state: FenceState): boolean {
  const re = new RegExp(`^\\s{0,3}(${reEscape(state.fenceChar)}{${state.fenceLen},})\\s*$`);
  return re.test(line);
}

// ---------------------------------------------------------------------------
// Indented code block detection
// A line starting with 4+ spaces or a tab, NOT preceded by a list marker.
// We use a simplified heuristic: if the line starts with \t or 4+ spaces
// and we are not inside a list continuation we treat it as a code block line.
// ---------------------------------------------------------------------------

export function isIndentedCode(line: string): boolean {
  return /^(?:\t| {4})/.test(line);
}

// ---------------------------------------------------------------------------
// URL tokenizer, shared with fix.ts so extraction and rewriting always agree
// on exactly where each URL starts and ends.
// ---------------------------------------------------------------------------

export type UrlSpan = { start: number; end: number; url: string };

const BARE_URL_RE = /https?:\/\/[^\s<>"'\]\x00]+/g;
const ANGLE_LINK_RE = /<(https?:\/\/[^>\s]+)>/g;
const REF_DEF_RE = /^(\s{0,3}\[[^\]]+\]:[ \t]+)(<[^>\s]*>|\S+)/;

/**
 * Every URL in one Markdown line (with code spans already blanked out), with
 * its exact character range: reference definitions, inline link and image
 * targets (balanced parentheses allowed, as in CommonMark), angle autolinks,
 * then bare URLs in what is left. Trailing punctuation and an unbalanced ")"
 * are stripped from bare URLs only.
 */
export function urlSpansInLine(line: string): UrlSpan[] {
  const spans: UrlSpan[] = [];
  const taken: Array<[number, number]> = [];
  const isTaken = (a: number, b: number) => taken.some(([s, e]) => a < e && b > s);

  const ref = REF_DEF_RE.exec(line);
  if (ref) {
    let start = ref[1].length;
    let url = ref[2];
    if (url.startsWith("<") && url.endsWith(">")) {
      start += 1;
      url = url.slice(1, -1);
    }
    spans.push({ start, end: start + url.length, url });
    taken.push([0, ref[0].length]);
  }

  for (let i = line.indexOf("]("); i !== -1; i = line.indexOf("](", i + 1)) {
    const open = i + 1;
    if (isTaken(open, open + 1)) continue;
    let j = open + 1;
    while (line[j] === " " || line[j] === "\t") j++;
    let urlStart = j;
    let urlEnd: number;
    if (line[j] === "<") {
      const close = line.indexOf(">", j);
      if (close === -1) continue;
      urlStart = j + 1;
      urlEnd = close;
      j = close + 1;
    } else {
      let depth = 0;
      while (j < line.length) {
        const c = line[j];
        if (c === " " || c === "\t" || c === "\x00") break;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "(") depth++;
        else if (c === ")") {
          if (depth === 0) break;
          depth--;
        }
        j++;
      }
      urlEnd = j;
    }
    let k = j;
    while (line[k] === " " || line[k] === "\t") k++;
    if (line[k] === '"' || line[k] === "'" || (line[k] === "(" && k > urlEnd)) {
      const q = line[k] === "(" ? ")" : line[k];
      const close = line.indexOf(q, k + 1);
      if (close === -1) continue;
      k = close + 1;
      while (line[k] === " " || line[k] === "\t") k++;
    }
    if (line[k] !== ")") continue;
    if (urlEnd > urlStart) spans.push({ start: urlStart, end: urlEnd, url: line.slice(urlStart, urlEnd) });
    taken.push([open, k + 1]);
    i = k;
  }

  ANGLE_LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ANGLE_LINK_RE.exec(line)) !== null) {
    if (isTaken(m.index, m.index + m[0].length)) continue;
    spans.push({ start: m.index + 1, end: m.index + 1 + m[1].length, url: m[1] });
    taken.push([m.index, m.index + m[0].length]);
  }

  BARE_URL_RE.lastIndex = 0;
  while ((m = BARE_URL_RE.exec(line)) !== null) {
    if (isTaken(m.index, m.index + m[0].length)) continue;
    const url = stripTrailingPunct(m[0]);
    if (url) spans.push({ start: m.index, end: m.index + url.length, url });
  }

  return spans.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// Main extraction function
// ---------------------------------------------------------------------------

export function extractMarkdownLinks(md: string, file?: string): LinkRef[] {
  const lines = md.split("\n");
  const results: LinkRef[] = [];
  const seen = new Set<string>(); // dedup by "url\0line"
  const fence: FenceState = { inFence: false, fenceChar: "", fenceLen: 0 };

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const rawLine = lines[i];
    if (fence.inFence) {
      if (closesFence(rawLine, fence)) {
        fence.inFence = false;
        fence.fenceChar = "";
        fence.fenceLen = 0;
      }
      continue;
    }
    const maybeOpen = opensFence(rawLine);
    if (maybeOpen) {
      Object.assign(fence, maybeOpen);
      continue;
    }
    if (isIndentedCode(rawLine)) continue;

    for (const { url } of urlSpansInLine(stripCodeSpans(rawLine))) {
      if (!keep(url)) continue;
      const key = `${url}\0${lineNo}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ url, file, line: lineNo, kind: "markdown" });
    }
  }
  return results;
}
