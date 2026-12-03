# necronet-mcp

An MCP server for [Necronet](https://necronet-nu.vercel.app). It gives your agent a way to find the dead links in a project, say how they died, and swap them for the copy the Wayback Machine kept.

Four tools, stdio transport, no API keys. The dead don't ask for credentials.

## Setup

Needs Node 22.6 or newer. Until the `necronet` SDK in `packages/necronet` is built, the server loads its TypeScript source directly, which is why the configs below pass `--experimental-strip-types` (on Node 23.6+ that flag is a harmless no-op).

```sh
cd packages/necronet-mcp
npm install
npm run build
```

### Kiro

Kiro reads `.kiro/settings/mcp.json` in the workspace root. This repo already ships the entry:

```json
{
  "mcpServers": {
    "necronet": {
      "command": "node",
      "args": ["--experimental-strip-types", "packages/necronet-mcp/dist/index.js"],
      "disabled": false,
      "autoApprove": ["scan_links", "check_url", "raise_page"]
    }
  }
}
```

The path is relative to the workspace, so it works on any checkout. `fix_dead_links` is left out of `autoApprove` on purpose: it can write files, so you get asked.

### Claude Desktop and other MCP clients

Most clients don't start servers in your project folder, so use absolute paths and tell the server where relative paths should resolve:

```json
{
  "mcpServers": {
    "necronet": {
      "command": "node",
      "args": ["--experimental-strip-types", "/path/to/necronet/packages/necronet-mcp/dist/index.js"],
      "env": { "NECRONET_ROOT": "/path/to/your/project" }
    }
  }
}
```

For Claude Desktop this goes in `claude_desktop_config.json`. For Claude Code: `claude mcp add necronet -- node --experimental-strip-types /path/to/necronet/packages/necronet-mcp/dist/index.js`.

Relative paths in tool calls resolve against `NECRONET_ROOT` if set, otherwise the server's working directory.

## Tools

### `scan_links`

Walks files and folders (`.md`, `.mdx`, `.markdown`, `.html`, `.htm`; skips `node_modules`, `.git` and build caches) or fetches live pages, and checks every outbound link. Read-only.

- `paths`: files, folders or http(s) URLs.
- `ignore` (optional): regular expressions; matching URLs are skipped.

A link is `dead` only when the evidence is unambiguous: 404/410, the domain stopped resolving, nothing listening, or a deep link that now lands on a homepage. Timeouts, 5xx and 403/429 are `unconfirmed`, which means "probably sleeping". Localhost, private IPs and example domains are never checked.

```json
{ "paths": ["docs", "README.md"], "ignore": ["^https://internal\\."] }
```

```
Checked 112 links in 9 files/pages: 104 alive, 3 dead, 5 unconfirmed, 0 ignored (6.2s).
Dead (3):
- http://example-blog.net/2014/post [dns] at docs/history.md:41
  archived: https://web.archive.org/web/20160310021455/http://example-blog.net/2014/post
...
```

### `fix_dead_links`

Scans, then rewrites each confirmed-dead link that has an archived copy to point at that copy. Unconfirmed links and the truly gone (no capture) are left alone.

- `paths`: files or folders.
- `dryRun` (default `true`): report what would change. Pass `false` to write.
- `ignore` (optional): as above.

```json
{ "paths": ["docs"], "dryRun": false }
```

```
Rewrote 3 links in 2 files:
- docs/history.md: 2
- docs/links.html: 1
```

### `check_url`

One URL, one verdict. If it's dead, also returns the latest archived copy and a Necronet link to raise it.

```json
{ "url": "http://www.old-zine.net/issue7.html" }
```

```
DEAD: http://www.old-zine.net/issue7.html
cause: dns. The domain no longer resolves.
archived 20080412093011: https://web.archive.org/web/20080412093011/http://www.old-zine.net/issue7.html
raise it: https://necronet-nu.vercel.app/?url=http%3A%2F%2Fwww.old-zine.net%2Fissue7.html&ts=20080412093011
```

(Illustrative output; the exact `detail` text comes from the SDK.)

### `raise_page`

Finds the capture closest to a year (or a longer timestamp prefix like `19990315`) and returns the Wayback URL plus a Necronet link that shows the page with its images and links pointed at the same era. Omit `year` for the most recent good copy.

```json
{ "url": "http://geocities.com/Area51/", "year": "1999" }
```

```
Closest capture of http://www21.geocities.com:80/Area51/: 1999-10-02
wayback: https://web.archive.org/web/19991002031436/http://www21.geocities.com:80/Area51/
raise it: https://necronet-nu.vercel.app/?url=http%3A%2F%2Fwww21.geocities.com%3A80%2FArea51%2F&ts=19991002031436
```

Every tool also returns the same data as `structuredContent` for clients that read it.

## Tests

```sh
npm test
```

Builds, spawns the server, and talks MCP to it over stdio: checks a local 404 and 200, scans a temp folder, confirms `fix_dead_links` leaves files alone by default, and raises GeoCities once. The local server answers to a made-up hostname (`test/loopback.mjs`) because Necronet refuses to judge localhost.

## Licence

MIT
