// Necronet service worker.
// Watches main-frame navigations for dead pages (HTTP 404/410, network
// failures), asks the Wayback Machine for the last good capture, and tells
// the content script / popup / badge about it. Only the page URL ever leaves
// the browser, and only to archive.org.

const RAISE_BASE = "https://necronet-nu.vercel.app/";
const AVAILABLE_API = "https://archive.org/wayback/available?url=";
const CDX_API = "https://web.archive.org/cdx/search/cdx";
const LOOKUP_TIMEOUT_MS = 9000;
const CACHE_TTL_MS = 60 * 60 * 1000; // an hour; the dead stay dead

const DEAD_STATUSES = new Set([404, 410]);
// Network errors that mean "the site is gone", not "you are offline" or
// "you clicked away".
const DEAD_NET_ERRORS = new Set([
  "net::ERR_NAME_NOT_RESOLVED",
  "net::ERR_NAME_RESOLUTION_FAILED",
  "net::ERR_CONNECTION_REFUSED",
  "net::ERR_CONNECTION_TIMED_OUT",
  "net::ERR_CONNECTION_CLOSED",
  "net::ERR_CONNECTION_RESET",
  "net::ERR_CONNECTION_FAILED",
  "net::ERR_ADDRESS_UNREACHABLE",
  "net::ERR_EMPTY_RESPONSE",
  "net::ERR_TIMED_OUT",
  "net::ERR_SSL_PROTOCOL_ERROR",
  "net::ERR_CERT_DATE_INVALID",
  "net::ERR_CERT_COMMON_NAME_INVALID",
]);

const ACCENT = "#e5322d";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

// ---------------------------------------------------------------- helpers

/** URLs we never look up: non-web schemes, local/private hosts, ourselves. */
function shouldSkip(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return true; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return true;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || !host.includes(".") && !host.includes(":")) return true; // intranet names
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
    || host.endsWith(".internal") || host.endsWith(".lan") || host.endsWith(".home.arpa")) return true;
  if (host === "archive.org" || host.endsWith(".archive.org")) return true;
  if (host === "necronet-nu.vercel.app") return true;
  // IPv4 private / loopback / link-local / CGNAT
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // IPv6 loopback / unique-local / link-local
  if (host.includes(":")) {
    if (host === "::1" || /^f[cd]/.test(host) || /^fe80/.test(host)) return true;
  }
  return false;
}

/** Normalise for comparisons: drop the fragment. */
function stripHash(url) {
  const i = url.indexOf("#");
  return i === -1 ? url : url.slice(0, i);
}

function monthYear(ts) {
  const m = MONTHS[Number(ts.slice(4, 6)) - 1];
  return m ? `${m} ${ts.slice(0, 4)}` : ts.slice(0, 4);
}

function buildLinks(url, ts) {
  return {
    raise: `${RAISE_BASE}?url=${encodeURIComponent(url)}&ts=${ts}`,
    wayback: `https://web.archive.org/web/${ts}/${url}`,
  };
}

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: "omit", cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Last good (status 200) capture for a URL, or null.
 * 1. wayback/available (lightweight) — use it if its closest capture is a 200.
 * 2. If the closest capture is itself a 404/redirect, fall back to one CDX
 *    query for the newest 200 capture, so a dead page's tombstone capture
 *    doesn't hide the living one before it.
 */
async function findCapture(url) {
  const data = await fetchJson(AVAILABLE_API + encodeURIComponent(url));
  const closest = data && data.archived_snapshots && data.archived_snapshots.closest;
  if (closest && closest.available && String(closest.status) === "200" && /^\d{14}$/.test(closest.timestamp)) {
    return { ts: closest.timestamp, url };
  }
  if (!closest || !closest.available) return null;
  try {
    const q = `${CDX_API}?url=${encodeURIComponent(url)}&output=json&fl=timestamp,statuscode&filter=statuscode:200&limit=-1`;
    const rows = await fetchJson(q);
    const last = Array.isArray(rows) && rows.length > 1 ? rows[rows.length - 1] : null;
    if (last && /^\d{14}$/.test(last[0])) return { ts: last[0], url };
  } catch { /* CDX is optional */ }
  return null;
}

