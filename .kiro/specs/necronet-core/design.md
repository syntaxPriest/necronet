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

## Ritual (task 8)

The raise sequence lasts at least 2.2 s and at most 25 s. During `phase === "raising"` a full-screen `.ritual` overlay (z-index 40) covers everything. It has three parts:

**EKG cinematic (`app/globals.css` + inline SVG in `page.tsx`)**
A single `<svg class="ritual-ekg">` spans 100 % of the viewport width with three separate `<path>` elements, each drawn in by `stroke-dashoffset` animation:
- `.ekg-flat` (0–0.35 s): a flat line from x=0 to x=480 in `--blood` red with a dashed stroke, suggesting the flatline state before intervention.
- `.ekg-shock` (0.3–0.85 s): two tall defibrillator spikes drawn in `--life` green. The largest spike is timed to coincide with the existing `.flash` overlay (a `key`-incremented `<div>` that fires immediately when `raise()` is called).
- `.ekg-beat` (0.85 s onward): two repeating heartbeat waveforms that scroll infinitely in `--life` green, fading in as the raised page appears behind.

The year (`raisingSnap.ts.slice(0, 4)`) is displayed in Instrument Serif at `clamp(72px, 16vw, 160px)`, and the URL in JetBrains Mono beneath it. Both are absolutely centred, offset upward so the EKG line reads through the lower half of the screen. A `.ritual-status` line in `--dust` appears beneath the URL after the minimum time elapses: "Still digging…" at 8 s, then "The archive is slow tonight." at 13 s.

**Timing and reveal**
`raise()` starts the iframe loading immediately by setting `frameSrc` before any timers fire; the `<section class="raised">` renders behind the z-40 overlay from the moment `raising` begins. The overlay stays up until BOTH conditions are true:
1. The iframe's `onLoad` has fired (`iframeLoadedRef`).
2. At least 2.2 s has elapsed (`minTimeElapsedRef`, set by `setTimeout`).

A `tryRevealRef` stores the reveal function so the timer callback and the `onLoad` handler share the same logic. `phaseRef` mirrors the `phase` state so the `onLoad` closure can read the current phase without stale-closure issues. When both conditions are met, the overlay gets the `.ritual-fade-out` class (CSS `opacity: 0` over 0.6 s, `pointer-events: none`), then `phase` moves to `"raised"`. A 25 s safety cap calls `tryReveal` unconditionally in case the archive never fires `onLoad`.

Scrubbing via the time scrubber sets `frameSrc` directly without going through `raise()`, so it does not reset the refs or restart the timers; `phaseRef` is `"raised"` at that point, so the iframe `onLoad` guard is a no-op.

The iframe background is `var(--void)` so the reveal never flashes white.

**Heartbeat sound (8.2)**
An optional `soundEnabled` boolean (default `false`, persisted as `necronet:sound` in `localStorage` with `try/catch`) controls a Web Audio synthesis triggered by a `useEffect` on `phase`. When `phase` becomes `"raising"` and sound is on, `playHeartbeat()` creates a fresh `AudioContext`, then schedules four `OscillatorNode + GainNode` thumps at 60→30 Hz with a sharp attack and exponential decay — two for the shock spikes (t=0.05 s, t=0.27 s) and two for the settled beat (t=0.9 s, t=1.12 s). A 🔇/🔊 button positioned `position: absolute; bottom: 24px; right: 24px` inside the `.crypt` section toggles the state.

**Reduced-motion**
`window.matchMedia("(prefers-reduced-motion: reduce)")` is read on mount and kept in a `reducedMotion` state that updates via a `change` listener. When true: the `.ritual-reduced` class is added to the overlay (CSS sets `animation: none` and `stroke-dashoffset: 0` on all three path segments, so the full trace is visible immediately as a static image), and `playHeartbeat()` is not called. The global `prefers-reduced-motion` rule in `globals.css` already collapses all other animation durations to `0.01ms`.

**Deep-link boot**
The existing `useEffect` on mount calls `raise({ ts, original: url, length: 0 })` for `/?url=…&ts=…` links. Because `raise()` now sets `raisingSnap` before transitioning to `"raising"`, the ritual overlay has the correct year and URL even on a cold load from a shared link.

