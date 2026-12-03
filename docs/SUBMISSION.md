# Kiroween submission draft

Working notes for the Devpost entry.

## Demo video (final: https://youtu.be/MtKThYEkd4o, 2:48, recorded 2026-12-03)

Recorded from the live site with Playwright, voiceover by macOS `say` (Daniel). Scenes:

| # | Shot | Voiceover |
|---|---|---|
| 0 | Title card | "This is Necronet." |
| 1 | Landing page, famous dead-site cards | "Links die. A huge share of the web from ten years ago is already gone. Necronet brings it back. Paste a dead address, or pick a famous dead site." |
| 2 | Type geocities.com/Area51/ → diagnosis + years | "First, it checks the pulse. GeoCities Area 51 now just redirects to Yahoo. Then it reads every year the Wayback Machine kept." |
| 3 | Raise → ritual → page alive → Autopsy → time bar | "Raise it, and every image, stylesheet, frame and link is rewired to the same moment in time. The Autopsy lists every repair. The time bar jumps between years." |
| 4 | Homestar Runner 2003, Flash playing | "Flash plays again, through Ruffle. And if the archive never kept a movie, Necronet says so, instead of pretending." |
| 5 | AltaVista 2000, click a link | "Links stay in the past. Click one, and you land on the same site, in the same year." |
| 6 | Bebo 2007 → Keep it → the file opened on its own | "Keep it packs the page into a single file, images and all. It opens anywhere, with no server. A real second life." |
| 7 | Graveyard drawer | "Every page you raise is kept in your Graveyard, stored only in your browser." |
| 8 | Healer on the GeoCities Wikipedia article | "Necronet also repairs pages that are still alive. Give it a Wikipedia article. It checks every outbound link, finds the dead ones, and hands back the nearest archived copy. Raise each one, or export the fixes as CSV or Markdown." |
| 9 | Kiro spec tasks.md and kiro-sessions on GitHub | "The later features were built in Kiro, straight from the spec. Each began as a requirement and a design section, then Kiro wrote the code. Eleven sessions, and every transcript is in the repo." |
| 10 | End card | "Necronet. Every dead link deserves a second life." |

No third-party music. Brand names appear only as the archived sites themselves.

## Devpost fields (draft)

- **Name:** Necronet
- **Tagline:** Every dead link deserves a second life.
- **Category:** Resurrection
- **Try it:** https://necronet-nu.vercel.app
- **Repo:** https://github.com/syntaxPriest/necronet
- **Built with:** next.js, react, typescript, kiro, claude-code, wayback-machine, ruffle, cheerio, fast-check, vercel

**Inspiration.** Every old bookmark folder and Wikipedia reference list is full of dead links. The Wayback Machine saved the bytes, but archived pages often load half-broken, and nobody fixes the links that point at them.

**What it does.** Paste a dead address. Necronet checks whether the site is really dead (DNS gone, HTTP error, timeout, or quietly redirected), shows every year the archive kept, and raises the page with every image, stylesheet, frame and link rewired to the same moment, so you can click around 2001 like it's 2001. Flash plays again through Ruffle, and old MIDI soundtracks play on click. "Keep it" downloads the page as one self-contained file. The link-rot healer scans any live page, finds its dead outbound links and hands back the nearest archived copy of each, with CSV and Markdown export.

**How we built it.** Next.js on Vercel. A server-side repair engine fetches raw Wayback captures and rewrites every URL in HTML and CSS; raised pages run in an opaque-origin sandbox. Claude Code built the core; Kiro built five later features from the spec (details below). 121 tests, many property-based with fast-check.

**Challenges.** Archived pages are messy: wrong encodings, framesets, SWFs the archive never kept, captures that are really error pages. The healer had to learn the difference between "dead" and "blocks robots": LinkedIn answers 999, YouTube sends oversized headers, and some sites are just slow, so those go in a separate "not confirmed dead" group.

**What's next.** A browser extension that offers the raised copy whenever you hit a dead link, and a bulk mode for fixing a whole site's references.

