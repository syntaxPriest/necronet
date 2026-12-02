# Implementation plan — Necronet core

- [x] 1. Archive client
  - [x] 1.1 `normalizeUrl`, `isTimestamp`, `captureUrl`, `parseCaptureUrl` _(Req 1.1, 1.2, 3.3)_
  - [x] 1.2 `checkVitals` with DNS/timeout/refused classification _(Req 1.3)_
  - [x] 1.3 `movedAway` redirect-death detection _(Req 1.4)_
  - [x] 1.4 `listSnapshots` via CDX, monthly collapse _(Req 1.5)_
  - [x] 1.5 `fetchCapture` + `decodeHtml` charset fallback chain _(Req 2.1, 2.2)_

- [x] 2. Reanimation engine (`lib/rewrite.ts`)
  - [x] 2.1 Asset rewiring for img/background/link/script/embed/object/param/media/bgsound _(Req 2.3)_
  - [x] 2.2 Page rewiring for a/area/frame/iframe _(Req 2.4)_
  - [x] 2.3 Skip ignored schemes; idempotency guard _(Req 2.5, 2.6)_
  - [x] 2.4 CSS `url()` / `@import` rewriting _(Req 2.7)_
  - [x] 2.5 Ruffle injection, blink CSS, forms disabled, applet tombstones _(Req 2.8–2.11)_
  - [x] 2.6 Injected runtime: swallow errors, postMessage nav + autopsy _(Req 2.12, 4.1)_
  - [x] 2.7 Property-based tests for properties 1–7 in design.md

- [x] 3. API routes: probe, raise (+ tombstone), asset (+ CSS), modernize (streaming)

- [x] 4. Stage UI: crypt, diagnosis + year timeline, ritual, raised view, HUD, Autopsy and Graveyard drawers, time scrubber

- [x] 5. MIDI resurrection
  - [x] 5.1 Play `<bgsound>` and `.mid` embeds with a soundfont MIDI player, behind a "▶ Play soundtrack" control (browsers block autoplay)
  - [x] 5.2 Count MIDI as "restored" in the Autopsy once playable, plus a property test

- [x] 6. Shareable resurrections
  - [x] 6.1 Deep links: `/?url=…&ts=…` opens straight into the raised view
  - [x] 6.2 "Copy resurrection link" in the HUD

- [x] 7. Link-rot healer (impact feature)
  - [x] 7.1 `/heal`: paste a live page URL; list its outbound links that are dead (reuse `checkVitals`)
  - [x] 7.2 For each dead link, offer the Necronet resurrection link and a closest-capture date
  - [x] 7.3 Export the replacements as CSV / Markdown

- [x] 8. Ritual polish
  - [x] 8.1 Bigger reanimation: full-width EKG that flatlines, spikes, then beats in sync with the reveal
  - [x] 8.2 Optional heartbeat sound on raise (muted by default)

- [x] 9. Resilience
  - [x] 9.1 In-memory LRU cache for captures (key: ts+url), so repeat views don't refetch
  - [x] 9.2 Retry once on Wayback 5xx/timeouts with jittered backoff

- [ ] 10. Ship
  - [x] 10.1 Deploy to Vercel (https://necronet-nu.vercel.app). There is no `ANTHROPIC_API_KEY`, so Reborn is hidden.
  - [x] 10.2 README screenshots and a demo GIF
