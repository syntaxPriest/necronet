---
inclusion: always
---

# Tech steering

- **Stack:** Next.js 16 (App Router), React 19, TypeScript strict. Node runtime for all API routes.
- **HTML surgery:** `cheerio` only. No regex on whole HTML documents; regex is fine for CSS `url()` and small strings.
- **Network:** server code may only call `web.archive.org` / `archive.org`, plus the live URL in the vitals check. Never build an open proxy to arbitrary hosts.
- **Raised pages** run in an iframe with `sandbox="allow-scripts allow-popups allow-forms"` and **without** `allow-same-origin`. Old scripts must never touch the Necronet shell. Talk to the shell only via `postMessage` with `{ necronet: true }`.
- **Assets** are proxied through `/api/asset` with `access-control-allow-origin: *` (needed by the sandboxed, opaque-origin iframe and by Ruffle).
- **Encoding:** decode archived HTML with header charset → `<meta charset>` → `windows-1252` fallback.
- **Flash:** Ruffle from unpkg, pinned to an exact version (`RUFFLE_VERSION` in `lib/rewrite.ts`), only injected when a SWF is present.
- **Claude:** `@anthropic-ai/sdk`, model `claude-opus-5-5`, streaming, server-side fallbacks on. The key lives only in server env (`ANTHROPIC_API_KEY`).
- **Tests:** `node --test` with `fast-check` property-based tests in `lib/*.test.ts`. Every pure rewrite rule gets a property test.
- **Styling:** plain CSS in `app/globals.css` with tokens on `:root`. Fonts: Bricolage Grotesque (display), Geist (UI), Geist Mono (data). Icons: `@heroicons/react` 2.2.0.
