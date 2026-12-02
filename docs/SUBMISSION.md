# Kiroween submission draft

Working notes for the Devpost entry. Fill in the bracketed parts after doing the Kiro work. Don't submit this file's wording unedited.

## Demo video (under 3:00)

Pages that raise cleanly and look good on camera (tested 2026-12-02):

| Page | Capture | Why it's good |
|---|---|---|
| www.homestarrunner.com | 2003 | Archived Flash plays through Ruffle |
| www.newgrounds.com | 2001 | 3 Flash movies |
| www.newgrounds.com | 1998 | Shows the "lost to time" plaque for a SWF that was never archived |
| www.angelfire.com | 2001 | 93 images restored; dense 2001 portal |
| www.altavista.com | 2000 | 132 links rewired; click through to other pages in 2000 |
| geocities.com/Area51/ | 2005 | Diagnosis: "now redirects to" another site |

Keep third-party brand logos out of the thumbnail and title card. Use no copyrighted music.

| Time | Shot | Voiceover (draft) |
|---|---|---|
| 0:00–0:15 | Crypt screen, cursor on the URL field | "A third of the links from 2013 are already dead. Necronet brings them back." |
| 0:15–0:40 | Paste geocities.com/Area51/ → diagnosis panel, year timeline | "It checks the pulse first: DNS gone, timeout, or quietly redirected somewhere else. Then it reads 25 years of the Wayback Machine." |
| 0:40–1:10 | Raise → ritual → page alive. Open the Autopsy drawer | "Raise rewires every image, stylesheet, frame and link to the same moment in time, and the Autopsy shows every repair it made." |
| 1:10–1:40 | Homestar Runner 2003, Flash playing | "Flash plays again through Ruffle. If the archive never kept the movie, Necronet says so instead of pretending." |
| 1:40–2:05 | Time scrubber across years; click a link inside a raised page | "Links stay in the past. You can browse 2001 like it's 2001." |
| 2:05–2:35 | Graveyard drawer, then AltaVista 2000: search box shown disabled, links clickable | "Every page you raise is kept in your Graveyard. Forms are switched off honestly, because the servers behind them died years ago." |
| 2:35–2:55 | Kiro: spec, hooks firing, a task being run | "Built with Kiro: [spec-driven tasks / hooks / steering, shown honestly]." |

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

They run in the Kiro IDE. This project's Kiro work was done in Kiro CLI, where the hooks did not fire automatically. Claude Code did the same loop by hand: run `npm test` and `tsc` after each Kiro session and hand failures back. [If you open the project in the Kiro IDE and trigger a hook before submitting, describe that here. Otherwise say plainly that the hooks are defined but were run by hand.]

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

`.kiro/settings/mcp.json` configures the fetch server, but it wasn't used in the CLI sessions. [Say so, or remove this line.]
