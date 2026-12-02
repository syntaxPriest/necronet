# Necronet

**Every dead link deserves a second life.**

Paste a website that's gone. Necronet raises it from the Internet Archive's Wayback Machine so you can browse it, play its Flash and keep a copy. Then it repairs the dead links on your own pages.

**Live:** https://necronet-nu.vercel.app · Built for **Kiroween 2026**, category **Resurrection**.

![Raising GeoCities Area 51](docs/demo.gif)

## Why
Link rot is everywhere. A large share of the pages that existed a decade ago are gone, and the citations in papers, news articles and Wikipedia go with them. The Wayback Machine saved the bytes, but archived pages are often half-broken. Necronet makes them usable again, and fixes the links that point at them.

## Features

| | |
|---|---|
| ![Landing](docs/screenshots/landing.png) | ![Diagnosis](docs/screenshots/diagnosis.png) |
| **Famous dead sites, one click away.** GeoCities, Angelfire, Netscape, Bebo, Google+ and more. | **Diagnosis.** A pulse check on the live site (DNS gone, HTTP error, timeout, or quietly redirected), plus every archived year. |
| ![Raised page](docs/screenshots/raised.png) | ![Autopsy](docs/screenshots/autopsy.png) |
| **Faithful raise.** Raw captures with every image, stylesheet, frame and link rewired to the same moment. Links stay in the past. | **Autopsy.** An honest count of every repair: images, links, frames, Flash, MIDI, disabled forms. |
| ![Healer](docs/screenshots/heal.png) | ![Flash](docs/screenshots/flash.png) |
| **Link-rot healer.** Paste any live page. Necronet checks every outbound link and finds the nearest capture for each dead one, with CSV and Markdown export. | **Flash and MIDI play again.** Flash runs through [Ruffle](https://ruffle.rs). If the archive never kept a movie, a plaque says so. |

Also:
- **Keep it:** download a raised page as one self-contained HTML file, images included. It opens anywhere, with no server.
- **Time scrubber:** jump a raised page across the years.
- **Graveyard:** the pages you've raised, saved only in your browser.
- **Shareable links:** `/?url=…&ts=…` raises a page straight away.
- **Isolation:** raised pages run in an opaque-origin sandbox and can't touch the app.

## Run it
```bash
npm install
npm run dev
npm test        # 121 tests, many property-based (fast-check)
```

## How it was built
- **Claude Code** (Anthropic's coding agent) built the core: the archive client, the page-repair engine, the API routes, the first UI, and the first versions of the Kiro steering docs, spec and hooks.
- **Kiro** (Kiro CLI) built five later features straight from the spec in 11 sessions: click-to-play MIDI, shareable links, the link-rot healer, the raise ritual and heartbeat, and the archive cache and retries. Each began as an EARS requirement and a design section before any code. Every transcript is in [`docs/kiro-sessions/`](docs/kiro-sessions).

See [`.kiro/`](.kiro) for the steering docs, the `necronet-core` spec (requirements, design, tasks) and the agent hooks.

## License
MIT