## Resilience

**LRU capture cache (`lib/lru.ts` + `lib/wayback.ts`)**

`LRU<K, V>` is a generic doubly-linked-list + Map cache with O(1) get/set/delete. Two limits apply simultaneously: `maxEntries` (default 200) and `maxBytes` (default 60 MB). The byte estimate is supplied by the caller via a `sizeOf` callback; when omitted every entry counts as 1 byte. The LRU tail is evicted repeatedly until both constraints are satisfied.

`fetchCapture` maintains a `captureCache` (200 entries / 60 MB, `sizeOf = body.byteLength`). It is keyed first on the requested `ts\x00url`; on a successful fetch the resolved `ts\x00original` key is also stored so a later request at a different timestamp that resolves to the same capture hits the cache directly. Only responses with `status < 400` are cached.

`nearestGoodCapture` maintains a separate `nearestCache` (500 entries, no byte limit — `Snapshot` objects are small) with a 10-minute TTL per key. `null` results (no archive snapshot found) are cached too, so repeated requests for a dead URL don't hammer the CDX index.

The caches are module-level globals, so they live for the life of a single server instance. On Vercel, each serverless invocation starts cold, so the cache amortises only within a warm instance. That is acceptable — the goal is to absorb burst traffic on a single raise session, not long-term memoisation.

**Retry helper (`shouldRetry` + `withRetry`)**

`shouldRetry(statusOrError)` is a pure exported function: it returns `true` for HTTP 429, any 5xx status, and `AbortError` (network timeout). All other 4xx codes and non-timeout errors return `false`.

`withRetry(fn)` wraps any `() => Promise<T>`. If the promise rejects with a retryable error, or resolves to a `Response` whose status is retryable, it waits a jittered delay (uniform 300–900 ms) and calls `fn` once more. No further retries are attempted.

`listSnapshots`, `fetchCapture`, and `nearestGoodCapture` all pass their inner `timedFetch` call through `withRetry`. `checkVitals` is deliberately excluded — it checks the live web and a 429 from the target site is meaningful, not a transient archive fault.

## MIDI resurrection (task 5)

Old pages used `<bgsound src="x.mid">`, `<embed src="x.mid">`, and `<object data="x.mid">` to auto-play MIDI. No modern browser supports native MIDI playback, so `resurrectHtml` does the following:

1. **Collect** the MIDI asset URLs (already rewritten to `/api/asset?…` by the standard attribute rewriting step).
2. **Neutralise** the original elements: `<bgsound>` is removed entirely; `<embed>` and `<object>` whose `src`/`data` point to a `.mid`/`.midi` file are removed before the standard Flash/plugin loop runs (so they are never double-counted).
3. **Inject** a fixed "▶ Play the soundtrack (YYYY)" pill control at the end of `<body>`. The script tag for `html-midi-player` (loaded from jsDelivr as a pinned combined bundle with Tone.js and Magenta) is added lazily — only on the first click — to avoid loading ~3 MB on every raised page. On load it creates a `<midi-player>` element with the first MIDI URL and the `sgm_plus` soundfont, then starts it. Further clicks toggle play/stop. If the script fails to load, the button label changes to "☠ Soundtrack could not be raised".
4. **Asset route**: `/api/asset` now fixes the content-type for `.mid`/`.midi` files that Wayback serves as `application/octet-stream`, returning `audio/midi` instead (same pattern as the existing SWF fix).
5. **Autopsy**: `autopsy.midi` counts every MIDI tag found; `autopsy.midiRestored` is set to 1 when at least one MIDI URL was collected and the player control injected. The Autopsy drawer shows both rows.

**CDN pin:** `https://cdn.jsdelivr.net/combine/npm/tone@14.7.58,npm/@magenta/music@1.23.1/es6/core.js,npm/focus-visible@5,npm/html-midi-player@1.5.0`
**Soundfont:** `https://storage.googleapis.com/magentadata/js/soundfonts/sgm_plus`

## Developer SDK (`packages/necronet`)

