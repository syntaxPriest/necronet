# necronet

**Every dead link deserves a second life.** Find the dead links in your docs, README and built site, and replace each one with its Wayback Machine copy.

```bash
npm install -g https://github.com/syntaxPriest/necronet/raw/main/packages/necronet/necronet-0.1.0.tgz
necronet scan .
```

Or run it once without installing: `npx https://github.com/syntaxPriest/necronet/raw/main/packages/necronet/necronet-0.1.0.tgz scan .`

```
  necronet · checking the pulse of every link

  ✕ dead         http://www.geocities.com/Area51/Vault/3997/
                 Now just redirects to the homepage of www.yahoo.com · README.md:3
                 ↳ raised 2001-05-18  https://web.archive.org/web/20010518190106/http://www.geocities.com:80/Area51/Vault/3997/
  ✕ dead         https://www.netscape.com/newsref/pr/newsrelease558.html
                 Now just redirects to the homepage of www.aol.com · docs/guide.md:1
                 ↳ raised 2002-02-10  https://web.archive.org/web/20020210154903/http://www.netscape.com:80/newsref/pr/newsrelease558.html
  ✕ dead         https://httpbin.org/status/404
                 Flatlined with HTTP 404 · docs/guide.md:2
                 ↳ the archive never kept a copy

  5 checked · 2 alive · 3 dead · 0 unconfirmed · 6.2s
  Run with --fix to replace 2 dead links with archived copies.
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
