# necronet

**Every dead link deserves a second life.** Find the dead links in your docs, README and built site, and replace each one with its Wayback Machine copy.

```bash
npx necronet scan .
```

```
  necronet · checking the pulse of every link

  ✕ dead         http://www.geocities.com/Area51/Vault/3997/
                 Domain is gone: DNS has no record of it · docs/history.md:12
                 ↳ raised 2009-10-26  https://web.archive.org/web/20091026.../http://www.geocities.com/Area51/Vault/3997/
  ? unconfirmed  https://slow.example.org/report.pdf
                 No answer before the timeout · README.md:40

  84 checked · 82 alive · 1 dead · 1 unconfirmed · 6.2s
  Run with --fix to replace 1 dead link with archived copies.
```

## Why it's trustworthy in CI

Most link checkers cry wolf. Necronet only calls a link **dead** when the evidence is unambiguous:

| Verdict | When |
|---|---|
| dead | HTTP 404 or 410, the domain no longer resolves, the connection is refused, or a deep link now just redirects to a homepage (a "soft 404") |
| unconfirmed | Timeouts, 5xx server errors, TLS problems, other 4xx. Reported, never fails the build |
| alive | 2xx/3xx, and bot walls like 401, 403, 429 or LinkedIn's 999: someone is home |

It checks politely (8 at a time, at most 2 per host), tries a cheap `HEAD` first and falls back to `GET`, and retries timeouts once. It skips localhost, private IPs, `example.com` and links that already point at an archive.

## Usage

```bash
necronet scan [paths or URLs...]
```

| Option | |
|---|---|
| `--fix` | Replace confirmed-dead links with their archived copies, in place |
| `--dry-run` | With `--fix`, show what would change |
| `--ci` | Exit 1 when dead links are found |
| `--json` | Full report as JSON |
| `--ignore <regex>` | Skip matching URLs (repeatable) |
| `--internal` | When scanning a URL, also check same-site links |
| `--timeout <ms>` | Per-request timeout (default 10000) |
| `--concurrency <n>` | Links checked at once (default 8) |
| `--no-archive` | Skip the archive lookup |

It reads `.html`, `.htm`, `.md`, `.mdx` and `.markdown` files, skipping `node_modules`, `.git` and hidden folders. Point it at your build output (`dist/`, `out/`, `build/`) to check a whole site, or at a live URL. `--fix` never touches Markdown code blocks or inline code, and never rewrites a URL that is only a prefix of another.

Exit codes: `0` clean, `1` dead links found (with `--ci`), `2` usage or scan error.

## GitHub Action

```yaml
# .github/workflows/links.yml
name: Dead links
on: [push, pull_request]
jobs:
  links:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: syntaxPriest/necronet/packages/necronet@main
        with:
          paths: "README.md docs"
          args: "--ignore twitter\\.com"
```

## JavaScript API

```js
import { scan, fixReport, checkUrl } from "necronet";

const report = await scan(["docs", "README.md"]);
for (const link of report.dead) {
  console.log(link.url, link.detail, link.capture?.archiveUrl);
}
await fixReport(report); // rewrite dead links in place

const status = await checkUrl("https://example.org/old-page");
// { verdict: "dead", cause: "not-found", status: 404, detail: "Flatlined with HTTP 404" }
```

Also exported: `checkUrls`, `findCapture`, `extractHtmlLinks`, `extractMarkdownLinks`, `applyFixes`, `isIgnoredHost`, and the pure `judgeStatus` / `judgeError` rules.

## Part of Necronet

The [Necronet web app](https://necronet-nu.vercel.app) raises dead pages from the archive with working images, links and Flash. Every archived copy this tool finds also has a Necronet link (`capture.necronetUrl`) that opens the page fully restored.

MIT licensed. Archived copies come from the Internet Archive's Wayback Machine; please use it gently.
