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
- **`lib/wayback.ts`**: `normalizeUrl`, `checkVitals` (incl. `movedAway` and `classifyFetchError` — a pure function that maps error name + undici code to a Vitals verdict; `UND_ERR_HEADERS_OVERFLOW` is treated as alive/guarded because the server did answer), `listSnapshots` (CDX, `collapse=timestamp:6`), `fetchCapture` (follows Wayback's nearest-capture redirect and parses the real timestamp and original URL back out of the final URL), `decodeHtml`.
- **`lib/rewrite.ts`**: `resurrectHtml` walks the DOM with cheerio and rewrites each attribute class (see Requirement 2.3–2.4), counting into an `Autopsy`. It injects a small runtime (error swallowing + `postMessage`), blink CSS, and Ruffle when SWFs are present. `rewriteCss` handles `url()`/`@import`. `extractEssence` produces title, palette, images, links and text for Reborn.
- **`/api/raise`**: non-HTML captures redirect to `/api/asset`. Missing captures return a styled tombstone page.
- **`/api/asset`**: serves bytes with long immutable caching and `ACAO: *`; fixes the SWF content type; rewrites CSS.
- **`/api/modernize`**: streams `claude-opus-5-5` text deltas straight to the client (`effort: low`, server-side fallbacks on).
- **`app/page.tsx`**: phases `idle → probing → diagnosed → raising → raised`. HUD (back, address, As it was/Reborn, Autopsy, Graveyard), right/left drawers, bottom time scrubber.

## Key decisions
- **`id_` captures, not the Wayback viewer**: raw bytes, so we control every rewrite and no toolbar appears.
- **Rewrite to our own proxy, not to web.archive.org directly**: same-origin assets, CSS rewriting, SWF type fixes, and one place to add caching.
- **Autopsy embedded in the injected runtime**: the sandboxed iframe can't expose response headers, so the page reports its own repairs on load.

## Shareable resurrections

Deep links and address-bar sync are handled entirely in `app/page.tsx` with no extra routes or server changes.

**Deep link boot sequence:** A `useEffect(() => { … }, [])` runs once on mount and reads `window.location.search` directly, avoiding `useSearchParams` (which requires a Suspense boundary for static builds). If both `url` and `ts` are present and `ts` matches `/^\d{4,14}$/`, the effect calls `raise({ ts, original: url, length: 0 })` immediately, sending the app straight to `raising → raised` and bypassing the crypt and diagnosis screens.

**Address bar sync:** `history.replaceState` is called in three places — after the postMessage `nav` handler updates `current`, after the time-scrubber fires a new `frameSrc`, and after `raise()` resolves — so the URL always reflects the visible capture. The address is kept as `/?url=<encoded-url>&ts=<ts>`. On `back()`, `history.replaceState` clears the params so the crypt URL (`/`) is restored.

**Copy link button:** A `copied` boolean state drives a "Copy link" / "Copied" toggle in the HUD. Clicking it calls `navigator.clipboard.writeText(window.location.href)` and sets `copied` to `true`; a 2 s timeout resets it. The button only appears in the `raised` phase.

## Link-rot healer

A self-contained page at `/heal` and an API route at `/api/heal`.

```mermaid
flowchart LR
  U[User] -->|page URL| H[/api/heal/]
  H -->|fetch HTML| LIVE[(live page)]
  H --> EX[extractLinks\nlib/heal.ts]
  EX -->|up to 60 outbound http/s links| CK[checkVitals ×N\nconcurrency 8]
  CK -->|dead link| NG[nearestGoodCapture]
  NG -->|snapshot| WB[(web.archive.org)]
  H -->|JSON HealResult| PAGE[app/heal/page.tsx]
  PAGE -->|client-side Blob| DL[CSV / Markdown download]
```

**Data flow:**

1. `GET /api/heal?url=<url>` — the route validates the URL with `normalizeUrl`, fetches the page HTML (7 s timeout, following redirects), and passes the raw HTML plus the final resolved URL to `extractLinks` in `lib/heal.ts`.
2. `extractLinks(html, base, capOrOptions?)` — pure function (no network). Uses cheerio to collect every `<a href>` with an http/s scheme, resolves each against `base`, deduplicates, and applies these filters and ordering rules:
   - Same-page anchors (`#`-only fragments that resolve back to `base`) are skipped.
   - **Same-site links** — where the link's registrable domain matches `base`'s registrable domain — are skipped by default. The registrable domain is the last two hostname labels, or the last three when the second-to-last label is a common SLD suffix (co, com, org, net, ac, gov, edu, ne) and the TLD is exactly two letters. This means `fr.wikipedia.org` and `en.wikipedia.org` are treated as the same site. Pass `{ includeSameSite: true }` to include them.
   - **Archive hosts** (`web.archive.org`, `archive.org`, `archive.today`, `archive.ph`, and variants) are always skipped — they are archived copies, not candidates for rot.
   - **Ranking before the cap:** candidates are sorted into three priority bands before the 60-link cap is applied. Rank 0 (kept first): links inside `cite`, `.reference`, `.references`, `.reflist`, `article`, `main`, `[role=main]`, `#content`, `#mw-content-text`, `.post`, `.entry-content`. Rank 2 (kept last): links inside `nav`, `header`, `footer`, `aside`, links with an `hreflang` attribute, and links inside `.interlanguage-link` or `#p-lang`. Rank 1 is everything else. Document order is preserved within each rank. This ensures the cap keeps real citations rather than language-switcher links.
3. The route fans out `checkVitals` over all extracted links with a concurrency of 8 (a simple semaphore: a counter + a queue of pending promises). Links are then split into two buckets:
   - **Dead** (definite): `cause` is `dns`, `refused`, or `http-error`. The server is unambiguously gone.
   - **Uncertain**: `cause` is `timeout` or `unknown`. The server may be slow, rate-limiting bots, or temporarily unreachable. These are shown in a collapsed UI section and excluded from exports.
   Both buckets call `nearestGoodCapture` with the current timestamp (14-digit ISO-ish date at request time).
4. The route returns one JSON object:

```ts
type HealResult = {
  scanned: number;           // total links extracted
  live: number;              // alive (cause === "ok" or "guarded")
  dead: DeadLink[];          // definite: dns, refused, http-error
  uncertain: DeadLink[];     // ambiguous: timeout, unknown
};
type DeadLink = {
  url: string;
  cause: string;             // from Vitals.cause
  detail: string;            // from Vitals.detail
  ts: string | null;         // nearest good capture timestamp, null if none
  archiveUrl: string | null; // https://web.archive.org/web/<ts>/<url>
  necronetUrl: string | null; // /?url=<url>&ts=<ts>
};
```

5. `app/heal/page.tsx` is a client component in the same dark-crypt design language. It renders dead links as a table with a "Raise it" link and a summary row for live links. Uncertain links appear in a collapsed section titled "No pulse detected, but not confirmed dead". Two export buttons produce client-side `Blob` downloads (no server round-trip) using only `dead`, never `uncertain`:
   - **CSV**: `dead_url,archive_url,cause` with a header row.
   - **Markdown**: a `| Dead URL | Replacement | Cause |` table.

**`lib/heal.ts` public API:**
```ts
export interface ExtractLinksOptions {
  cap?: number;              // default 60
  includeSameSite?: boolean; // default false
}
export function getRegistrableDomain(hostname: string): string
export function linkRank(el: AnyNode, $: CheerioAPI): 0 | 1 | 2
export function extractLinks(
  html: string,
  base: string,
  capOrOptions?: number | ExtractLinksOptions,
): string[]
```
Pure, no network. `getRegistrableDomain` and `linkRank` are exported for testing. By default `extractLinks` returns only outbound links (registrable domain differs from `base`'s registrable domain), ranked so citation and content links are preferred over nav and language links before the cap is applied.

**Concurrency helper** lives inside `app/api/heal/route.ts`, not in `lib/`, because it uses network calls and belongs with the route.

## Correctness properties (property-based tested)
1. Every relative image resolves to `assetPath(ts, absolute)`.
2. Page links go through raise; asset links go through asset.
3. Idempotency: raising a raised page rewrites nothing.
4. Ignored schemes are never touched.
5. CSS rewriting preserves quote style.
6. Ruffle appears if and only if Flash is present.
7. `normalizeUrl` accepts bare domains and rejects non-web schemes.
