import { type CheckManyOptions, type LinkStatus } from "./check.ts";
import { type Capture } from "./archive.ts";
export declare const SCANNED_EXTENSIONS: string[];
export type Occurrence = {
    file?: string;
    page?: string;
    line: number;
};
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
    onPhase?: (phase: "collect" | "check" | "archive", info: {
        files?: number;
        links?: number;
    }) => void;
};
export declare function registrableDomain(hostname: string): string;
export declare function isUrl(target: string): boolean;
/** Every scannable file under the targets, skipping dependency, build-cache and hidden folders. */
export declare function collectFiles(targets: string[]): Promise<string[]>;
/** Scans files, folders and live URLs. Never throws for a bad link; throws only for a missing target. */
export declare function scan(targets: string[], opts?: ScanOptions): Promise<Report>;
export type FixResult = {
    file: string;
    changed: number;
};
/** Rewrites confirmed-dead links that have an archived copy, in the files where they were found. */
export declare function fixReport(report: Report, opts?: {
    dryRun?: boolean;
}): Promise<FixResult[]>;
