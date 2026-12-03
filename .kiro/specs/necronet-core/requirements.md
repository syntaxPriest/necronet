# Requirements — Necronet core

## Introduction
Necronet lets anyone bring a dead website back to life from the Wayback Machine, browse it as it was, see what was repaired, and optionally view a modern rebuild.

## Requirement 1: Diagnose a URL
**User story:** As a visitor with a broken link, I want to know whether the site is really dead and what the archive holds, so that I can choose which moment to raise.

### Acceptance criteria
1. WHEN the user submits a URL without a scheme THEN the system SHALL treat it as `http://`.
2. WHEN the user submits a non-web URL (ftp:, javascript:, etc.) THEN the system SHALL reject it with a plain-language error.
3. WHEN a URL is submitted THEN the system SHALL check the live site and report one of: alive, HTTP error, DNS gone, timeout, refused, or redirected away.
4. IF a deep URL now redirects to another host or to the bare homepage THEN the system SHALL report it as dead and name where it redirects.
5. WHEN a URL is submitted THEN the system SHALL list archived HTML captures with HTTP 200, at most one per month.
6. IF the archive has no captures THEN the system SHALL say there is nothing to raise.
7. WHEN captures exist THEN the system SHALL preselect the year with the most captures.
8. WHEN the server responds but Node's HTTP client throws `UND_ERR_HEADERS_OVERFLOW` (oversized response headers) THEN the system SHALL treat the link as alive with cause `guarded`, because the server did answer.

## Requirement 2: Raise a page faithfully
**User story:** As a visitor, I want the archived page to work like it did, so that I can actually use it.

### Acceptance criteria
1. WHEN a capture is raised THEN the system SHALL fetch the original bytes (`id_`) with no Wayback toolbar.
2. WHEN decoding THEN the system SHALL use header charset, then meta charset, then windows-1252.
3. WHEN rewriting THEN every image, background, stylesheet, script, embed, object, param movie, audio/video source and bgsound SHALL resolve through the asset proxy at the capture's timestamp.
4. WHEN rewriting THEN every page link, image-map area, frame and iframe SHALL resolve through the raise endpoint at the same timestamp.
5. WHEN rewriting THEN `javascript:`, `mailto:`, `data:` and `#` references SHALL be left unchanged.
6. WHEN a page is raised twice THEN the second pass SHALL change no URLs (idempotency).
7. WHEN CSS contains `url()` or `@import` THEN the system SHALL rewrite them, preserving quoting.
8. WHEN a SWF is present THEN the system SHALL inject Ruffle so the Flash content plays.
9. WHEN the page contains `<blink>` THEN it SHALL blink again.
10. WHEN the page contains forms THEN the system SHALL disable them, because the original servers are gone.
11. WHEN the page contains Java applets THEN the system SHALL replace each with a visible tombstone label.
12. WHEN old JavaScript throws THEN the system SHALL swallow the error, keep the page running, and report it to the shell.

## Requirement 3: Isolation and safety
1. Raised pages SHALL run in a sandboxed iframe without same-origin access to the Necronet app.
2. The server SHALL only proxy requests to the Wayback Machine.
3. Timestamps SHALL be digits only (4–14), and URLs SHALL be http(s).

## Requirement 4: Autopsy report
1. WHEN a page loads THEN the system SHALL show counts for every repair type, the detected encoding, and the JS errors caught.
2. The counts SHALL come from the actual rewrite, not estimates.

## Requirement 5: Time travel and graveyard
1. WHILE viewing a raised page THEN the user SHALL be able to jump to any other archived year from a scrubber.
2. WHEN a page loads THEN the system SHALL add it to a local Graveyard (this browser only) for one-click re-raising.

## Requirement 6: Reborn (modern rebuild)
1. WHEN the user chooses Reborn THEN the system SHALL stream a Claude-generated modern page into the view as it is written.
2. The rebuild SHALL keep all real text, images and links, and SHALL NOT invent content.
3. IF page text exceeds the input limit THEN the system SHALL say so in the rebuild instead of silently dropping it.
4. IF no API key is configured THEN the system SHALL show a clear setup message.

## Requirement 8: Link-rot healer
**User story:** As a blogger, Wikipedia editor or docs maintainer, I want to scan a live page for dead outbound links and get ready-made archive replacements, so that I can fix broken citations without checking each URL by hand.

