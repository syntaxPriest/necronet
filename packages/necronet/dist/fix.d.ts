/**
 * fix.ts — In-place URL rewriting for HTML and Markdown sources.
 *
 * Pure module: no network access, no file I/O.
 *
 * applyFixes(source, kind, replacements) rewrites every dead URL to its
 * Wayback Machine copy wherever it appears as a link target.  It never
 * touches text content, code blocks, code spans, or URLs that are prefixes
 * of longer URLs in the source.
 */
export interface FixResult {
    output: string;
    changed: number;
}
/**
 * Replace each key in `replacements` with its value, only where the key
 * appears as a link target (HTML attribute values or Markdown link targets).
 *
 * HTML mode:  rewrites href/src attribute values in place using source offsets.
 * Markdown mode:  rewrites inline links, images, angle autolinks, reference
 *                 definitions, and bare URLs — never inside code blocks or spans.
 *
 * A URL is replaced only when it matches exactly (not as a prefix of a longer URL).
 */
export declare function applyFixes(source: string, kind: "html" | "markdown", replacements: Map<string, string>): FixResult;
