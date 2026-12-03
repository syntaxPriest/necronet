export type Verdict = "alive" | "dead" | "unconfirmed";
export type Cause = "ok" | "guarded" | "not-found" | "soft-404" | "dns" | "refused" | "timeout" | "server-error" | "http-error" | "tls" | "unknown";
export type LinkStatus = {
    url: string;
    verdict: Verdict;
    cause: Cause;
    status: number | null;
    detail: string;
    /** Where the request finally landed, when it was redirected. */
    finalUrl?: string;
};
export type CheckOptions = {
    timeoutMs?: number;
    userAgent?: string;
    fetch?: typeof fetch;
};
export declare const DEFAULT_UA = "necronet-link-check/0.1 (+https://github.com/syntaxPriest/necronet)";
/** Bot walls and rate limits mean someone is home: 401, 403, 429, and non-standard codes like LinkedIn's 999. */
export declare function isGuarded(status: number): boolean;
/** Pure: turns an HTTP status (plus where a redirect landed) into a verdict. */
export declare function judgeStatus(url: string, status: number, finalUrl?: string): Omit<LinkStatus, "url">;
/** Pure: maps a fetch failure to a verdict. Only DNS and refused connections count as dead. */
export declare function judgeError(name: string, code: string): Omit<LinkStatus, "url">;
/** A deep link that lands on a bare homepage is a soft 404: the page is gone, the site just won't say so. */
export declare function isSoft404(requested: string, landed: string): boolean;
/**
 * Checks one URL. Tries HEAD first (cheap), falls back to GET when the server
 * dislikes HEAD or answers it with an error, and retries a timeout once.
 */
export declare function checkUrl(url: string, options?: CheckOptions): Promise<LinkStatus>;
/** Runs `fn` over `items` with at most `limit` in flight overall and `perHost` per hostname. */
export declare function pooled<T, R>(items: T[], limit: number, keyOf: (item: T) => string, perHost: number, fn: (item: T) => Promise<R>): Promise<R[]>;
export type CheckManyOptions = CheckOptions & {
    concurrency?: number;
    perHost?: number;
    onResult?: (status: LinkStatus, done: number, total: number) => void;
};
/** Checks many URLs politely: deduplicated, bounded concurrency, at most 2 at a time per host. */
export declare function checkUrls(urls: string[], options?: CheckManyOptions): Promise<LinkStatus[]>;
