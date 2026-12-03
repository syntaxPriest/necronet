import { type Report } from "./scan.ts";
type Args = {
    command: string;
    targets: string[];
    fix: boolean;
    dryRun: boolean;
    ci: boolean;
    json: boolean;
    ignore: RegExp[];
    internal: boolean;
    timeout?: number;
    concurrency?: number;
    archive: boolean;
};
export declare class UsageError extends Error {
}
export declare function parseArgs(argv: string[]): Args | "help" | "version";
export declare function formatReport(report: Report): string;
export declare function main(argv: string[]): Promise<number>;
export {};
