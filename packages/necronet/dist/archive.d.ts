export type Capture = {
    /** 14-digit Wayback timestamp, e.g. 20190405123000. */
    ts: string;
    /** The URL as the archive recorded it. */
    original: string;
    /** A link that opens the archived copy. */
    archiveUrl: string;
    /** A link that raises the page in Necronet, with working images and links. */
    necronetUrl: string;
};
export type ArchiveOptions = {
    /** Find the capture closest to this moment (YYYYMMDDhhmmss prefix). Defaults to now, which means "the last good copy". */
    closestTo?: string;
    timeoutMs?: number;
    fetch?: typeof fetch;
    /** Overridable for tests. */
    cdxEndpoint?: string;
};
export declare function waybackUrl(ts: string, url: string): string;
export declare function necronetUrl(ts: string, url: string): string;
export declare function nowTimestamp(date?: Date): string;
/** Pure: parses a CDX JSON response (header row + data rows) into the first capture, if any. */
export declare function parseCdx(text: string, requested: string): Capture | null;
/**
 * The capture closest to `closestTo` (default: now) that the archive recorded as a successful
 * HTML-or-anything 200. Returns null when the archive never kept the page or doesn't answer.
 */
export declare function findCapture(url: string, options?: ArchiveOptions): Promise<Capture | null>;
