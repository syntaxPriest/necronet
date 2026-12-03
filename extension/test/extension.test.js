// End-to-end test: loads the unpacked extension into Chromium and checks the
// dead-page card. archive.org is mocked, so no network is needed.
//
//   cd extension/test && npm install && npm test
//
// The fake sites live on real-looking hostnames mapped to 127.0.0.1 with
// --host-resolver-rules, because the extension deliberately ignores
// localhost and private IPs.
const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const EXT = path.resolve(__dirname, "..");
const SHOTS = EXT;
const FAKE_TS = "20140315083000";

function startServer() {
  const page = (title, body) =>
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
    <style>body{font:16px/1.5 Georgia,serif;margin:0;padding:72px 64px;color:#333;background:#fafaf7}
    h1{font-size:40px;margin:0 0 12px}p{max-width:560px;color:#666}</style></head>
    <body><h1>${title}</h1><p>${body}</p></body></html>`;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/gone") {
      res.writeHead(404, { "content-type": "text/html" });
      return res.end(page("Not Found", "The requested URL /gone was not found on this server.<br><br><i>Apache/2.2.3 Server</i>"));
    }
    if (url.pathname === "/soft") {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(page("Oops! That page can't be found.", "Sorry, this page doesn't exist."));
    }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(page("A perfectly healthy page", "Nothing to see here. This page is very much alive."));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

const results = [];
let ctx;
async function test(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name} (${Date.now() - t}ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}\n       ${e && e.stack || e}`);
  }
  // Leave no tabs behind for the next test, pass or fail.
  for (const p of ctx.pages().slice(1)) await p.close().catch(() => {});
}

async function cardText(page) {
  return page.evaluate(() => {
    const host = document.getElementById("necronet-card-host");
    const root = host && host.shadowRoot;
    const card = root && root.querySelector(".card");
    if (!card) return null;
    return {
      text: card.innerText,
      raise: root.querySelector('[data-action="raise"]').href,
      wayback: root.querySelector('[data-action="wayback"]').href,
      reason: (root.querySelector(".reason") || {}).textContent || null,
    };
  });
}

