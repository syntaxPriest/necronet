// Walks a project (or fetches live pages), collects every outbound link, checks them,
// and finds an archived copy for each dead one.
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractHtmlLinks, isIgnoredHost, type LinkRef } from "./links.ts";
import { extractMarkdownLinks } from "./markdown.ts";
import { applyFixes } from "./fix.ts";
import { checkUrls, DEFAULT_UA, type CheckManyOptions, type LinkStatus } from "./check.ts";
import { findCapture, type Capture } from "./archive.ts";

export const SCANNED_EXTENSIONS = [".html", ".htm", ".md", ".mdx", ".markdown"];
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".next", ".vercel", ".turbo", ".cache", "coverage", "vendor"]);

export type Occurrence = { file?: string; page?: string; line: number };

export type LinkResult = LinkStatus & {
  occurrences: Occurrence[];
  /** The archived copy to replace a dead link with. Only looked up for dead links. */
  capture?: Capture | null;
};

export type Report = {
  targets: string[];
  files: string[];
  pages: string[];
  checked: number;
  ignored: number;
  alive: number;
  dead: LinkResult[];
  unconfirmed: LinkResult[];
  durationMs: number;
};

export type ScanOptions = CheckManyOptions & {
  /** Extra URL patterns to skip, on top of localhost, private IPs and example domains. */
  ignore?: RegExp[];
  /** When scanning a live URL, also check links to the same site. Off by default. */
  includeInternal?: boolean;
  /** Look up archived copies for dead links (default true). */
  archive?: boolean;
  onPhase?: (phase: "collect" | "check" | "archive", info: { files?: number; links?: number }) => void;
};

/** Second-level labels that make a three-label registrable domain under a 2-letter TLD (example.co.uk, example.com.ng). */
const SLDS = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ne"]);
export function registrableDomain(hostname: string): string {
  const labels = hostname.toLowerCase().split(".");
  if (labels.length <= 2) return labels.join(".");
  const tld = labels[labels.length - 1];
  return tld.length === 2 && SLDS.has(labels[labels.length - 2]) ? labels.slice(-3).join(".") : labels.slice(-2).join(".");
}

export function isUrl(target: string): boolean {
  return /^https?:\/\//i.test(target);
}

/** Every scannable file under the targets, skipping dependency, build-cache and hidden folders. */
export async function collectFiles(targets: string[]): Promise<string[]> {
  const out: string[] = [];
  async function walk(p: string) {
    const s = await stat(p);
    if (s.isDirectory()) {
      for (const entry of await readdir(p, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name)) continue;
        await walk(path.join(p, entry.name));
      }
    } else if (SCANNED_EXTENSIONS.includes(path.extname(p).toLowerCase())) {
      out.push(p);
    }
  }
  for (const t of targets) await walk(t);
  return [...new Set(out)].sort();
}

function kindOf(file: string): "html" | "markdown" {
  return /\.html?$/i.test(file) ? "html" : "markdown";
}

async function linksFromFile(file: string): Promise<LinkRef[]> {
  const text = await readFile(file, "utf8");
  return kindOf(file) === "html" ? extractHtmlLinks(text, { file }) : extractMarkdownLinks(text, file);
}

async function linksFromPage(url: string, opts: ScanOptions): Promise<LinkRef[]> {
  const res = await (opts.fetch ?? fetch)(url, { redirect: "follow", headers: { "user-agent": opts.userAgent ?? DEFAULT_UA } });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  const base = res.url || url;
  const links = extractHtmlLinks(await res.text(), { base });
  if (opts.includeInternal) return links;
  const site = registrableDomain(new URL(base).hostname);
  return links.filter((l) => {
    try {
      return registrableDomain(new URL(l.url).hostname) !== site;
    } catch {
      return false;
    }
  });
}

/** Scans files, folders and live URLs. Never throws for a bad link; throws only for a missing target. */
export async function scan(targets: string[], opts: ScanOptions = {}): Promise<Report> {
  const started = Date.now();
  const urlTargets = targets.filter(isUrl);
  const pathTargets = targets.filter((t) => !isUrl(t));
  const files = await collectFiles(pathTargets);
  opts.onPhase?.("collect", { files: files.length + urlTargets.length });

  const occurrences = new Map<string, Occurrence[]>();
  let ignored = 0;
  const add = (ref: LinkRef, where: Omit<Occurrence, "line">) => {
    if (isIgnoredHost(ref.url, opts.ignore)) {
      ignored++;
      return;
    }
    const list = occurrences.get(ref.url) ?? [];
    list.push({ ...where, line: ref.line });
    occurrences.set(ref.url, list);
  };
  for (const file of files) for (const ref of await linksFromFile(file)) add(ref, { file });
  for (const page of urlTargets) for (const ref of await linksFromPage(page, opts)) add(ref, { page });

  const urls = [...occurrences.keys()];
  opts.onPhase?.("check", { links: urls.length });
  const statuses = await checkUrls(urls, opts);

  const results: LinkResult[] = statuses.map((s) => ({ ...s, occurrences: occurrences.get(s.url) ?? [] }));
  const dead = results.filter((r) => r.verdict === "dead");
  if (opts.archive !== false && dead.length) {
    opts.onPhase?.("archive", { links: dead.length });
    // The archive asks for gentle use: a few lookups at a time.
    let i = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, dead.length) }, async () => {
        while (i < dead.length) {
          const r = dead[i++];
          r.capture = await findCapture(r.url, { fetch: opts.fetch });
        }
      }),
    );
  }

  return {
    targets,
    files,
    pages: urlTargets,
    checked: results.length,
    ignored,
    alive: results.filter((r) => r.verdict === "alive").length,
    dead,
    unconfirmed: results.filter((r) => r.verdict === "unconfirmed"),
    durationMs: Date.now() - started,
  };
}

export type FixResult = { file: string; changed: number };

/** Rewrites confirmed-dead links that have an archived copy, in the files where they were found. */
export async function fixReport(report: Report, opts: { dryRun?: boolean } = {}): Promise<FixResult[]> {
  const byFile = new Map<string, Map<string, string>>();
  for (const r of report.dead) {
    if (!r.capture) continue;
    for (const o of r.occurrences) {
      if (!o.file) continue;
      const map = byFile.get(o.file) ?? new Map<string, string>();
      map.set(r.url, r.capture.archiveUrl);
      byFile.set(o.file, map);
    }
  }
  const out: FixResult[] = [];
  for (const [file, replacements] of byFile) {
    const source = await readFile(file, "utf8");
    const { output, changed } = applyFixes(source, kindOf(file), replacements);
    if (changed && !opts.dryRun) await writeFile(file, output);
    if (changed) out.push({ file, changed });
  }
  return out;
}