## Kiro write-up (draft, accurate as of 2026-12-02)

Edit it into your own words before pasting into Devpost. Keep the who-built-what split exact.

**Who built what**

- **Claude Code (Anthropic's coding agent), before Kiro was installed:**
  - the archive client (`lib/wayback.ts`)
  - the page-repair engine (`lib/rewrite.ts`) and its first property tests
  - the probe, raise, asset and modernize API routes
  - the stage UI
  - the first versions of the `.kiro` steering files, the `necronet-core` spec (Requirements 1–6, design, tasks 1–4) and the three hooks
- **Kiro (Kiro CLI 3.8.1 agent), driven from the spec:** tasks 5–9, in 11 sessions. Every transcript is in `docs/kiro-sessions/`.
  - Task 6: deep links and Copy link.
  - Task 7: the link-rot healer, `/heal`.
  - Task 8: the EKG raise ritual and heartbeat sound.
  - Task 9: the LRU cache and archive retries.
  - Task 5: click-to-play MIDI soundtracks.
  - Kiro also wrote Requirements 7 and 8, and the design sections for each feature.
- **Claude Code's role during the Kiro phase:**
  - wrote the task prompts
  - ran the tests, type-checker, build and browser checks
  - fed real failures back to Kiro
  - committed each task
  - made one small fix itself: treating LinkedIn's non-standard 999 status as alive
- **Claude Code, after the Kiro phase:** the white/black/red redesign, the famous dead-site examples, "Keep it" (download a raised page as one file), and a fix so one archive error can't fail a whole healer scan.

**Spec-driven development**

Each Kiro session started by reading `.kiro/steering/` and the `necronet-core` spec. Before writing code, Kiro wrote the new requirement in EARS form ("WHEN … THE SYSTEM SHALL …") and a design section. It then implemented the feature and ticked the task in `tasks.md`. The spec grew from 6 requirements to 8 this way, and the design doc now has a section for every feature.

**Iterating against reality**

The link-rot healer took five Kiro sessions, each one triggered by testing it on a real Wikipedia article:
1. **First version:** checked 60 links, all alive. They were all Wikipedia's own navigation links.
2. **Same-site filter:** Kiro filtered out links to the same site, but 55 other-language Wikipedia editions still used up the 60-link cap.
3. **Registrable domains and ranking:** Kiro compared links by registrable domain (`fr.wikipedia.org` and `en.wikipedia.org` count as one site). It also ranked citation links ahead of navigation links. That found 14 dead links.
4. **Compiler errors:** that round had type errors, which were pasted back to Kiro to fix.
5. **False alarms:** YouTube's oversized headers and slow sites were being reported as dead. Kiro split those into a separate "not confirmed dead" group.

The final run found 5 confirmed dead citations and 1 unconfirmed. Each dead link has a working "Raise" link.

**Agent hooks: be accurate about this**

The repo defines three hooks:
- run the tests when the engine changes
- keep the Autopsy panel in sync with new repair types
- check user-facing text against the product voice

They run in the Kiro IDE. This project's Kiro work was done in Kiro CLI, where the hooks did not fire automatically. The same loop was run by hand instead: `npm test` and `tsc` after each Kiro session, with any failures handed back to Kiro.

**Steering**

`product.md`'s voice rules ("short, dry, a little macabre") shaped all the text Kiro wrote, for example:
- "Still digging…" and "The archive is slow tonight." while the archive is slow
- "No pulse detected, but not confirmed dead" for links the healer couldn't confirm
- "Summoning the soundtrack…" while the MIDI player loads

**Numbers**

- 121 tests, many of them property-based with fast-check (up from 11 before Kiro).
- 11 Kiro sessions.
- 5 spec tasks completed in Kiro.
- Repeat raises went from 9.8s to 0.02s with Kiro's cache.

**MCP**

`.kiro/settings/mcp.json` configures the fetch server, but it wasn't used in the CLI sessions.
