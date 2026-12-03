// End to end: spawn the built server, speak MCP over stdio, check real HTTP verdicts
// against a local server. One real archive lookup (raise_page) and a couple of CDX misses.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.join(here, "..", "dist", "index.js");
const loopback = path.join(here, "loopback.mjs");

let site, base, dir, mdFile, client;

before(async () => {
  site = http.createServer((req, res) => {
    if (req.url === "/alive") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end("<p>still here</p>");
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("gone");
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  base = `http://graveyard.necronet-test:${site.address().port}`;

  dir = await mkdtemp(path.join(tmpdir(), "necronet-mcp-"));
  mdFile = path.join(dir, "links.md");
  await writeFile(
    mdFile,
    [
      "# Links",
      "",
      `A [living link](${base}/alive).`,
      "",
      `A [dead one](${base}/gone).`,
      "",
      `An [ignored one](${base}/skip-me).`,
      "",
    ].join("\n"),
  );

  client = new Client({ name: "necronet-mcp-test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--experimental-strip-types", "--import", loopback, serverEntry],
      stderr: "ignore",
    }),
  );
});

after(async () => {
  await client?.close();
  site?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

const text = (res) => res.content.map((c) => c.text).join("\n");

test("lists the four tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["check_url", "fix_dead_links", "raise_page", "scan_links"]);
  const fix = tools.find((t) => t.name === "fix_dead_links");
  assert.match(fix.description, /dryRun:false/);
  assert.equal(fix.inputSchema.properties.dryRun.type, "boolean");
});

test("check_url calls a 404 dead", { timeout: 60_000 }, async () => {
  const res = await client.callTool({ name: "check_url", arguments: { url: `${base}/gone` } });
  assert.ok(!res.isError, text(res));
  assert.equal(res.structuredContent.verdict, "dead");
  assert.equal(res.structuredContent.cause, "not-found");
  assert.match(text(res), /^DEAD:/);
});

test("check_url calls a 200 alive", async () => {
  const res = await client.callTool({ name: "check_url", arguments: { url: `${base}/alive` } });
  assert.equal(res.structuredContent.verdict, "alive");
});

test("scan_links finds the dead link with file:line and honours ignore", { timeout: 90_000 }, async () => {
  const res = await client.callTool({ name: "scan_links", arguments: { paths: [dir], ignore: ["skip-me"] } });
  assert.ok(!res.isError, text(res));
  const s = res.structuredContent;
  assert.equal(s.checked, 2);
  assert.equal(s.alive, 1);
  assert.equal(s.ignored, 1);
  assert.equal(s.dead.length, 1);
  assert.equal(s.dead[0].url, `${base}/gone`);
  assert.ok(s.dead[0].occurrences[0].endsWith("links.md:5"), s.dead[0].occurrences[0]);
  assert.match(text(res), /1 alive, 1 dead/);
});

test("fix_dead_links is a dry run by default and leaves files alone", { timeout: 90_000 }, async () => {
  const before = await readFile(mdFile, "utf8");
  const res = await client.callTool({ name: "fix_dead_links", arguments: { paths: [mdFile] } });
  assert.ok(!res.isError, text(res));
  assert.equal(res.structuredContent.dryRun, true);
  assert.equal(await readFile(mdFile, "utf8"), before);
});

test("bad input comes back as a tool error, not a crash", async () => {
  const res = await client.callTool({ name: "scan_links", arguments: { paths: [path.join(dir, "nope")] } });
  assert.equal(res.isError, true);
});

test("raise_page finds GeoCities Area51 in 1999", { timeout: 60_000 }, async () => {
  const res = await client.callTool({ name: "raise_page", arguments: { url: "http://geocities.com/Area51/", year: "1999" } });
  assert.ok(!res.isError, text(res));
  const c = res.structuredContent.capture;
  if (!c) return console.warn("archive.org gave no answer (down or rate-limited); skipping assertions:\n" + text(res));
  assert.match(c.ts, /^\d{14}$/);
  assert.match(c.archiveUrl, /^https:\/\/web\.archive\.org\/web\/\d{14}\//);
  assert.match(c.necronetUrl, /^https:\/\/necronet-nu\.vercel\.app\/\?url=/);
  console.log(text(res));
});
