# ⚰ Necronet

**Every dead link deserves a second life.**

Paste a website that's gone. Necronet digs it out of the Internet Archive's Wayback Machine and stitches it back together: working images, stylesheets, frames, links that stay in the same year, swallowed JavaScript errors, `<blink>` tags that blink again, and Flash playing through [Ruffle](https://ruffle.rs).

Optionally, with an Anthropic API key on the server, **✦ Reborn** has Claude rebuild the page as a modern, responsive site, keeping every real word, image and link. Without a key the button stays hidden.

Built for **Kiroween 2026** · Category: **Resurrection**.

## Why
Link rot is everywhere: a large share of the pages that existed a decade ago are gone, and the citations in papers, news articles and Wikipedia go with them. The Wayback Machine saved the bytes, but archived pages are often half-broken. Necronet makes them *usable* again.

## Features
- **Diagnosis:** pulse check on the live site (DNS gone, HTTP error, timeout, or quietly redirected to someone else) plus a year-by-year timeline of every archived month.
- **Faithful raise:** raw `id_` captures rewired so every asset and link resolves through the archive at the same moment.
- **Autopsy report:** honest counts of everything repaired, the text encoding, and the JS errors caught.
- **Time scrubber:** jump the page across the years.
- **Graveyard:** pages you've raised, saved in your browser.
- **Reborn (optional, needs a key):** a streamed Claude rebuild that keeps the site's soul and invents nothing.
- **Isolation:** raised pages run in an opaque-origin sandbox and can't touch the app.

## Run it
```bash
npm install
cp .env.example .env.local   # optional: add ANTHROPIC_API_KEY for Reborn
npm run dev
npm test                     # property-based tests (fast-check)
```

## How it was built with Kiro
See [`.kiro/`](.kiro): steering docs (product, tech, structure), the `necronet-core` spec (requirements in EARS format → design with correctness properties → tasks), and agent hooks that run the property tests and keep the Autopsy UI and copy voice in sync.

## License
MIT
