/**
 * markdown.ts — Link extraction from Markdown source.
 *
 * Pure module: no network access, no file I/O.
 *
 * Extracts http(s) URLs from:
 *   - Inline links:          [text](url "title")
 *   - Inline images:         ![alt](url)
 *   - Angle autolinks:       <https://...>
 *   - Reference definitions: [id]: url "title"
 *   - Bare https?:// URLs in prose
 *
 * Skips content inside:
 *   - Fenced code blocks (``` or ~~~)
 *   - Indented code blocks (4-space / tab indent, simplified)
 *   - Inline code spans (`...`)
 */
import { type LinkRef } from "./links.ts";
export type { LinkRef };
export declare function stripCodeSpans(line: string): string;
export interface FenceState {
    inFence: boolean;
    fenceChar: string;
    fenceLen: number;
}
export declare function opensFence(line: string): FenceState | null;
export declare function closesFence(line: string, state: FenceState): boolean;
export declare function isIndentedCode(line: string): boolean;
export type UrlSpan = {
    start: number;
    end: number;
    url: string;
};
/**
 * Every URL in one Markdown line (with code spans already blanked out), with
 * its exact character range: reference definitions, inline link and image
 * targets (balanced parentheses allowed, as in CommonMark), angle autolinks,
 * then bare URLs in what is left. Trailing punctuation and an unbalanced ")"
 * are stripped from bare URLs only.
 */
export declare function urlSpansInLine(line: string): UrlSpan[];
export declare function extractMarkdownLinks(md: string, file?: string): LinkRef[];