### Acceptance criteria
1. WHEN the user submits a URL to the healer THEN the system SHALL fetch that page, extract outbound http(s) links to other registrable domains, deduplicate them, skip same-page anchors and non-http schemes, and cap the set at 60 links. Same-site links — where the link's registrable domain matches the page's registrable domain — SHALL be excluded by default, because link rot lives in outbound citations, not in a site's own navigation. The registrable domain is the last two hostname labels, or the last three when the second-to-last label is a common second-level suffix (co, com, org, net, ac, gov, edu, ne) and the TLD is exactly two letters (e.g. example.co.uk). Links to known archive hosts (web.archive.org, archive.org, archive.today, archive.ph) SHALL always be excluded, since those are already archived copies. Before applying the cap, links SHALL be ranked so that links inside citation and main-content elements (cite, .reference, .references, .reflist, article, main, [role=main], #content, #mw-content-text, .post, .entry-content) are kept first, and links inside navigation and language elements (nav, header, footer, aside, links with an hreflang attribute, .interlanguage-link, #p-lang) are kept last. Document order is preserved within each rank.
2. WHEN extracting links THEN the system SHALL resolve relative URLs against the submitted page's URL before deduplication.
3. WHEN links have been extracted THEN the system SHALL check the vitality of each link using `checkVitals`, running at most 8 checks concurrently so it does not hammer servers.
4. WHEN a link's cause of failure is definite (dns, refused, http-error) THEN the system SHALL classify it as dead and find the nearest good Wayback capture.
5. WHEN a link's cause of failure is ambiguous (timeout, unknown) THEN the system SHALL classify it as uncertain and find the nearest good Wayback capture; uncertain links SHALL be displayed in a separate collapsed section and SHALL NOT be included in exports.
6. WHEN a nearest capture exists THEN the system SHALL provide a Necronet resurrection link in the format `/?url=<url>&ts=<ts>` and the direct archive URL `https://web.archive.org/web/<ts>/<url>`.
7. WHEN results are returned THEN live links SHALL be reported as a summary count, not individually listed.
8. WHEN the user requests an export THEN the system SHALL generate and download a CSV file containing: dead URL, archive replacement URL, and cause of death — without a server round-trip. Only definitively dead links are included; uncertain links are excluded.
9. WHEN the user requests a Markdown export THEN the system SHALL generate and download a `.md` file with a table of dead URL, replacement link and cause, without a server round-trip. Only definitively dead links are included.
10. WHEN the submitted URL is invalid or unreachable THEN the system SHALL report a plain-language error.
11. WHEN no dead links are found THEN the system SHALL say so plainly.

## Requirement 7: Shareable resurrections
**User story:** As a visitor who has raised a page, I want to copy a direct link to that exact resurrection so that I can share it with someone who can open it without any manual steps.

### Acceptance criteria
1. WHEN the application loads with `url` and `ts` query parameters THEN the system SHALL raise that capture directly, skipping the crypt and diagnosis screens.
2. WHEN the user raises a page THEN the system SHALL update the browser address bar to `/?url=<url>&ts=<ts>` using `history.replaceState`, without triggering a navigation.
3. WHEN the user scrubs to a different year THEN the system SHALL update the address bar to reflect the new timestamp.
4. WHEN the raised page posts a navigation message THEN the system SHALL update the address bar to reflect the new URL and timestamp.
5. WHEN the user is in the raised view THEN the system SHALL show a "Copy link" button in the HUD.
6. WHEN the user activates the "Copy link" button THEN the system SHALL copy the current resurrection URL to the clipboard and briefly show "Copied" feedback.
7. The query parameters SHALL use the same format accepted by the raise endpoint: `ts` is 4–14 digits and `url` is an http(s) URL.

## Requirement 9: Developer SDK
**User story:** As a developer, I want to run `npx necronet scan` against my project's built HTML, Markdown docs and README to find dead outbound links, and use `--fix` to rewrite them to Wayback Machine copies automatically, so that I can keep my documentation accurate without manually checking every URL.

### Acceptance criteria
1. WHEN the user runs `necronet scan <paths…>` THEN the system SHALL discover and scan every `.html`, `.htm`, `.md` and `.mdx` file under each path, recursing into subdirectories but skipping `node_modules`, `.git`, and any directory whose name starts with `.`.
2. WHEN a path argument is a URL (`http://` or `https://`) THEN the system SHALL fetch the page at that URL and extract its outbound links.
3. WHEN scanning a file THEN the system SHALL report each extracted link with its source file path and 1-based line number.
4. WHEN extracting links THEN the system SHALL skip links whose host is `localhost`, `127.x.x.x`, any address in the RFC-1918 private ranges (`10.x`, `172.16–31.x`, `192.168.x`), `::1`, any hostname ending in `.local` or `.test`, any hostname ending in `.example`, and `example.com`, `example.org`, `example.net`.
5. WHEN the user passes one or more `--ignore <pattern>` options THEN the system SHALL skip any URL that matches the supplied glob or substring pattern, in addition to the built-in ignores.
6. WHEN checking a link THEN the system SHALL apply the same vitality rules as the healer: HTTP responses with status 401, 403, 429, or 999 and network errors whose server did answer count as alive (guarded); timeouts count as unconfirmed and are never classified as dead; a link is dead only when the failure is definite (DNS gone, connection refused, or an HTTP error whose server sent a clear error response).
7. WHEN the scan completes THEN the system SHALL report each link's verdict as one of: `alive`, `dead`, or `unconfirmed`.
8. WHEN the user runs with `--fix` THEN the system SHALL rewrite each confirmed-dead link in-place to the nearest Wayback Machine capture URL, modifying only link targets in HTML attribute values (`href`, `src`) and Markdown link targets, image targets, autolinks, reference definitions, and bare URLs — never text inside Markdown fenced code blocks (``` or ~~~), indented code blocks, or inline `code spans`.
9. WHEN applying a fix THEN the system SHALL match the URL exactly and SHALL NOT replace a URL that is a prefix of a longer URL (`https://a.com/x` must not alter `https://a.com/xyz`).
10. WHEN the user runs with `--ci` THEN the system SHALL exit with code `0` if no dead links were found, code `1` if any dead links were found, and code `2` on a usage or configuration error.
11. WHEN the user runs with `--json` THEN the system SHALL write a JSON array to stdout, each entry containing `url`, `file`, `line`, `kind`, and `verdict` (`"alive"` | `"dead"` | `"unconfirmed"`), plus `archiveUrl` (string | null) for dead entries.