A standalone npm package — `necronet` — that lets any project scan its own files and URLs for dead outbound links, fix them in-place, and fail CI when rot is found. It has no dependency on Next.js and no network access in its pure modules.

```
packages/necronet/src/
  links.ts       extract links from HTML (cheerio) with file + line numbers   ← task 11.2
  markdown.ts    extract links from Markdown with file + line numbers          ← task 11.2
  fix.ts         rewrite dead URLs in HTML and Markdown sources                ← task 11.3
  check.ts       vitality checker: HTTP probe + guarded/dead/unconfirmed       ← task 11.4
  archive.ts     nearest Wayback capture lookup                                ← task 11.4
  scan.ts        file-system + URL crawler; orchestrates check + archive       ← task 11.5
  cli.ts         `necronet scan` CLI, --fix, --ci, --json                      ← task 11.5
  index.ts       public JS API re-exports                                      ← task 11.5
```

### Data types

```ts
/** A link found in a source file or fetched page. */
export interface LinkRef {
  url: string;
  file?: string;   // source file path, absent for URL scans
  line: number;    // 1-based line number in the source
  kind: "html" | "markdown";
}

/** The verdict for a single link after a network check. */
export type Verdict = "alive" | "dead" | "unconfirmed";

/** A checked link, ready for --json output. */
export interface CheckedLink extends LinkRef {
  verdict: Verdict;
  archiveUrl: string | null;  // non-null only when verdict === "dead"
}
```

### `src/links.ts` — HTML link extraction

`extractHtmlLinks(html: string, opts: { base?: string; file?: string }): LinkRef[]`

Uses cheerio with `sourceCodeLocationInfo: true` to parse the HTML and walk every element that carries a URL attribute:

| Element | Attribute |
|---|---|
| `<a>` | `href` |
| `<img>` | `src` |
| `<script>` | `src` |
| `<link>` | `href` |
| `<iframe>` | `src` |
| `<source>` | `src` and `srcset` (first token) |

Rules:
- Skip `javascript:`, `mailto:`, `tel:`, `data:`, and bare `#` values.
- Skip URLs whose host is in `web.archive.org`, `archive.org`, `archive.today`, `archive.ph` — already archived.
- If `opts.base` is provided, resolve relative URLs against it; for absolute URLs keep the original text exactly as written in the source (trimmed). `new URL()` is used only for validation, not to normalise. This matters because `--fix` looks up these exact strings in the source file; normalising (e.g. `new URL("http://a.aa").href` → `"http://a.aa/"`) would break the lookup.
- After resolution/validation, skip anything that is not `http:` or `https:`.
- **Do not** apply `isIgnoredHost` inside the extractor. Filtering localhost / private IPs / example.com is the scanner's job (`scan.ts` calls `isIgnoredHost` and counts ignored links separately). Filtering inside the extractor would prevent the scanner from correctly counting ignored links and would cause example-based tests (which often use `example.com`) to return 0 results.
- Compute the 1-based line number from the element's `startLine` in the source location info; fall back to searching the raw HTML text for the attribute value if source location is unavailable.
- Deduplicate by `(url, line)` — not by `url` alone — so the scanner can list every distinct `file:line` occurrence. The same URL on two different lines produces two entries.

`isIgnoredHost(url: string, extraPatterns?: RegExp[]): boolean`

Returns `true` for:
- `localhost` (exact)
- IPv4: `127.*`, `10.*`, `192.168.*`, `172.16–31.*`
- IPv6: `::1`, `[::1]`
- Hostname suffixes: `.local`, `.test`, `.example`
- Exact domains: `example.com`, `example.org`, `example.net`
- Any URL matching a supplied `extraPatterns` RegExp

This function is exported for use by `scan.ts`; it is **not** called inside `extractHtmlLinks`.

### `src/markdown.ts` — Markdown link extraction

`extractMarkdownLinks(md: string, file?: string): LinkRef[]`

Parses the Markdown source line by line, tracking fenced/indented code block state to skip code entirely. Extracts from:

| Pattern | Example |
|---|---|
| Inline link | `[text](url "optional title")` |
| Inline image | `![alt](url)` |
| Angle autolink | `<https://example.com>` |
| Reference definition | `[id]: url "optional title"` |
| Bare HTTPS URL | `https://example.com/path` in prose |