const inflight = new Map();

/** Cached lookup → { found, ts, when, links } | { found:false } | { error } */
function lookup(url) {
  url = stripHash(url);
  // The 404 listener and the content script often ask at the same moment.
  if (!inflight.has(url)) inflight.set(url, doLookup(url).finally(() => inflight.delete(url)));
  return inflight.get(url);
}

async function doLookup(url) {
  const key = `cap:${url}`;
  const cached = (await chrome.storage.session.get(key))[key];
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.result;
  let result;
  try {
    const cap = await findCapture(url);
    result = cap
      ? { found: true, ts: cap.ts, when: monthYear(cap.ts), links: buildLinks(url, cap.ts) }
      : { found: false };
    await chrome.storage.session.set({ [key]: { at: Date.now(), result } });
  } catch (e) {
    result = { found: false, error: String(e && e.message || e) };
  }
  return result;
}

// ---------------------------------------------------------- per-tab state

const tabKey = (tabId) => `tab:${tabId}`;

// Serialise per-tab state changes: webRequest events fire back to back and
// their async storage calls would otherwise interleave.
const tabLocks = new Map();
function withTab(tabId, fn) {
  const prev = tabLocks.get(tabId) || Promise.resolve();
  const next = prev.then(fn, fn);
  tabLocks.set(tabId, next.catch(() => {}));
  return next;
}

async function getTabState(tabId) {
  return (await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)] || null;
}

async function setTabState(tabId, state) {
  await chrome.storage.session.set({ [tabKey(tabId)]: state });
}

async function clearTab(tabId) {
  await chrome.storage.session.remove(tabKey(tabId));
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  chrome.action.setTitle({ tabId, title: "Necronet: check the archive" }).catch(() => {});
}

async function markDead(tabId, state, result) {
  await setTabState(tabId, { ...state, result });
  if (!result.found) return;
  chrome.action.setBadgeBackgroundColor({ tabId, color: ACCENT }).catch(() => {});
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text: "RIP" }).catch(() => {});
  chrome.action.setTitle({ tabId, title: `Dead page. The archive kept a copy from ${result.when}.` }).catch(() => {});
}

async function getSettings() {
  const s = await chrome.storage.local.get({ notify: true, soft404: true });
  return s;
}

function describe(state) {
  if (!state) return null;
  if (state.kind === "http") return `HTTP ${state.status}`;
  if (state.kind === "net") return state.error.replace(/^net::/, "");
  if (state.kind === "soft") return "Soft 404";
  return null;
}

// ------------------------------------------------------------- detection

// A new top-level navigation resets the tab.
chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.tabId < 0) return;
  withTab(d.tabId, async () => {
    const s = await getTabState(d.tabId);
    if (s && stripHash(s.url) === stripHash(d.url) && s.kind !== "soft") return; // reload of the same corpse
    await clearTab(d.tabId);
  });
}, { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] });

// HTTP 404 / 410: record it, warm the lookup, push the card when ready.
chrome.webRequest.onCompleted.addListener(async (d) => {
  if (d.tabId < 0) return;
  if (!DEAD_STATUSES.has(d.statusCode) || shouldSkip(d.url)) {
    // A page that came back alive (e.g. a reload) is no longer dead.
    return withTab(d.tabId, async () => {
      const s = await getTabState(d.tabId);
      if (s && s.kind !== "soft") await clearTab(d.tabId);
    });
  }
  const state = { kind: "http", status: d.statusCode, url: stripHash(d.url), at: Date.now() };
  await withTab(d.tabId, () => setTabState(d.tabId, state));
  const result = await lookup(d.url);
  await markDead(d.tabId, state, result);
  if (result.found) {
    // The content script may already be up; if not it will ask on its own.
    chrome.tabs.sendMessage(d.tabId, { type: "necronet:show", url: state.url, reason: describe(state), result })
      .catch(() => {});
  }
}, { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] });

