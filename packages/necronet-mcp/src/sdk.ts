// Loads the Necronet SDK. Prefers the built package (`necronet` via the file: dependency);
// falls back to the SDK's TypeScript source in the monorepo, which needs a Node that can
// strip types (22.6+ with --experimental-strip-types, 23.6+ by default).
// The types below mirror packages/necronet/src so this package compiles on its own.

export type Verdict = "alive" | "dead" | "unconfirmed";

export type Capture = { ts: string; original: string; archiveUrl: string; necronetUrl: string };

export type LinkStatus = {
  url: string;
  verdict: Verdict;
  cause: string;
  status: number | null;
  detail: string;
  finalUrl?: string;
};

export type Occurrence = { file?: string; page?: string; line: number };

export type LinkResult = LinkStatus & { occurrences: Occurrence[]; capture?: Capture | null };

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

export type Sdk = {
  scan(targets: string[], opts?: { ignore?: RegExp[]; archive?: boolean; includeInternal?: boolean }): Promise<Report>;
  fixReport(report: Report, opts?: { dryRun?: boolean }): Promise<{ file: string; changed: number }[]>;
  checkUrl(url: string, opts?: { timeoutMs?: number }): Promise<LinkStatus>;
  findCapture(url: string, opts?: { closestTo?: string }): Promise<Capture | null>;
  necronetUrl(ts: string, url: string): string;
};

let cached: Promise<Sdk> | undefined;

export function loadSdk(): Promise<Sdk> {
  cached ??= (async () => {
    const pkg = "necronet"; // a variable, so tsc doesn't look for the package's types
    try {
      return (await import(pkg)) as Sdk;
    } catch (first) {
      const source = new URL("../../necronet/src/index.ts", import.meta.url).href;
      try {
        return (await import(source)) as Sdk;
      } catch (second) {
        throw new Error(
          `Could not load the Necronet SDK. Build packages/necronet (npm run build), or run this server with ` +
            `node --experimental-strip-types. (${(first as Error).message}; ${(second as Error).message})`,
        );
      }
    }
  })();
  return cached;
}