(async () => {
  const server = await startServer();
  const port = server.address().port;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "necronet-ext-"));
  const archiveCalls = [];

  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1100, height: 640 },
    deviceScaleFactor: 2,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      "--host-resolver-rules=MAP *.necronet-test.com 127.0.0.1",
    ],
  });

  // Mock the Wayback availability API (and CDX, unused here).
  await context.route(/https:\/\/(web\.)?archive\.org\/.*/, (route) => {
    const u = new URL(route.request().url());
    archiveCalls.push(u.searchParams.get("url") || u.pathname);
    const target = u.searchParams.get("url") || "";
    const isHealthy = /\/healthy/.test(target);
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        url: target,
        archived_snapshots: {
          closest: {
            available: true,
            url: `http://web.archive.org/web/${FAKE_TS}/${target}`,
            timestamp: isHealthy ? "20231102120000" : FAKE_TS,
            status: "200",
          },
        },
      }),
    });
  });

  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker");
  const extId = new URL(sw.url()).host;
  console.log(`extension ${extId} loaded\n`);

  if (process.env.DEBUG) sw.on("console", (m) => console.log("  [sw]", m.text()));
  ctx = context;
  const base = `http://old.necronet-test.com:${port}`;

  await test("404 page shows the card in a shadow root", async () => {
    const page = await context.newPage();
    const resp = await page.goto(`${base}/gone`);
    assert.equal(resp.status(), 404);
    await page.waitForFunction(() => {
      const h = document.getElementById("necronet-card-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card.in");
    }, null, { timeout: 15000 });
    const card = await cardText(page);
    assert.match(card.text, /This page is dead\. The archive kept a copy from March 2014\./);
    assert.match(card.text, /Raise it/);
    assert.match(card.text, /Wayback/);
    assert.equal(card.reason, "HTTP 404");
    assert.equal(card.raise, `https://necronet-nu.vercel.app/?url=${encodeURIComponent(`${base}/gone`)}&ts=${FAKE_TS}`);
    assert.equal(card.wayback, `https://web.archive.org/web/${FAKE_TS}/${base}/gone`);
    // Page CSS can't reach it: the card is not in the light DOM.
    assert.equal(await page.locator("#necronet-card-host >> css=.card").count(), 1);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".card").length), 0);
    await page.waitForTimeout(1600); // let the ECG trace finish
    await page.screenshot({ path: path.join(SHOTS, "screenshot-card.png") });
    // Dismiss works.
    await page.evaluate(() => document.getElementById("necronet-card-host").shadowRoot.querySelector(".close").click());
    await page.waitForFunction(() => !document.getElementById("necronet-card-host"), null, { timeout: 3000 });
    await page.close();
  });

  await test("healthy 200 page shows no card", async () => {
    const page = await context.newPage();
    const before = archiveCalls.length;
    const resp = await page.goto(`${base}/healthy`);
    assert.equal(resp.status(), 200);
    await page.waitForTimeout(2500);
    assert.equal(await page.evaluate(() => !!document.getElementById("necronet-card-host")), false);
    assert.equal(archiveCalls.length, before, "a healthy page must not trigger an archive lookup");
    await page.close();
  });

  await test("soft 404 (200 with 'can't be found' title) shows the card", async () => {
    const page = await context.newPage();
    await page.goto(`${base}/soft`);
    await page.waitForFunction(() => {
      const h = document.getElementById("necronet-card-host");
      return h && h.shadowRoot && h.shadowRoot.querySelector(".card.in");
    }, null, { timeout: 15000 });
    assert.equal((await cardText(page)).reason, "Soft 404");
    await page.close();
  });

  await test("localhost 404 is skipped (no archive lookup)", async () => {
    const page = await context.newPage();
    const before = archiveCalls.length;
    await page.goto(`http://127.0.0.1:${port}/gone`);
    await page.waitForTimeout(2000);
    assert.equal(await page.evaluate(() => !!document.getElementById("necronet-card-host")), false);
    assert.equal(archiveCalls.length, before);
    await page.close();
  });

  await test("popup looks up the dead tab and offers both actions", async () => {
    const dead = await context.newPage();
    await dead.goto(`${base}/gone`);
    await dead.waitForTimeout(800);
    // Popups can't be clicked open in automation; open popup.html in a tab
    // and point it at the dead tab by making that tab the active one first.
    const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u + "*" }))[0].id, `${base}/gone`);
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 340, height: 600 });
    // Patch tabs.query in the popup so it targets the dead tab, then boot.
    await popup.addInitScript((id) => {
      const orig = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (q) => (q && q.active ? [await chrome.tabs.get(id)] : orig(q));
    }, tabId);
    await popup.goto(`chrome-extension://${extId}/popup/popup.html`);
    await popup.waitForFunction(() => document.querySelector(".pop").dataset.state === "dead", null, { timeout: 10000 });
    assert.equal(await popup.textContent("#title"), "This page is dead.");
    assert.equal(await popup.textContent("#when"), "March 2014");
    assert.equal(await popup.textContent("#chip"), "HTTP 404");
    assert.match(await popup.getAttribute("#raise", "href"), /necronet-nu\.vercel\.app\/\?url=.*&ts=20140315083000/);
    await popup.waitForTimeout(1400); // ECG trace
    await popup.locator(".pop").screenshot({ path: path.join(SHOTS, "screenshot-popup.png") });

    // And on a healthy page it still offers the archive copy.
    const live = await context.newPage();
    await live.goto(`${base}/healthy`);
    const liveId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0].id, `${base}/healthy`);
    const p2 = await context.newPage();
    await p2.addInitScript((id) => {
      const orig = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (q) => (q && q.active ? [await chrome.tabs.get(id)] : orig(q));
    }, liveId);
    await p2.goto(`chrome-extension://${extId}/popup/popup.html`);
    await p2.waitForFunction(() => document.querySelector(".pop").dataset.state === "alive", null, { timeout: 10000 });
    assert.equal(await p2.textContent("#when"), "November 2023");
    await Promise.all([dead.close(), popup.close(), live.close(), p2.close()]);
  });

  await test("DNS failure sets the RIP badge on the tab", async () => {
    const page = await context.newPage();
    // .invalid never resolves; the host-resolver rule doesn't cover it.
    await page.goto("http://gone-forever.invalid/old/page.html").catch(() => {});
    let tabId;
    for (let i = 0; i < 20 && !tabId; i++) {
      tabId = await sw.evaluate(async () => ((await chrome.tabs.query({})).find((t) => (t.url || t.pendingUrl || "").includes("gone-forever.invalid")) || {}).id);
      if (!tabId) await page.waitForTimeout(250);
    }
    assert.ok(tabId, "error tab not found");
    let badge = "";
    for (let i = 0; i < 30 && badge !== "RIP"; i++) {
      badge = await sw.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
      if (badge !== "RIP") await page.waitForTimeout(250);
    }
    assert.equal(badge, "RIP");
    await page.close();
  });

  await context.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
