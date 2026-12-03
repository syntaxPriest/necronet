// Necronet content script.
// Runs on every http(s) page at document_idle. It reads nothing but the page
// title and first <h1> (locally, for the soft-404 check) and sends only the
// URL to the service worker. The card lives in a shadow root so page CSS
// can't touch it.
(() => {
  if (window.top !== window || window.__necronetLoaded) return;
  window.__necronetLoaded = true;

  const HOST_ID = "necronet-card-host";
  const SOFT_404 = /not found|(can['’]?t|cannot|could ?n['’]?o?t) be found|\b404\b|page (doesn['’]t|does not) exist|no longer available|page (is )?(gone|missing|unavailable)|nothing (was )?found here/i;
  const DISMISS_KEY = "necronet:dismissed";
  let shown = false;

  function looksSoft404() {
    // The root path is rarely a soft 404; skip it to keep false alarms down.
    if (location.pathname === "/" && !location.search) return false;
    const title = (document.title || "").slice(0, 200);
    const h1 = document.querySelector("h1");
    const h1Text = h1 ? (h1.textContent || "").trim().slice(0, 200) : "";
    return SOFT_404.test(title) || SOFT_404.test(h1Text);
  }

  // HTTP status of this document, read locally (Chrome 109+). 0 if unknown.
  function responseStatus() {
    try {
      const nav = performance.getEntriesByType("navigation")[0];
      return (nav && nav.responseStatus) || 0;
    } catch { return 0; }
  }

  function dismissedHere() {
    try { return sessionStorage.getItem(DISMISS_KEY) === location.href; } catch { return false; }
  }
  function rememberDismiss() {
    try { sessionStorage.setItem(DISMISS_KEY, location.href); } catch { /* ignore */ }
  }

  const ICONS = {
    x: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"/></svg>',
    bolt: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M11.983 1.907a.75.75 0 0 0-1.292-.657l-8.5 9.5A.75.75 0 0 0 2.75 12h6.572l-1.305 6.093a.75.75 0 0 0 1.292.657l8.5-9.5A.75.75 0 0 0 17.25 8h-6.572l1.305-6.093Z" clip-rule="evenodd"/></svg>',
    clock: '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm.75-13a.75.75 0 0 0-1.5 0v5c0 .414.336.75.75.75h4a.75.75 0 0 0 0-1.5h-3.25V5Z" clip-rule="evenodd"/></svg>',
  };

  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    .card {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483647;
      width: 344px; max-width: calc(100vw - 32px);
      background: #fff; color: #0a0a0a;
      border: 1px solid rgba(10,10,10,.08); border-radius: 12px;
      box-shadow: 0 1px 2px rgba(10,10,10,.04), 0 8px 24px -6px rgba(10,10,10,.14), 0 24px 48px -12px rgba(10,10,10,.10);
      font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      padding: 14px 14px 14px 16px;
      opacity: 0; transform: translateY(8px) scale(.98);
      transition: opacity .22s ease, transform .28s cubic-bezier(.2,.9,.3,1.2);
    }
    .card.in { opacity: 1; transform: none; }
    .card.out { opacity: 0; transform: translateY(6px); transition-duration: .16s; }
    .top { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
    .brand { display: flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 600; letter-spacing: -.01em; }
    .dot { position: relative; width: 7px; height: 7px; border-radius: 50%; background: #e5322d; flex: none; }
    .dot::after { content: ""; position: absolute; inset: 0; border-radius: 50%; background: #e5322d; animation: ping 1.6s cubic-bezier(0,0,.2,1) infinite; }
    @keyframes ping { 0% { transform: scale(1); opacity: .55; } 80%, 100% { transform: scale(2.6); opacity: 0; } }
    .reason { margin-left: auto; font: 500 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace; color: #e5322d;
      background: rgba(229,50,45,.07); border-radius: 999px; padding: 4px 7px; letter-spacing: .01em; }
    .close { appearance: none; border: 0; background: transparent; color: rgba(10,10,10,.42); width: 24px; height: 24px;
      display: grid; place-items: center; border-radius: 6px; cursor: pointer; margin: -2px -4px -2px 0; padding: 0; }
    .close:hover { background: rgba(10,10,10,.05); color: #0a0a0a; }
    .close svg { width: 16px; height: 16px; }
    .ecg { display: block; width: 100%; height: 22px; margin: 0 0 8px; }
    .ecg path { fill: none; stroke: #e5322d; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round;
      stroke-dasharray: 600; stroke-dashoffset: 600; animation: trace 1.4s ease-out .15s forwards; }
    .ecg .flat { stroke: rgba(10,10,10,.12); stroke-dasharray: none; animation: none; }
    @keyframes trace { to { stroke-dashoffset: 0; } }
    h2 { margin: 0 0 3px; font-size: 15px; line-height: 1.3; font-weight: 650; letter-spacing: -.015em; }
    p { margin: 0; color: rgba(10,10,10,.62); }
    p b { color: #0a0a0a; font-weight: 600; }
    .actions { display: flex; gap: 8px; margin-top: 12px; }
    a.btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px;
      border-radius: 8px; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer;
      transition: background .15s ease, transform .1s ease, border-color .15s ease; }
    a.btn:active { transform: scale(.97); }
    a.btn svg { width: 15px; height: 15px; }
    .primary { background: #0a0a0a; color: #fff; }
    .primary:hover { background: #262626; }
    .primary svg { color: #e5322d; }
    .ghost { background: #fff; color: #0a0a0a; border: 1px solid rgba(10,10,10,.12); }
    .ghost:hover { border-color: rgba(10,10,10,.24); background: rgba(10,10,10,.02); }
    .ghost svg { color: rgba(10,10,10,.5); }
    a.btn:focus-visible, .close:focus-visible { outline: 2px solid #e5322d; outline-offset: 2px; }
    @media (prefers-reduced-motion: reduce) {
      .card, .card.in, .card.out { transition: none; }
      .dot::after, .ecg path { animation: none; stroke-dashoffset: 0; }
    }
  `;

  function el(tag, attrs, html) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (html != null) n.innerHTML = html;
    return n;
  }

  function show({ reason, result }) {
    if (shown) {
      // A late, more precise reason (HTTP 404 beats the soft-404 guess).
      const chip = document.getElementById(HOST_ID)?.shadowRoot?.querySelector(".reason");
      if (chip && reason) chip.textContent = reason;
      return;
    }
    if (dismissedHere() || !result || !result.found) return;
    shown = true;

    const host = el("div", { id: HOST_ID });
    const root = host.attachShadow({ mode: "open" });
    root.appendChild(el("style", null, CSS));

    const card = el("div", { class: "card", role: "dialog", "aria-label": "Necronet: dead page" });
    const top = el("div", { class: "top" });
    top.appendChild(el("div", { class: "brand" }, '<span class="dot"></span>Necronet'));
    if (reason) top.appendChild(el("span", { class: "reason" })).textContent = reason;
    const close = el("button", { class: "close", type: "button", "aria-label": "Dismiss", title: "Dismiss" }, ICONS.x);
    top.appendChild(close);

    // A heartbeat that flatlines.
    const ecg = el("div", null,
      '<svg class="ecg" viewBox="0 0 312 22" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="flat" d="M0 11 H312"/>' +
      '<path d="M0 11 H70 L78 11 L84 4 L90 18 L96 1 L102 21 L108 11 H150 L156 7 L162 15 L168 11 H312"/></svg>');

    const title = el("h2");
    title.textContent = "No pulse.";
    const body = el("p");
    body.append("This page is dead. The archive kept a copy from ");
    body.appendChild(el("b")).textContent = result.when;
    body.append(".");

    const actions = el("div", { class: "actions" });
    const raise = el("a", { class: "btn primary", href: result.links.raise, "data-action": "raise" }, ICONS.bolt + "<span>Raise it</span>");
    const wayback = el("a", { class: "btn ghost", href: result.links.wayback, "data-action": "wayback" }, ICONS.clock + "<span>Wayback</span>");
    actions.append(raise, wayback);

    card.append(top, ecg.firstChild, title, body, actions);
    root.appendChild(card);
    (document.body || document.documentElement).appendChild(host);
    requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add("in")));

    const dismiss = () => {
      rememberDismiss();
      card.classList.remove("in");
      card.classList.add("out");
      document.removeEventListener("keydown", onKey, true);
      setTimeout(() => host.remove(), 200);
    };
    const onKey = (e) => { if (e.key === "Escape") dismiss(); };
    close.addEventListener("click", dismiss);
    document.addEventListener("keydown", onKey, true);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "necronet:show" && msg.url === location.href.split("#")[0]) show(msg);
  });

  try {
    chrome.runtime.sendMessage(
      { type: "necronet:page", url: location.href, status: responseStatus(), soft404: looksSoft404() },
      (res) => { if (!chrome.runtime.lastError && res && res.show) show(res); }
    );
  } catch { /* extension reloaded; ignore */ }
})();
