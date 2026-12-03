// Public API. See README.md for examples.
export { scan, fixReport, collectFiles, registrableDomain, SCANNED_EXTENSIONS } from "./scan.ts";
export type { Report, LinkResult, Occurrence, ScanOptions, FixResult } from "./scan.ts";
export { checkUrl, checkUrls, judgeStatus, judgeError, isSoft404, isGuarded } from "./check.ts";
export type { LinkStatus, Verdict, Cause, CheckOptions, CheckManyOptions } from "./check.ts";
export { findCapture, waybackUrl, necronetUrl } from "./archive.ts";
export type { Capture, ArchiveOptions } from "./archive.ts";
export { extractHtmlLinks, isIgnoredHost } from "./links.ts";
export type { LinkRef } from "./links.ts";
export { extractMarkdownLinks } from "./markdown.ts";
export { applyFixes } from "./fix.ts";
