// Public API. See README.md for examples.
export { scan, fixReport, collectFiles, registrableDomain, SCANNED_EXTENSIONS } from "./scan.js";
export { checkUrl, checkUrls, judgeStatus, judgeError, isSoft404, isGuarded } from "./check.js";
export { findCapture, waybackUrl, necronetUrl } from "./archive.js";
export { extractHtmlLinks, isIgnoredHost } from "./links.js";
export { extractMarkdownLinks } from "./markdown.js";
export { applyFixes } from "./fix.js";
