// Necronet popup: look up the current tab's URL in the archive.
const $ = (id) => document.getElementById(id);
const pop = document.querySelector(".pop");

function ago(ts) {
  const then = Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8));
  const days = Math.max(0, Math.round((Date.now() - then) / 864e5));
  if (days < 1) return "today";
  if (days < 45) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30.44);
  if (months < 18) return `${months} month${months === 1 ? "" : "s"} ago`;
  const years = Math.floor(days / 365.25);
  return `${years} years ago`;
}

function prettyUrl(url) {
  try { const u = new URL(url); return u.host + (u.pathname === "/" ? "" : u.pathname) + u.search; }
  catch { return url; }
}

function setState(state, { title, sub, chip }) {
  pop.dataset.state = state;
  $("title").textContent = title;
  $("sub").textContent = sub;
  const c = $("chip");
  c.hidden = !chip;
  c.textContent = chip || "";
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab && (tab.url || tab.pendingUrl);
  if (url) { $("url").textContent = prettyUrl(url); $("url").title = url; }

  const settings = await chrome.runtime.sendMessage({ type: "necronet:settings" });
  for (const k of ["notify", "soft404"]) {
    $(k).checked = !!settings[k];
    $(k).addEventListener("change", () => chrome.runtime.sendMessage({ type: "necronet:settings", set: { [k]: $(k).checked } }));
  }

  if (!url) return setState("skip", { title: "Nothing to raise here.", sub: "Open a web page and try again." });

  const res = await chrome.runtime.sendMessage({ type: "necronet:lookup", url, tabId: tab.id });
  if (!res || res.error) return setState("empty", { title: "The archive didn't answer.", sub: "archive.org may be busy. Try again in a moment." });
  if (res.skip) return setState("skip", { title: "Nothing to raise here.", sub: "Local, private and browser pages aren't archived." });

  const r = res.result;
  if (r.error) return setState("empty", { title: "The archive didn't answer.", sub: "archive.org may be busy. Try again in a moment.", chip: res.dead });
  if (!r.found) {
    return res.dead
      ? setState("empty", { title: "No pulse. No copy either.", sub: "The archive never kept a good capture of this page.", chip: res.dead })
      : setState("empty", { title: "Nothing in the crypt.", sub: "The archive has no good capture of this page yet.", chip: "Alive" });
  }

  $("when").textContent = r.when;
  $("ago").textContent = ago(r.ts);
  $("capture").hidden = false;
  $("raise").href = r.links.raise;
  $("wayback").href = r.links.wayback;
  $("actions").hidden = false;

  if (res.dead) {
    setState("dead", {
      title: res.kind === "net" ? "This site has no pulse." : "This page is dead.",
      sub: "No pulse. But the archive kept a copy.",
      chip: res.dead,
    });
    // On a dead tab, replace the corpse instead of opening yet another tab.
    for (const id of ["raise", "wayback"]) {
      $(id).addEventListener("click", (e) => {
        e.preventDefault();
        chrome.tabs.update(tab.id, { url: $(id).href });
        window.close();
      });
    }
  } else {
    setState("alive", { title: "Still breathing.", sub: "But the archive remembers it, just in case.", chip: "Alive" });
  }
}

init().catch((e) => setState("empty", { title: "Something went wrong.", sub: String(e && e.message || e) }));
