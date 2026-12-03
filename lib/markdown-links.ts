// Pulls outbound http(s) links out of a Markdown document (a README, mostly).
// Pure and dependency-free so it can be tested with node --test.

const DEFAULT_CAP = 40;

/** Hosts that are themselves archives — already preserved, not candidates for rot. */
const ARCHIVE_HOSTS = new Set([
  "web.archive.org",
  "archive.org",
  "archive.today",
  "archive.ph",
  "archive.is",
  "archive.li",
  "archive.fo",
]);

export interface MarkdownLinkOptions {
  /** Maximum number of links to return. Defaults to 40. */
  cap?: number;
  /** Hostnames (exact, www-insensitive) whose links are skipped, e.g. the repo's own host. */
  skipHosts?: string[];
}

/** Removes fenced code blocks (``` or ~~~, any length >= 3) and inline code spans. */
export function stripCode(md: string): string {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of md.split(/\r?\n/)) {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      // A closing fence uses the same character and is at least as long.
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
      out.push("");
      continue;
    }
    if (m && !(m[1][0] === "`" && line.slice(line.indexOf(m[1]) + m[1].length).includes("`"))) {
      fence = m[1];
      out.push("");
      continue;
    }
    out.push(line);
  }
  // Inline code spans: a run of N backticks closed by the same run.
  return out.join("\n").replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, " ");
}

/** Trailing characters that are almost always prose punctuation, not part of a bare URL. */
function trimBare(url: string): string {
  let u = url;
  for (;;) {
    const last = u.at(-1);
    if (!last) return u;
    if (".,;:!?'\"*_~".includes(last)) {
      u = u.slice(0, -1);
      continue;
    }
    // Drop an unbalanced closing bracket: "(see https://x.com/a)" keeps "https://x.com/a".
    const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
    if (pairs[last]) {
      const opens = u.split(pairs[last]).length - 1;
      const closes = u.split(last).length - 1;
      if (closes > opens) {
        u = u.slice(0, -1);
        continue;
      }
    }
    return u;
  }
}

/** Reads the destination of an inline link starting just after "(". Handles one level of nested parens. */
function readDestination(s: string, start: number): string | null {
  let i = start;
  while (s[i] === " " || s[i] === "\t") i++;
  if (s[i] === "<") {
    const end = s.indexOf(">", i + 1);
    if (end === -1) return null;
    return s.slice(i + 1, end);
  }
  let depth = 0;
  let j = i;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === "\\") {
      j++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") {
      if (depth === 0) break;
      depth--;
    } else if (/\s/.test(c)) break;
  }
  return s.slice(i, j) || null;
}

/** Collects raw candidate URLs from Markdown, in document order. Code is ignored. */
export function rawMarkdownUrls(md: string): string[] {
  const text = stripCode(md);
  const found: { url: string; at: number }[] = [];
  const covered: [number, number][] = [];
  const add = (url: string, at: number, end: number) => {
    found.push({ url, at });
    covered.push([at, end]);
  };

  // Inline links and images: [text](dest "title") / ![alt](dest)
  for (const m of text.matchAll(/\]\(/g)) {
    const at = m.index;
    const dest = readDestination(text, at + 2);
    if (dest) add(dest, at, at + 2 + dest.length + 1);
  }

  // Reference definitions: [id]: dest "title"
  for (const m of text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*<?(\S+?)>?(?:[ \t]+.*)?$/gm)) {
    add(m[1], m.index, m.index + m[0].length);
  }

  // Autolinks: <https://example.com>
  for (const m of text.matchAll(/<(https?:\/\/[^\s<>]+)>/gi)) {
    add(m[1], m.index, m.index + m[0].length);
  }

  // Raw HTML that READMEs love: <a href="..."> and <img src="...">
  for (const m of text.matchAll(/<(?:a|img|source)\b[^>]*?\s(?:href|src|srcset)\s*=\s*["']([^"']+)["']/gi)) {
    add(m[1], m.index, m.index + m[0].length);
  }

  // Bare URLs anywhere not already claimed by one of the forms above.
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const at = m.index;
    if (covered.some(([a, b]) => at >= a && at < b)) continue;
    // "[https://x.com](https://x.com)": the bare URL in the link text ends at "](".
    found.push({ url: trimBare(m[0].split("](")[0]), at });
  }

  return found.sort((a, b) => a.at - b.at).map((f) => f.url);
}

/**
 * Extracts unique outbound http(s) links from Markdown.
 * - Inline links, images, reference definitions, autolinks, <a href>/<img src>, and bare URLs.
 * - Fenced code blocks and inline code are skipped.
 * - Only absolute http(s) URLs; relative paths (repo files) are skipped.
 * - Fragments are stripped; results deduplicated; archive hosts skipped.
 * - Document order, capped (default 40).
 */
export function extractMarkdownLinks(md: string, opts: MarkdownLinkOptions = {}): string[] {
  const cap = opts.cap ?? DEFAULT_CAP;
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
  const skip = new Set((opts.skipHosts ?? []).map(bare));
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawMarkdownUrls(md)) {
    if (out.length >= cap) break;
    const trimmed = raw.trim();
    if (!/^https?:\/\//i.test(trimmed)) continue;
    let u: URL;
    try {
      u = new URL(trimmed);
    } catch {
      continue;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    if (!u.hostname.includes(".")) continue;
    const host = bare(u.hostname);
    if (skip.has(host)) continue;
    if (ARCHIVE_HOSTS.has(host) || ARCHIVE_HOSTS.has(host.split(".").slice(-2).join("."))) continue;
    u.hash = "";
    const url = u.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}
