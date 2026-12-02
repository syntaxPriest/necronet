# Design — Necronet core

## Overview
Four Next.js API routes and one full-screen client stage. All archive access happens server-side so the browser never hits CORS walls, and raised pages run in an opaque-origin sandbox.

```mermaid
flowchart LR
  U[User] -->|URL| P[/api/probe/]
  P -->|vitals| LIVE[(live site)]
  P -->|CDX index| WB[(web.archive.org)]
  U -->|pick month| R[/api/raise/]
  R -->|id_ capture| WB
  R --> RW[resurrectHtml]
  RW -->|rewired HTML| IF[sandboxed iframe]
  IF -->|img/css/js/swf| A[/api/asset/]
  A -->|id_ capture| WB
  IF -->|postMessage nav+autopsy+errors| SHELL[Necronet shell]
  SHELL -->|Reborn| M[/api/modernize/]
  M -->|extractEssence + prompt| CL[(Claude)]
  CL -->|streamed HTML| SHELL
```

## Components
- **`lib/wayback.ts`**: `normalizeUrl`, `checkVitals` (incl. `movedAway`), `listSnapshots` (CDX, `collapse=timestamp:6`), `fetchCapture` (follows Wayback's nearest-capture redirect and parses the real timestamp and original URL back out of the final URL), `decodeHtml`.
- **`lib/rewrite.ts`**: `resurrectHtml` walks the DOM with cheerio and rewrites each attribute class (see Requirement 2.3–2.4), counting into an `Autopsy`. It injects a small runtime (error swallowing + `postMessage`), blink CSS, and Ruffle when SWFs are present. `rewriteCss` handles `url()`/`@import`. `extractEssence` produces title, palette, images, links and text for Reborn.
- **`/api/raise`**: non-HTML captures redirect to `/api/asset`. Missing captures return a styled tombstone page.
- **`/api/asset`**: serves bytes with long immutable caching and `ACAO: *`; fixes the SWF content type; rewrites CSS.
- **`/api/modernize`**: streams `claude-opus-5-5` text deltas straight to the client (`effort: low`, server-side fallbacks on).
- **`app/page.tsx`**: phases `idle → probing → diagnosed → raising → raised`. HUD (back, address, As it was/Reborn, Autopsy, Graveyard), right/left drawers, bottom time scrubber.

## Key decisions
- **`id_` captures, not the Wayback viewer**: raw bytes, so we control every rewrite and no toolbar appears.
- **Rewrite to our own proxy, not to web.archive.org directly**: same-origin assets, CSS rewriting, SWF type fixes, and one place to add caching.
- **Autopsy embedded in the injected runtime**: the sandboxed iframe can't expose response headers, so the page reports its own repairs on load.

## Correctness properties (property-based tested)
1. Every relative image resolves to `assetPath(ts, absolute)`.
2. Page links go through raise; asset links go through asset.
3. Idempotency: raising a raised page rewrites nothing.
4. Ignored schemes are never touched.
5. CSS rewriting preserves quote style.
6. Ruffle appears if and only if Flash is present.
7. `normalizeUrl` accepts bare domains and rejects non-web schemes.
