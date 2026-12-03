// The Necronet MCP server: four tools over the Necronet SDK.
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import { loadSdk, type Capture, type LinkResult, type Occurrence, type Report } from "./sdk.ts";

const VERSION = "0.1.0";
/** How many links to spell out in the text answer. The structured result carries all of them. */
const TEXT_LIMIT = 40;

type ToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

const ok = (text: string, structured: Record<string, unknown>): ToolResult => ({
  content: [{ type: "text", text }],
  structuredContent: structured,
});
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

/** Relative paths resolve against NECRONET_ROOT when set, otherwise the server's working directory. */
function resolveTarget(target: string): string {
  if (/^https?:\/\//i.test(target)) return target;
  return path.resolve(process.env.NECRONET_ROOT ?? process.cwd(), target);
}

function compileIgnore(patterns: string[] | undefined): RegExp[] {
  return (patterns ?? []).map((p) => {
    try {
      return new RegExp(p);
    } catch {
      throw new Error(`Not a valid regular expression: ${p}`);
    }
  });
}

function where(o: Occurrence): string {
  const base = o.file ? path.relative(process.env.NECRONET_ROOT ?? process.cwd(), o.file) || o.file : o.page ?? "?";
  return `${base}:${o.line}`;
}

function plainCapture(c: Capture | null | undefined) {
  return c ? { ts: c.ts, archiveUrl: c.archiveUrl, necronetUrl: c.necronetUrl } : null;
}

function plainLink(r: LinkResult) {
  return {
    url: r.url,
    verdict: r.verdict,
    cause: r.cause,
    status: r.status,
    detail: r.detail,
    occurrences: r.occurrences.map(where),
    capture: plainCapture(r.capture),
  };
}

function describeLinks(title: string, links: LinkResult[], withCapture: boolean): string[] {
  if (!links.length) return [];
  const lines = [`${title} (${links.length}):`];
  for (const r of links.slice(0, TEXT_LIMIT)) {
    const at = r.occurrences.slice(0, 3).map(where).join(", ") + (r.occurrences.length > 3 ? ` +${r.occurrences.length - 3} more` : "");
    lines.push(`- ${r.url} [${r.cause}${r.status ? ` ${r.status}` : ""}] at ${at}`);
    if (withCapture) lines.push(r.capture ? `  archived: ${r.capture.archiveUrl}` : "  archived: none found");
  }
  if (links.length > TEXT_LIMIT) lines.push(`... and ${links.length - TEXT_LIMIT} more in the structured result.`);
  return lines;
}

async function runScan(paths: string[], ignore?: string[]): Promise<Report> {
  const sdk = await loadSdk();
  return sdk.scan(paths.map(resolveTarget), { ignore: compileIgnore(ignore) });
}

function summary(report: Report): string {
  const files = report.files.length + report.pages.length;
  return `Checked ${report.checked} links in ${files} file${files === 1 ? "" : "s"}/page${files === 1 ? "" : "s"}: ${report.alive} alive, ${report.dead.length} dead, ${report.unconfirmed.length} unconfirmed, ${report.ignored} ignored (${(report.durationMs / 1000).toFixed(1)}s).`;
}

/** "1999" -> "19990701120000": the middle of the year, so either side of it can win. */
export function padTimestamp(year: string): string {
  return year + "20000701120000".slice(year.length);
}

async function guard(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (err) {
    return fail(`Necronet failed: ${(err as Error).message}`);
  }
}

export function createServer(): McpServer {
  const server = new McpServer({ name: "necronet", version: VERSION });

  server.registerTool(
    "scan_links",
    {
      title: "Scan for dead links",
      description:
        "Find dead outbound links in local files or live web pages. Accepts files, folders (walked recursively; " +
        "scans .md, .mdx, .markdown, .html, .htm; skips node_modules, .git and build caches) and http(s) URLs (external links on that page). " +
        "Each link is checked over HTTP. 'dead' means unambiguous (404/410, DNS gone, connection refused, soft-404); " +
        "'unconfirmed' means flaky or guarded (timeouts, 5xx, 403/429) and should not be treated as dead. " +
        "For each dead link it reports file:line and the closest Wayback Machine copy. Read-only. " +
        "Localhost, private IPs and example.com are skipped. Can take a while on large trees.",
      inputSchema: {
        paths: z.array(z.string().min(1)).min(1).describe("Files, folders or http(s) URLs. Relative paths resolve against the workspace."),
        ignore: z.array(z.string()).optional().describe("Extra regular expressions; any link URL matching one is skipped."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ paths, ignore }) =>
      guard(async () => {
        const report = await runScan(paths, ignore);
        const text = [
          summary(report),
          ...(report.files.length + report.pages.length === 0 ? ["No scannable files found (.md, .mdx, .markdown, .html, .htm)."] : []),
          ...describeLinks("Dead", report.dead, true),
          ...describeLinks("Unconfirmed (do not treat as dead)", report.unconfirmed, false),
        ];
        if (report.dead.some((r) => r.capture)) text.push("Use fix_dead_links to swap dead links for their archived copies.");
        return ok(text.join("\n"), {
          checked: report.checked,
          alive: report.alive,
          ignored: report.ignored,
          files: report.files.length,
          pages: report.pages.length,
          durationMs: report.durationMs,
          dead: report.dead.map(plainLink),
          unconfirmed: report.unconfirmed.map(plainLink),
        });
      }),
  );

  server.registerTool(
    "fix_dead_links",
    {
      title: "Replace dead links with archived copies",
      description:
        "Scan the given files/folders, then rewrite every confirmed-dead link that has a Wayback Machine copy to point at that copy " +
        "(https://web.archive.org/web/<ts>/<url>). Unconfirmed links and dead links with no archived copy are left alone. " +
        "DRY RUN BY DEFAULT: with dryRun omitted or true, nothing is written and you get the list of files that would change. " +
        "Pass dryRun:false to actually write the files. Only local files are edited; URL targets are scanned but never changed.",
      inputSchema: {
        paths: z.array(z.string().min(1)).min(1).describe("Files or folders to scan and fix. Relative paths resolve against the workspace."),
        dryRun: z.boolean().optional().default(true).describe("Default true: report only. Set false to write changes to disk."),
        ignore: z.array(z.string()).optional().describe("Extra regular expressions; matching link URLs are skipped."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ paths, dryRun, ignore }) =>
      guard(async () => {
        const sdk = await loadSdk();
        const report = await runScan(paths, ignore);
        const changes = await sdk.fixReport(report, { dryRun });
        const fixable = report.dead.filter((r) => r.capture);
        const orphans = report.dead.filter((r) => !r.capture);
        const total = changes.reduce((n, c) => n + c.changed, 0);
        const root = process.env.NECRONET_ROOT ?? process.cwd();
        const verb = dryRun ? "Would rewrite" : "Rewrote";
        const text = [summary(report)];
        if (!changes.length) text.push(report.dead.length ? "Nothing to rewrite: no dead link has an archived copy." : "Nothing to rewrite. Everything still answers.");
        else {
          text.push(`${verb} ${total} link${total === 1 ? "" : "s"} in ${changes.length} file${changes.length === 1 ? "" : "s"}:`);
          for (const c of changes) text.push(`- ${path.relative(root, c.file) || c.file}: ${c.changed}`);
        }
        if (orphans.length) text.push(...describeLinks("Dead with no archived copy (left as is)", orphans, false));
        if (dryRun && changes.length) text.push("Dry run: nothing written. Call again with dryRun:false to apply.");
        return ok(text.join("\n"), {
          dryRun,
          linksRewritten: total,
          files: changes.map((c) => ({ file: c.file, changed: c.changed })),
          replacements: fixable.map((r) => ({ url: r.url, archiveUrl: r.capture!.archiveUrl })),
          noCapture: orphans.map((r) => r.url),
          unconfirmed: report.unconfirmed.map((r) => r.url),
        });
      }),
  );

  server.registerTool(
    "check_url",
    {
      title: "Check one URL",
      description:
        "Check whether a single http(s) URL is alive, dead or unconfirmed, with the cause (not-found, dns, refused, soft-404, timeout, guarded, server-error...). " +
        "If it is dead, also looks up the latest Wayback Machine copy and a Necronet link that raises the archived page with working links. Read-only.",
      inputSchema: { url: z.string().url().describe("The http(s) URL to check.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ url }) =>
      guard(async () => {
        if (!/^https?:\/\//i.test(url)) return fail("Only http(s) URLs can be checked.");
        const sdk = await loadSdk();
        const s = await sdk.checkUrl(url);
        const capture = s.verdict === "dead" ? await sdk.findCapture(url) : null;
        const text = [`${s.verdict.toUpperCase()}: ${url}`, `cause: ${s.cause}${s.status ? ` (HTTP ${s.status})` : ""}. ${s.detail}`];
        if (s.finalUrl) text.push(`landed on: ${s.finalUrl}`);
        if (s.verdict === "dead")
          text.push(capture ? `archived ${capture.ts}: ${capture.archiveUrl}\nraise it: ${capture.necronetUrl}` : "No archived copy. It is gone for good.");
        if (s.verdict === "unconfirmed") text.push("Unconfirmed is not dead. Try again later before acting on it.");
        return ok(text.join("\n"), {
          url,
          verdict: s.verdict,
          cause: s.cause,
          status: s.status,
          detail: s.detail,
          finalUrl: s.finalUrl ?? null,
          capture: plainCapture(capture),
        });
      }),
  );

  server.registerTool(
    "raise_page",
    {
      title: "Raise an archived page",
      description:
        "Find the Wayback Machine capture of a URL closest to a given year (default: the most recent good copy) and return the archive URL " +
        "plus a Necronet link (necronet-nu.vercel.app) that shows the page with its images and links rewired to the same era. " +
        "Works for pages that are long dead, e.g. http://geocities.com/Area51/ in 1999. Does not check whether the live page still exists.",
      inputSchema: {
        url: z.string().min(1).describe("The page URL, e.g. http://geocities.com/Area51/"),
        year: z
          .string()
          .regex(/^\d{4,14}$/, "Use a year like 1999, or a longer Wayback timestamp prefix (YYYYMMDD...).")
          .optional()
          .describe("Year (e.g. '1999') or a timestamp prefix like '19990315'. Omit for the latest copy."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ url, year }) =>
      guard(async () => {
        const sdk = await loadSdk();
        const target = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `http://${url}`;
        const capture = await sdk.findCapture(target, year ? { closestTo: padTimestamp(year) } : {});
        if (!capture) return ok(`No archived copy of ${target}. Nothing to raise.`, { url: target, year: year ?? null, capture: null });
        const when = `${capture.ts.slice(0, 4)}-${capture.ts.slice(4, 6)}-${capture.ts.slice(6, 8)}`;
        const text = [`Closest capture of ${capture.original}: ${when}${year && !capture.ts.startsWith(year.slice(0, 4)) ? ` (nothing kept from ${year.slice(0, 4)})` : ""}`, `wayback: ${capture.archiveUrl}`, `raise it: ${capture.necronetUrl}`];
        return ok(text.join("\n"), { url: target, year: year ?? null, capture: { ...plainCapture(capture), original: capture.original } });
      }),
  );

  return server;
}
