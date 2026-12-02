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
