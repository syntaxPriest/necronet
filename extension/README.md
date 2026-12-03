# Necronet for Chrome

Raise dead pages where you find them. When a link 404s, a site stops resolving, or a page quietly says "not found", Necronet asks the Wayback Machine for the last good copy and offers to raise it.

![The card on a dead page](screenshot-card.png)

## Install (about 30 seconds)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this `extension/` folder.
4. Pin Necronet from the puzzle-piece menu so the toolbar badge is visible.

There's no build step. It's plain JavaScript, Manifest V3, Chrome 116 or newer.

**Try it:** open a 404 on a site the archive has crawled, or a domain that no longer resolves. Click the toolbar icon on any page to see its last good capture.

## What it does

- **Dead page card.** On an HTTP 404/410 or a soft 404, a small card appears in the bottom right: *"No pulse. This page is dead. The archive kept a copy from March 2014."* **Raise it** opens the page in Necronet (`necronet-nu.vercel.app/?url=…&ts=…`). **Wayback** opens the plain archive copy (`web.archive.org/web/<ts>/<url>`). Close it with the X or Esc. It stays closed for that page for the rest of the session.
- **Unreachable sites.** When a site doesn't resolve, refuses the connection or times out, Chrome shows its own error page. The toolbar icon gets a red **RIP** badge and you get a notification (you can turn this off) with Raise it and Wayback buttons.
- **Popup.** Works on any page, dead or alive. It shows the last good capture and how long ago it was taken, with the same two actions. On a dead tab the actions replace the corpse. On a live tab they open in a new tab. It also has two toggles: catch soft 404s, and notify when a site won't load.

![The popup](screenshot-popup.png)

## How detection works, and why

Manifest V3 doesn't let an extension read a page's HTTP status from the page itself, or run scripts on Chrome's error pages. So detection is split by failure type:

| Failure | Signal | Where it shows |
|---|---|---|
| HTTP 404 / 410 | `chrome.webRequest.onCompleted` for `main_frame`, plus the page's own `PerformanceNavigationTiming.responseStatus`, read by the content script | Card in the page |
| DNS failure, refused, timed out, reset, empty response, broken TLS | `chrome.webRequest.onErrorOccurred` for `main_frame` (`net::ERR_NAME_NOT_RESOLVED`, `ERR_CONNECTION_REFUSED`, `ERR_CONNECTION_TIMED_OUT`, …) | Toolbar badge, notification and popup. Content scripts can't run on `chrome-error://` pages. |
| Soft 404 (a 200 response that says "not found") | Content-script check of `document.title` and the first `<h1>` only, against `/not found\|404\|can't be found\|page doesn't exist\|no longer available/i`. The service worker then confirms the archive has a real capture before anything appears. | Card in the page |

Why both `webRequest` and `responseStatus` for 404s: non-blocking `webRequest` is the reliable MV3 way to see main-frame status codes and network errors. But a service worker that has just woken up can miss the event for the first navigation. The content script reads the status locally from Navigation Timing (Chrome 109+) and reports it when it asks the worker, so the card appears either way. When both signals arrive, the hard HTTP status takes priority over the soft-404 guess.

`ERR_ABORTED` (you clicked away) and `ERR_INTERNET_DISCONNECTED` (you're offline) are ignored on purpose. Neither means the site is dead.

**The archive lookup:** `https://archive.org/wayback/available?url=<url>`. Only a closest capture with status `200` counts. If the closest capture is itself a 404 or a redirect (common for pages that died), one CDX query (`filter=statuscode:200&limit=-1`) finds the newest good capture before it. Results are cached for an hour in `chrome.storage.session`, and simultaneous requests for the same URL share one fetch.

## Privacy

- Only the page **URL** is sent, and only to archive.org. Page content, titles and cookies never leave the browser. Lookups use `credentials: "omit"`.
- Healthy pages trigger **no** network request. A lookup only happens on a 404/410, a network failure, a soft-404 match, or when you open the popup.
- Never looked up: `localhost`, `*.local`, `*.internal`, private and loopback IPs (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, 100.64/10, `::1`, `fc00::/7`, `fe80::`), single-label intranet hosts, non-http(s) schemes (`chrome://`, `file://`, …), archive.org and Necronet itself.

## Files

```
manifest.json      MV3 manifest
background.js      service worker: detection, archive lookup, badge, notifications
content.js         soft-404 check + the card (closed off in a shadow DOM)
popup/             toolbar popup (html/css/js)
icons/             16/32/48/128 PNGs (drawn with PIL)
test/              Playwright end-to-end test
```

## Test

```bash
cd extension/test
npm install                      # playwright-core 1.65.2
npx playwright-core install chromium   # if you don't already have Chrome for Testing cached
npm test
```

The test loads the unpacked extension into Chromium. It maps fake hostnames to a local server with `--host-resolver-rules`, because the extension skips localhost by design, and it mocks archive.org with `context.route`, so no network is needed. It checks:

1. A 404 page shows the card in a shadow root, with the right month, Raise and Wayback links, and a working dismiss.
2. A healthy 200 page shows no card and makes no archive request.
3. A soft 404 (a 200 page titled "That page can't be found") shows the card.
4. A 404 on `127.0.0.1` is skipped entirely.
5. The popup on a dead tab shows "This page is dead.", March 2014 and both actions. On a live tab it still offers the capture.
6. A DNS failure (`*.invalid`) puts the RIP badge on the tab.

It also saves `screenshot-card.png` and `screenshot-popup.png`.

Run it with `DEBUG=1` to see the service worker's console.
