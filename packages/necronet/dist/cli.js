// necronet: find dead links in your project and raise them from the Wayback Machine.
import path from "node:path";
import { scan, fixReport } from "./scan.js";
const VERSION = "0.1.0";
const HELP = `necronet ${VERSION}: every dead link deserves a second life.

Usage
  necronet scan [paths or URLs...]   Check every outbound link (default: current folder)

Options
  --fix               Replace confirmed-dead links with their Wayback Machine copies
  --dry-run           With --fix, show what would change without writing
  --ci                Exit 1 when dead links are found (for CI)
  --json              Print the full report as JSON
  --ignore <regex>    Skip URLs matching this pattern (repeatable)
  --internal          When scanning a URL, also check links to the same site
  --timeout <ms>      Per-request timeout (default 10000)
  --concurrency <n>   Links checked at once (default 8, at most 2 per host)
  --no-archive        Don't look up archived copies
  -h, --help          Show this help
  -v, --version       Show the version

Scans .html, .htm, .md, .mdx and .markdown files. Skips node_modules, .git and hidden folders,
plus localhost, private IPs and example.com. Timeouts and server errors are reported as
"unconfirmed", never dead, so CI only fails on links that are really gone.

Exit codes: 0 clean, 1 dead links found (with --ci), 2 usage or scan error.`;
export class UsageError extends Error {
}
export function parseArgs(argv) {
    const a = { command: "", targets: [], fix: false, dryRun: false, ci: false, json: false, ignore: [], internal: false, archive: true };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const v = argv[++i];
            if (v === undefined)
                throw new UsageError(`${arg} needs a value`);
            return v;
        };
        switch (arg) {
            case "-h":
            case "--help":
                return "help";
            case "-v":
            case "--version":
                return "version";
            case "--fix":
                a.fix = true;
                break;
            case "--dry-run":
                a.dryRun = true;
                break;
            case "--ci":
                a.ci = true;
                break;
            case "--json":
                a.json = true;
                break;
            case "--internal":
                a.internal = true;
                break;
            case "--no-archive":
                a.archive = false;
                break;
            case "--ignore":
                try {
                    a.ignore.push(new RegExp(value()));
                }
                catch (e) {
                    throw new UsageError(`--ignore: ${e.message}`);
                }
                break;
            case "--timeout":
                a.timeout = Number(value());
                if (!(a.timeout > 0))
                    throw new UsageError("--timeout must be a positive number of milliseconds");
                break;
            case "--concurrency":
                a.concurrency = Number(value());
                if (!Number.isInteger(a.concurrency) || a.concurrency < 1)
                    throw new UsageError("--concurrency must be a whole number above 0");
                break;
            default:
                if (arg.startsWith("-"))
                    throw new UsageError(`Unknown option ${arg}`);
                if (!a.command)
                    a.command = arg;
                else
                    a.targets.push(arg);
        }
    }
    if (!a.command)
        return "help";
    if (a.command !== "scan")
        throw new UsageError(`Unknown command "${a.command}". Try: necronet scan .`);
    if (!a.targets.length)
        a.targets = ["."];
    if (a.fix && a.archive === false)
        throw new UsageError("--fix needs archived copies; drop --no-archive");
    return a;
}
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint("31");
const yellow = paint("33");
const green = paint("32");
const dim = paint("2");
const bold = paint("1");
function where(r) {
    const spots = r.occurrences.map((o) => (o.file ? `${path.relative(process.cwd(), o.file) || o.file}:${o.line}` : `${o.page}`));
    const shown = spots.slice(0, 3).join(", ");
    return spots.length > 3 ? `${shown} +${spots.length - 3} more` : shown;
}
function date(ts) {
    return `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`;
}
export function formatReport(report) {
    const lines = [""];
    for (const r of report.dead) {
        lines.push(`  ${red("✕ dead")}         ${bold(r.url)}`);
        lines.push(`                 ${dim(r.detail)} · ${dim(where(r))}`);
        lines.push(r.capture
            ? `                 ${green("↳ raised")} ${dim(date(r.capture.ts))}  ${r.capture.archiveUrl}`
            : `                 ${dim("↳ the archive never kept a copy")}`);
    }
    for (const r of report.unconfirmed) {
        lines.push(`  ${yellow("? unconfirmed")}  ${r.url}`);
        lines.push(`                 ${dim(r.detail)} · ${dim(where(r))}`);
    }
    const secs = (report.durationMs / 1000).toFixed(1);
    const deadCount = report.dead.length;
    const summary = [
        `${report.checked} checked`,
        green(`${report.alive} alive`),
        deadCount ? red(`${deadCount} dead`) : `0 dead`,
        report.unconfirmed.length ? yellow(`${report.unconfirmed.length} unconfirmed`) : `0 unconfirmed`,
        `${secs}s`,
    ].join(dim(" · "));
    if (lines.length > 1)
        lines.push("");
    lines.push(`  ${summary}`);
    if (!deadCount && !report.unconfirmed.length)
        lines.push(`  ${green("Every link still has a pulse.")}`);
    return lines.join("\n");
}
export async function main(argv) {
    let args;
    try {
        args = parseArgs(argv);
    }
    catch (e) {
        process.stderr.write(`necronet: ${e.message}\n`);
        return 2;
    }
    if (args === "help") {
        process.stdout.write(HELP + "\n");
        return 0;
    }
    if (args === "version") {
        process.stdout.write(VERSION + "\n");
        return 0;
    }
    const progress = !args.json && process.stderr.isTTY;
    const status = (s) => progress && process.stderr.write(`\r\x1b[2K  ${dim(s)}`);
    let report;
    try {
        if (!args.json)
            process.stdout.write(`\n  ${bold("necronet")} ${dim("· checking the pulse of every link")}\n`);
        report = await scan(args.targets, {
            ignore: args.ignore,
            includeInternal: args.internal,
            archive: args.archive,
            timeoutMs: args.timeout,
            concurrency: args.concurrency,
            onPhase: (phase, info) => {
                if (phase === "collect")
                    status(`Reading ${info.files} file${info.files === 1 ? "" : "s"}…`);
                if (phase === "archive")
                    status(`Digging ${info.links} dead link${info.links === 1 ? "" : "s"} out of the Wayback Machine…`);
            },
            onResult: (_s, done, total) => status(`Checked ${done}/${total} links…`),
        });
    }
    catch (e) {
        status("");
        if (progress)
            process.stderr.write("\r\x1b[2K");
        process.stderr.write(`necronet: ${e.message}\n`);
        return 2;
    }
    if (progress)
        process.stderr.write("\r\x1b[2K");
    let fixed = [];
    if (args.fix)
        fixed = await fixReport(report, { dryRun: args.dryRun });
    if (args.json) {
        process.stdout.write(JSON.stringify({ ...report, fixed }, null, 2) + "\n");
    }
    else {
        process.stdout.write(formatReport(report) + "\n");
        const fixable = report.dead.filter((r) => r.capture && r.occurrences.some((o) => o.file)).length;
        if (args.fix) {
            const total = fixed.reduce((n, f) => n + f.changed, 0);
            const verb = args.dryRun ? "Would replace" : "Replaced";
            process.stdout.write(total
                ? `  ${green(`${verb} ${total} dead link${total === 1 ? "" : "s"}`)} in ${fixed.map((f) => path.relative(process.cwd(), f.file)).join(", ")}\n\n`
                : `  Nothing to replace.\n\n`);
        }
        else if (fixable) {
            process.stdout.write(`  Run with ${bold("--fix")} to replace ${fixable} dead link${fixable === 1 ? "" : "s"} with archived copies.\n\n`);
        }
        else {
            process.stdout.write("\n");
        }
    }
    return args.ci && report.dead.length ? 1 : 0;
}
