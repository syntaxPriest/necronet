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

## For developers

**Find and fix dead links in your own project** with the `necronet` CLI ([packages/necronet](packages/necronet)):

```bash
npm install -g https://github.com/syntaxPriest/necronet/raw/main/packages/necronet/necronet-0.1.0.tgz
necronet scan .          # every outbound link in your docs, README and built site
necronet scan . --fix    # replace dead links with their Wayback Machine copies
necronet scan . --ci     # fail the build when links die (GitHub Action included)
```

We pointed it at the READMEs of 12 well-known projects: **5,188 links, 21 dead, 20 recovered**, including AngularJS's own homepage and a domain in airbnb's style guide that now belongs to a gambling site. [Full results](docs/real-world-scan.md).

It only calls a link dead when the evidence is unambiguous (404/410, the domain is gone, the connection is refused, or a deep link now lands on a homepage). Timeouts and server errors are "unconfirmed", so CI doesn't cry wolf.

- **MCP server** ([packages/necronet-mcp](packages/necronet-mcp)): gives Kiro, Claude and other agents `scan_links`, `fix_dead_links`, `check_url` and `raise_page`. Already registered in [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json).
- **Kiro hook** ([dead-link-guard](.kiro/hooks/dead-link-guard.kiro.hook)): when you save a doc, Kiro checks its links and offers the archived replacements.
- **Browser extension** ([extension/](extension)): land on a 404 or a dead domain, and a card offers the archived copy.
- **README badge**: `[![dead links](https://necronet-nu.vercel.app/api/badge?repo=OWNER/NAME)](https://necronet-nu.vercel.app/heal?url=https://raw.githubusercontent.com/OWNER/NAME/HEAD/README.md)`

## Run it
```bash
npm install
npm run dev
npm test        # 154 app tests, many property-based (fast-check)
cd packages/necronet && npm install && npm test   # 83 SDK tests
```

## How it was built
- **Claude Code** (Anthropic's coding agent) built the core: the archive client, the page-repair engine, the API routes, the first UI, and the first versions of the Kiro steering docs, spec and hooks.
- **Kiro** (Kiro CLI) built five later features straight from the spec in 11 sessions: click-to-play MIDI, shareable links, the link-rot healer, the raise ritual and heartbeat, and the archive cache and retries. For the developer SDK it wrote the spec (Requirement 9), the link extraction and the `--fix` rewriting with property tests, over two more sessions, until its monthly usage limit ran out. Each feature began as an EARS requirement and a design section before any code. Every transcript is in [`docs/kiro-sessions/`](docs/kiro-sessions).
- **Claude Code** also built the SDK's network checker and CLI, the MCP server, the browser extension and the badge (spec tasks 11.4–15).

See [`.kiro/`](.kiro) for the steering docs, the `necronet-core` spec (requirements, design, tasks) and the agent hooks.

## License
MIT
