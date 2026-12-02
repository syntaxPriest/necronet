---
inclusion: always
---

# Necronet — product steering

Necronet raises dead websites. A user pastes a URL that no longer works; Necronet finds it in the Internet Archive's Wayback Machine and serves it back *working*: images, stylesheets, frames, links, scripts and Flash all resolve again, at the same moment in time.

## Who it's for
- People whose links have rotted: researchers, journalists, Wikipedia editors, teachers with old course pages.
- Anyone who wants to visit their own old homepage again.

## Product principles
1. **Faithful first.** "As it was" must look like it did in its era. Don't modernise the original view; fix plumbing, never paint over it.
2. **Every link stays in time.** Clicking a link inside a raised page must land on the archived version from the same moment, never the live web.
3. **Show the surgery.** The Autopsy report must count every repair honestly. No invented numbers.
4. **Reborn is opt-in.** The Claude-powered modern rebuild must keep all real content and links and invent nothing.
5. **Spooky, not cheesy.** Halloween tone through motion and copy (EKG, flatline, "It's alive"), never through dark gloom.

## Visual design
- Premium and white: paper (`--paper` #fff), ink (`--ink` #0a0a0a), and exactly one accent, ECG red (`--pulse` #e5322d), used for life signs only: the heartbeat, the selected year, "Deceased", counts.
- A faint ECG chart-paper grid is the only texture. No glows, gradients, glassmorphism or neon.
- Fonts: Bricolage Grotesque for display (semibold, tight tracking), Geist for UI, Geist Mono for URLs and data.
- Icons: Heroicons (`@heroicons/react/20/solid`) only, never emoji.
- Floating controls on raised pages are solid black pills so they sit on top of any era's page.

## Voice
Short, dry and a little macabre. "Deceased", "Autopsy", "Graveyard", "Raise it". Never cutesy. Error messages say what happened in plain words.
