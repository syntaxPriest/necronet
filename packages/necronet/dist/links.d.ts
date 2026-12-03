/**
 * links.ts — HTML link extraction and host-ignore logic.
 *
 * Pure module: no network access, no file I/O.
 */
export interface LinkRef {
    url: string;
    file?: string;
    line: number;
    kind: "html" | "markdown";
}
export declare function isArchiveHost(hostname: string): boolean;
/**
 * Returns true when the URL's host should be silently skipped:
 * localhost, private IPv4 ranges, IPv6 loopback, .local/.test/.example TLDs,
 * and the literal example.{com,org,net} domains.
 *
 * Pass `extraPatterns` for additional user-supplied --ignore regexes.
 */
export declare function isIgnoredHost(url: string, extraPatterns?: RegExp[]): boolean;
export declare function extractHtmlLinks(html: string, opts?: {
    base?: string;
    file?: string;
}): LinkRef[];