Bare URL rules:
- Match `https?://[^\s<>"')]+` in prose.
- Strip trailing punctuation: `,` `.` `;` `:` `!` `?`.
- Strip a trailing `)` if the URL contains no unmatched `(` (balancing rule).
- Never extract from inside a code span (`` ` … ` ``).

Code-skip rules:
- Fenced block: a line starting with ` ``` ` or `~~~` (with optional info string) opens a fence; the same or longer fence closes it.
- Indented block: a line starting with 4+ spaces or a tab that is not inside a list item. (Simplified: skip lines that begin with `\t` or 4 spaces when not in a list context.)
- Inline code span: strip all `` `…` `` spans from a line before scanning for bare URLs or inline links.

All results are deduplicated per (url, line) pair before returning. `isIgnoredHost` is applied to filter out ignored domains.

### `src/fix.ts` — in-place URL rewriting

`applyFixes(source: string, kind: "html" | "markdown", replacements: Map<string, string>): { output: string; changed: number }`

`replacements` maps a dead URL to its Wayback Machine replacement URL.

**HTML mode:** Reparse with cheerio (source location on). For each element+attribute pair from `extractHtmlLinks`, if the attribute value (after stripping leading/trailing whitespace) exactly matches a key in `replacements`, update the attribute value. Serialise back with cheerio's `$.html()`. Never touch text content, never touch `javascript:` values, never make a partial match.

**Markdown mode:** Process line by line, maintaining the same fenced/indented code block state machine as `extractMarkdownLinks`. For lines outside any code block:
1. Strip inline code spans to a placeholder before scanning.
2. For each replacement `(dead → archive)`:
   - Replace in inline links: `](dead)` → `](archive)` and `](dead "title")` → `](archive "title")`.
   - Replace in image links: `](dead)` → `](archive)` same as above.
   - Replace in angle autolinks: `<dead>` → `<archive>`.
   - Replace in reference definitions: `[id]: dead` → `[id]: archive` (at line start).
   - Replace bare URLs: match the dead URL as a whole word (not a prefix) using the regex `(?<![(/\["])dead_escaped(?![^)\s"'])` where `dead_escaped` is the URL with special characters escaped.
3. Restore inline code spans from placeholders.
4. Never modify lines inside a code block.

The return value includes the transformed string and a count of replacements made.

### Correctness properties (property-based tested in task 11.2 and 11.3)

**`src/links.test.ts`**
1. Every URL returned by `extractHtmlLinks` appears as an attribute value in the source HTML.
2. `isIgnoredHost` returns `true` for every IPv4 address in `10.0.0.0/8`, `192.168.0.0/16`, and `172.16.0.0/12`.
3. `isIgnoredHost` returns `false` for arbitrary public hostnames generated by fast-check.
4. No URL extracted from HTML has a `javascript:`, `mailto:`, `tel:`, or `data:` scheme.
5. Parsing HTML twice yields the same result (idempotency of extraction).

**`src/markdown.test.ts`**
1. Every URL returned by `extractMarkdownLinks` appears verbatim in the source Markdown.
2. No URL extracted from Markdown is sourced from inside a fenced code block (triple-backtick or tilde).
3. No URL extracted from Markdown is sourced from inside an inline code span.
4. `extractMarkdownLinks` on a string with no URLs returns an empty array.
5. All returned line numbers are ≥ 1 and ≤ the number of lines in the source.

**`src/fix.test.ts`**
1. `applyFixes` with an empty replacements map returns the source unchanged and `changed === 0`.
2. `applyFixes` never modifies text inside a Markdown fenced code block, even when the block contains a URL that is a key in `replacements`.
3. `applyFixes` never modifies text inside a Markdown inline code span.
4. After `applyFixes`, extracting links from the output yields the archive URL, not the dead URL, for every replaced entry.
5. A URL that is a strict prefix of another URL in the source is never partially replaced (`https://a.com/x` does not alter `https://a.com/xyz`).
6. `applyFixes` on the same input twice with the same map is idempotent (applying the archive URL again does not corrupt anything, since archive URLs are not keys in the map).