// DNS failure / refused / timed out: Chrome shows its own error page, where
// content scripts cannot run. Badge the toolbar icon and (optionally) notify.
chrome.webRequest.onErrorOccurred.addListener(async (d) => {
  if (d.tabId < 0 || !DEAD_NET_ERRORS.has(d.error) || shouldSkip(d.url)) return;
  const state = { kind: "net", error: d.error, url: stripHash(d.url), at: Date.now() };
  await withTab(d.tabId, () => setTabState(d.tabId, state));
  const result = await lookup(d.url);
  await markDead(d.tabId, state, result);
  if (result.found && (await getSettings()).notify) {
    const host = new URL(d.url).hostname;
    chrome.notifications.create(`necronet:${d.tabId}:${Date.now()}`, {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: `${host} has no pulse`,
      message: `But the archive kept a copy from ${result.when}. Click to raise it.`,
      buttons: [{ title: "Raise it" }, { title: "Wayback" }],
      priority: 1,
    });
  }
}, { urls: ["http://*/*", "https://*/*"], types: ["main_frame"] });

async function openFromNotification(notificationId, which) {
  const tabId = Number(notificationId.split(":")[1]);
  const state = await getTabState(tabId);
  chrome.notifications.clear(notificationId);
  if (!state || !state.result || !state.result.found) return;
  const url = state.result.links[which];
  chrome.tabs.update(tabId, { url, active: true }).catch(() => chrome.tabs.create({ url }));
}

chrome.notifications.onClicked.addListener((id) => {
  if (id.startsWith("necronet:")) openFromNotification(id, "raise");
});
chrome.notifications.onButtonClicked.addListener((id, idx) => {
  if (id.startsWith("necronet:")) openFromNotification(id, idx === 0 ? "raise" : "wayback");
});

chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove(tabKey(tabId)); });

// --------------------------------------------------------------- messages

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    // Content script: "I just loaded — am I dead?"
    if (msg && msg.type === "necronet:page") {
      const tabId = sender.tab && sender.tab.id;
      const url = stripHash(msg.url || "");
      if (tabId == null || shouldSkip(url)) return { show: false };
      let state = await withTab(tabId, () => getTabState(tabId));
      // The page reports its own response status (Navigation Timing). This
      // covers the case where the worker was asleep and missed onCompleted.
      if (DEAD_STATUSES.has(msg.status) && !(state && state.kind === "http" && state.url === url)) {
        state = { kind: "http", status: msg.status, url, at: Date.now() };
        await withTab(tabId, () => setTabState(tabId, state));
      }
      if (state && state.kind === "http" && state.url === url) {
        const result = state.result || await lookup(url);
        if (!state.result) await markDead(tabId, state, result);
        return result.found ? { show: true, reason: describe(state), result } : { show: false };
      }
      if (msg.soft404 && (await getSettings()).soft404) {
        const result = await lookup(url);
        // Only a soft 404 with a real capture counts. The 404 listener may
        // have landed while we waited; a hard status beats the heuristic.
        if (result.found) {
          return withTab(tabId, async () => {
            const now = await getTabState(tabId);
            const st = now && now.url === url && now.kind !== "soft" ? now : { kind: "soft", url, at: Date.now() };
            await markDead(tabId, st, result);
            return { show: true, reason: describe(st), result };
          });
        }
      }
      return { show: false };
    }

    // Popup: everything we know about a URL.
    if (msg && msg.type === "necronet:lookup") {
      const url = stripHash(msg.url || "");
      if (shouldSkip(url)) return { skip: true };
      const state = msg.tabId != null ? await getTabState(msg.tabId) : null;
      const dead = state && state.url === url ? describe(state) : null;
      const result = await lookup(url);
      return { skip: false, dead, kind: dead ? state.kind : null, result };
    }

    if (msg && msg.type === "necronet:settings") {
      if (msg.set) await chrome.storage.local.set(msg.set);
      return getSettings();
    }
    return undefined;
  })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
  return true; // async response
});

// Exposed for tests / debugging in the service worker console.
self.necronet = { shouldSkip, lookup, monthYear, buildLinks };
