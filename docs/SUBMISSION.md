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

## Kiro write-up skeleton

**Who built what. Be exact; judges check this.**

- Built with Claude Code before Kiro was installed: the archive client (`lib/wayback.ts`), the page-repair engine (`lib/rewrite.ts`) and its property tests, the API routes, the stage UI, and the first versions of the `.kiro` steering files, spec and hooks.
- Built in Kiro: [tasks 5–10 from `.kiro/specs/necronet-core/tasks.md` that you actually ran in Kiro, and how].

**Spec-driven development:** [how you used `requirements.md` → `design.md` → `tasks.md` in Kiro; what Kiro generated or changed].

**Agent hooks:** [which of the 3 hooks fired, and a concrete case where one caught something. For example, the test hook catching a failing property].

**Steering:** [how `product.md`'s voice rules shaped the copy Kiro wrote].

**MCP:** [whether you used the fetch server, and for what].

**Vibe coding vs. spec:** [one honest paragraph on where each worked better].
