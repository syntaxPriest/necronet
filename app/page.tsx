"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Autopsy } from "@/lib/rewrite";
import {
  ArchiveBoxIcon,
  ArrowLeftIcon,
  BoltIcon,
  CheckIcon,
  ClipboardDocumentListIcon,
  HeartIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  SpeakerWaveIcon,
  SpeakerXMarkIcon,
  ArrowDownTrayIcon,
} from "@heroicons/react/20/solid";

type Snapshot = { ts: string; original: string; length: number };
type Vitals = { alive: boolean; status: number | null; cause: string; detail: string };
type Probe = { url: string; vitals: Vitals | null; snapshots: Snapshot[] };
type Grave = { url: string; ts: string; title: string; at: number };
type Phase = "idle" | "probing" | "diagnosed" | "raising" | "raised";

// Famous dead sites that raise cleanly. Checked against the live web and the archive on 2026-12-02.
const OMENS = [
  { name: "GeoCities Area 51", url: "geocities.com/Area51/", cause: "Redirects to Yahoo", ts: "1999" },
  { name: "Angelfire", url: "www.angelfire.com/", cause: "Domain gone", ts: "2001" },
  { name: "AltaVista", url: "www.altavista.com/", cause: "Redirects to Yahoo", ts: "2000" },
  { name: "Netscape", url: "www.netscape.com/", cause: "Redirects to AOL", ts: "2000" },
  { name: "Bebo", url: "www.bebo.com/", cause: "404 Not Found", ts: "2007" },
  { name: "MP3.com", url: "www.mp3.com/", cause: "Domain parked", ts: "2004" },
  { name: "Borders", url: "www.borders.com/", cause: "Redirects to B&N", ts: "2000" },
  { name: "Google+", url: "plus.google.com/", cause: "Shut down 2019", ts: "2013" },
];

const ICONS = {
  back: ArrowLeftIcon,
  autopsy: ClipboardDocumentListIcon,
  graves: ArchiveBoxIcon,
  link: LinkIcon,
  pulse: HeartIcon,
  soundOn: SpeakerWaveIcon,
  soundOff: SpeakerXMarkIcon,
  check: CheckIcon,
  search: MagnifyingGlassIcon,
  keep: ArrowDownTrayIcon,
  bolt: BoltIcon,
};
function Icon({ name }: { name: keyof typeof ICONS }) {
  const C = ICONS[name];
  return <C className="ico" aria-hidden />;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (ts: string) => `${MONTHS[Number(ts.slice(4, 6)) - 1] ?? ""} ${ts.slice(0, 4)}`;

function loadGraves(): Grave[] {
  try {
    return JSON.parse(localStorage.getItem("necronet:graveyard") ?? "[]") as Grave[];
  } catch {
    return [];
  }
}
function saveGraves(g: Grave[]) {
  try {
    localStorage.setItem("necronet:graveyard", JSON.stringify(g.slice(0, 30)));
  } catch {
    /* private mode: the graveyard just won't persist */
  }
}

export default function Necronet() {
  const [phase, setPhase] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const setPhaseAndRef = useCallback((p: Phase) => { phaseRef.current = p; setPhase(p); }, []);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [year, setYear] = useState<string>("");
  const [picked, setPicked] = useState<Snapshot | null>(null);
  const [frameSrc, setFrameSrc] = useState("");
  const [current, setCurrent] = useState<{ url: string; ts: string; title: string } | null>(null);
  const [autopsy, setAutopsy] = useState<Autopsy | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [drawer, setDrawer] = useState<"none" | "autopsy" | "graves">("none");
  const [mode, setMode] = useState<"original" | "modern">("original");
  const [modernDoc, setModernDoc] = useState("");
  const [building, setBuilding] = useState(0);
  const [graves, setGraves] = useState<Grave[]>([]);
  const [flash, setFlash] = useState(0);
  const modernCache = useRef(new Map<string, string>());
  const modernAbort = useRef<AbortController | null>(null);
  // snapshot actively being raised — shown in the ritual overlay
  const [raisingSnap, setRaisingSnap] = useState<Snapshot | null>(null);
  // ritual overlay controls
  const [ritualStatus, setRitualStatus] = useState("");
  const [ritualFading, setRitualFading] = useState(false);
  // refs shared across the raise() callback and the iframe onLoad handler
  const iframeLoadedRef = useRef(false);
  const minTimeElapsedRef = useRef(false);
  const ritualTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const tryRevealRef = useRef<(() => void) | null>(null);

  const [rebornReady, setRebornReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 8.2 — speaker toggle, persisted in localStorage
  const [soundEnabled, setSoundEnabled] = useState(false);
  // 8.1 — prefers-reduced-motion detection
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => setGraves(loadGraves()), []);

  // Load sound preference and detect reduced motion on mount
  useEffect(() => {
    try {
      setSoundEnabled(localStorage.getItem("necronet:sound") === "1");
    } catch { /* private mode */ }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // 8.2 — lub-dub heartbeat via Web Audio API
  const playHeartbeat = useCallback(() => {
    try {
      const ctx = new AudioContext();
      // One low thump: oscillator + gain envelope
      const thump = (t: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = "sine";
        osc.frequency.setValueAtTime(60, t);
        osc.frequency.exponentialRampToValueAtTime(30, t + 0.12);
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(0.9, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        osc.start(t);
        osc.stop(t + 0.22);
      };
      // lub at t=0, dub at t=0.22s — matches the two-spike shock rhythm
      thump(ctx.currentTime + 0.05);
      thump(ctx.currentTime + 0.27);
      // second heartbeat cycle at ~0.9s when rhythm settles
      thump(ctx.currentTime + 0.9);
      thump(ctx.currentTime + 1.12);
    } catch { /* AudioContext unavailable or blocked */ }
  }, []);

  // Trigger heartbeat sound when raising begins
  useEffect(() => {
    if (phase === "raising" && soundEnabled && !reducedMotion) {
      playHeartbeat();
    }
  }, [phase, soundEnabled, reducedMotion, playHeartbeat]);

  // Deep link boot: /?url=<url>&ts=<ts> raises immediately on mount.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlParam = params.get("url");
    const tsParam = params.get("ts");
    if (urlParam && tsParam && /^\d{4,14}$/.test(tsParam)) {
      raise({ ts: tsParam, original: urlParam, length: 0 });
    }
  // raise is stable (useCallback with no deps that change), but listing it
  // would cause the effect to re-run on every render if raise were recreated.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reborn needs a server-side API key; hide it entirely when there isn't one.
  useEffect(() => {
    fetch("/api/modernize")
      .then((r) => r.json())
      .then((j: { enabled?: boolean }) => setRebornReady(!!j.enabled))
      .catch(() => setRebornReady(false));
  }, []);

  // Messages from inside the raised page (navigation + swallowed JS errors).
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { necronet?: boolean; type?: string; url?: string; ts?: string; title?: string; message?: string; autopsy?: Autopsy };
      if (!d?.necronet) return;
      if (d.type === "nav" && d.url && d.ts) {
        setCurrent({ url: d.url, ts: d.ts, title: d.title ?? "" });
        if (d.autopsy) setAutopsy(d.autopsy);
        setErrors([]);
        history.replaceState(null, "", `/?url=${encodeURIComponent(d.url)}&ts=${d.ts}`);
        setGraves((prev) => {
          const next = [{ url: d.url!, ts: d.ts!, title: d.title ?? "", at: Date.now() }, ...prev.filter((g) => !(g.url === d.url && g.ts === d.ts))];
          saveGraves(next);
          return next;
        });
      } else if (d.type === "error" && d.message) {
        setErrors((prev) => (prev.length > 40 ? prev : [...prev, d.message!]));
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  const byYear = useMemo(() => {
    const map = new Map<string, Snapshot[]>();
    for (const s of probe?.snapshots ?? []) {
      const y = s.ts.slice(0, 4);
      map.set(y, [...(map.get(y) ?? []), s]);
    }
    return map;
  }, [probe]);

  const years = useMemo(() => {
    const keys = [...byYear.keys()];
    if (!keys.length) return [];
    const first = Number(keys[0]);
    const last = Number(keys[keys.length - 1]);
    return Array.from({ length: last - first + 1 }, (_, i) => String(first + i));
  }, [byYear]);

  const summon = useCallback(async (raw: string, preferTs?: string) => {
    const target = raw.trim();
    if (!target) return;
    setInput(target);
    setError("");
    setPhaseAndRef("probing");
    try {
      const res = await fetch(`/api/probe?url=${encodeURIComponent(target)}`);
      const data = (await res.json()) as Probe & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
      if (!data.snapshots.length) throw new Error("The archive has no memory of this place. Nothing to raise.");
      setProbe(data);
      // Default to the site's most-documented year: usually its prime.
      const counts = new Map<string, number>();
      for (const s of data.snapshots) counts.set(s.ts.slice(0, 4), (counts.get(s.ts.slice(0, 4)) ?? 0) + 1);
      const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]))[0][0];
      // An example can ask for its best-looking moment instead.
      const want = preferTs ? Number(preferTs.padEnd(14, "0")) : 0;
      const pick = want
        ? data.snapshots.reduce((a, b) => (Math.abs(Number(b.ts) - want) < Math.abs(Number(a.ts) - want) ? b : a))
        : data.snapshots.find((s) => s.ts.startsWith(best)) ?? data.snapshots[0];
      setYear(pick.ts.slice(0, 4));
      setPicked(pick);
      setPhaseAndRef("diagnosed");
    } catch (e) {
      setError((e as Error).message);
      setPhaseAndRef("idle");
    }
  }, []);

  const raise = useCallback((snap: Snapshot) => {
    modernAbort.current?.abort();
    setRaisingSnap(snap);
    setPhaseAndRef("raising");
    setMode("original");
    setAutopsy(null);
    setErrors([]);
    setFlash((f) => f + 1);
    setRitualStatus("");
    setRitualFading(false);

    // Reset per-raise flags
    iframeLoadedRef.current = false;
    minTimeElapsedRef.current = false;
    // Clear any timers from a previous raise
    ritualTimersRef.current.forEach(clearTimeout);
    ritualTimersRef.current = [];

    // Start loading the iframe immediately (it renders behind the z-40 overlay)
    const src = `/api/raise?ts=${snap.ts}&url=${encodeURIComponent(snap.original)}`;
    setFrameSrc(src);
    history.replaceState(null, "", `/?url=${encodeURIComponent(snap.original)}&ts=${snap.ts}`);

    // Called whenever a condition flips; reveals page when both are true (or cap fires)
    const tryReveal = () => {
      if (!iframeLoadedRef.current || !minTimeElapsedRef.current) return;
      ritualTimersRef.current.forEach(clearTimeout);
      ritualTimersRef.current = [];
      setRitualFading(true);
      const t = setTimeout(() => {
        setRitualFading(false);
        setPhaseAndRef("raised");
      }, 600);
      ritualTimersRef.current = [t];
    };
    tryRevealRef.current = tryReveal;

    // Minimum ritual time: 2.2 s
    const tMin = setTimeout(() => {
      minTimeElapsedRef.current = true;
      tryReveal();
    }, 2200);

    // Status lines if the archive is slow
    const tStatus1 = setTimeout(() => setRitualStatus("Still digging…"), 8000);
    const tStatus2 = setTimeout(() => setRitualStatus("The archive is slow tonight."), 13000);

    // Safety cap: reveal at 25 s regardless
    const tCap = setTimeout(() => {
      iframeLoadedRef.current = true;
      minTimeElapsedRef.current = true;
      tryReveal();
    }, 25000);

    ritualTimersRef.current = [tMin, tStatus1, tStatus2, tCap];
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try { localStorage.setItem("necronet:sound", next ? "1" : "0"); } catch { /* private mode */ }
      return next;
    });
  }, []);

  const goModern = useCallback(async () => {
    setMode("modern");
    if (!current) return;
    const key = `${current.ts}|${current.url}`;
    const cached = modernCache.current.get(key);
    if (cached) return setModernDoc(cached);
    modernAbort.current?.abort();
    const ctrl = new AbortController();
    modernAbort.current = ctrl;
    setModernDoc("");
    setBuilding(1);
    try {
      const res = await fetch("/api/modernize", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: current.url, ts: current.ts }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(await res.text());
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let doc = "";
      let last = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        doc += dec.decode(value, { stream: true });
        setBuilding(doc.length);
        if (Date.now() - last > 400) {
          last = Date.now();
          setModernDoc(doc);
        }
      }
      doc = doc.replace(/^```html?\s*/i, "").replace(/```\s*$/, "");
      modernCache.current.set(key, doc);
      setModernDoc(doc);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        setModernDoc(
          `<body style="background:#fff;color:#e5322d;font:14px monospace;display:grid;place-items:center;height:100vh;margin:0">${String((e as Error).message).replace(/</g, "&lt;")}</body>`,
        );
      }
    } finally {
      setBuilding(0);
    }
  }, [current]);

  const back = () => {
    modernAbort.current?.abort();
    // Cancel any in-progress ritual
    ritualTimersRef.current.forEach(clearTimeout);
    ritualTimersRef.current = [];
    setRitualFading(false);
    setPhaseAndRef(probe ? "diagnosed" : "idle");
    setFrameSrc("");
    setDrawer("none");
    history.replaceState(null, "", "/");
  };

  const [keeping, setKeeping] = useState(false);
  const keepPage = async () => {
    if (!current || keeping) return;
    setKeeping(true);
    try {
      const res = await fetch(`/api/keep?ts=${current.ts}&url=${encodeURIComponent(current.url)}`);
      if (!res.ok) throw new Error();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "necronet-page.html";
      const href = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = href;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setErrors((e) => [...e, "Couldn't package this page. The archive may be slow tonight."]);
    } finally {
      setKeeping(false);
    }
  };

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    });
  };

  const repaired = autopsy
    ? autopsy.imagesRestored + autopsy.linksRewired + autopsy.stylesheets + autopsy.frames + autopsy.flash + autopsy.cssUrls
    : 0;

  return (
    <main className="stage">
      <div className="fog" />
      <div className="grain" />

      {(phase === "idle" || phase === "probing" || phase === "diagnosed") && (
        <section className="crypt">
          <header className="topbar">
            <a className="wordmark" href="/"><i />Necronet</a>
            <nav className="topnav">
              <a className="toplink" href="/heal"><Icon name="pulse" /><span className="lbl">Link-rot healer</span></a>
              <button
                className={`sound-toggle${soundEnabled ? " on" : ""}`}
                onClick={toggleSound}
                title={soundEnabled ? "Mute heartbeat" : "Play a heartbeat when a page is raised"}
                aria-label={soundEnabled ? "Mute heartbeat" : "Unmute heartbeat"}
              >
                <Icon name={soundEnabled ? "soundOn" : "soundOff"} />
              </button>
            </nav>
          </header>
          <div className="crypt-inner">
            <div className="mark"><i />Kiroween 2026 · Resurrection</div>
            <h1 className="headline">
              Every dead link<br />deserves a <em>second life.</em>
            </h1>
            <p className="sub">
              Paste a website that&apos;s gone. Necronet raises it from the Wayback Machine so you can browse it,
              play its Flash and keep a copy. Then it repairs the dead links on your own pages.
            </p>
            <form
              className="summon"
              onSubmit={(e) => {
                e.preventDefault();
                summon(input);
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="geocities.com/your-old-homepage"
                aria-label="Dead URL"
                autoFocus
                spellCheck={false}
              />
              <button className="btn-raise" disabled={phase === "probing"}>
                {phase === "probing" ? "Checking pulse…" : <><Icon name="search" />Find it</>}
              </button>
            </form>
            {phase === "idle" && (
              <div className="examples">
                <div className="examples-label">Or raise a famous dead site</div>
                <div className="examples-grid">
                  {OMENS.map((o) => (
                    <button key={o.url} className="example" onClick={() => summon(o.url, o.ts)}>
                      <span className="example-name">{o.name}</span>
                      <span className="example-url">{o.url}</span>
                      <span className="example-cause"><i />{o.cause}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {error && <div className="err">{error}</div>}
          </div>
        </section>
      )}

      {phase !== "raised" && phase !== "raising" && (
        <svg className="ekg" viewBox="0 0 1400 120" preserveAspectRatio="none" aria-hidden>
          <path className="flat" d="M0 80 H1400" />
          <path className="blip" d="M0 80 H20 l8 -5 l6 5 H50 l8 20 l12 -72 l12 84 l8 -28 H120" />
        </svg>
      )}

      {phase === "diagnosed" && probe && (
        <section className="diagnosis" aria-label="Diagnosis">
          <div className="dx-top">
            <span className={`status ${probe.vitals?.alive ? "alive" : "dead"}`}>{probe.vitals?.alive ? "Pulse" : "Deceased"}</span>
            <span className="dx-url">{probe.url}</span>
            <span className="dx-count">{probe.snapshots.length} months on record</span>
          </div>
          <div className="dx-detail" style={{ marginTop: 6 }}>{probe.vitals?.detail ?? "Couldn't take a pulse"}</div>
          <div className="timeline">
            <div className="bars" role="listbox" aria-label="Archived years">
              {years.map((y) => {
                const n = byYear.get(y)?.length ?? 0;
                return (
                  <button
                    key={y}
                    className={`bar ${n ? "has" : ""} ${y === year ? "sel" : ""}`}
                    style={{ height: `${Math.max(8, (n / 12) * 100)}%` }}
                    title={`${y}: ${n} month${n === 1 ? "" : "s"} captured`}
                    onClick={() => {
                      if (!n) return;
                      setYear(y);
                      setPicked(byYear.get(y)![0]);
                    }}
                  />
                );
              })}
            </div>
            <div className="years"><span>{years[0]}</span><span>{years[years.length - 1]}</span></div>
          </div>
          {year && (
            <div className="omens" style={{ justifyContent: "flex-start", marginTop: 10 }}>
              {(byYear.get(year) ?? []).map((s) => (
                <button
                  key={s.ts}
                  className={`omen${picked?.ts === s.ts ? " on" : ""}`}
                  onClick={() => setPicked(s)}
                >
                  {MONTHS[Number(s.ts.slice(4, 6)) - 1]}
                </button>
              ))}
            </div>
          )}
          <div className="dx-actions">
            <div className="picked">{picked ? fmt(picked.ts) : "Pick a moment"}<small>{picked?.original}</small></div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="ghost-btn" onClick={() => { setPhaseAndRef("idle"); setProbe(null); }}>Cancel</button>
              <button className="btn-raise" disabled={!picked} onClick={() => picked && raise(picked)}><Icon name="bolt" />Raise it</button>
            </div>
          </div>
        </section>
      )}

      {(phase === "raising" || ritualFading) && (
        <div className={`ritual${reducedMotion ? " ritual-reduced" : ""}${ritualFading ? " ritual-fade-out" : ""}`} aria-live="polite" aria-label="Raising">
          {/* Full-width EKG SVG: flat → defibrillator spikes → heartbeat */}
          <svg className="ritual-ekg" viewBox="0 0 1400 160" preserveAspectRatio="none" aria-hidden>
            {/* segment 1: flatline */}
            <path className="ekg-flat" d="M0 80 H480" />
            {/* segment 2: defibrillator spikes */}
            <path className="ekg-shock" d="M480 80 l18 -4 l10 4 H560 l16 36 l22 -130 l22 150 l18 -44 H660 l14 -4 l10 4 H730 l14 28 l18 -104 l18 118 l14 -34 H840" />
            {/* segment 3: steady heartbeat */}
            <path className="ekg-beat" d="M840 80 H920 l10 -6 l8 6 H980 l10 20 l14 -72 l14 84 l10 -26 H1050 H1120 l10 -6 l8 6 H1180 l10 20 l14 -72 l14 84 l10 -26 H1250 H1400" />
          </svg>
          <div className="ritual-text">
            <div className="ritual-year">{raisingSnap?.ts.slice(0, 4) ?? ""}</div>
            <div className="ritual-url">{raisingSnap?.original ?? ""}</div>
            {ritualStatus && <div className="ritual-status">{ritualStatus}</div>}
          </div>
        </div>
      )}

      {flash > 0 && <div key={flash} className="flash" />}

      {/* Raised section: rendered as soon as 'raising' begins so the iframe loads behind the overlay.
          The ritual overlay (z-40) covers it; the overlay's fade-out is the visual reveal. */}
      {(phase === "raising" || phase === "raised" || ritualFading) && (
        <section className={`raised ${mode}`}>
          {mode === "original" ? (
            <iframe
              key={frameSrc}
              src={frameSrc}
              title="Raised page"
              sandbox="allow-scripts allow-popups allow-forms"
              onLoad={() => {
                if (phaseRef.current === "raising") {
                  iframeLoadedRef.current = true;
                  tryRevealRef.current?.();
                }
              }}
            />
          ) : (
            <iframe srcDoc={modernDoc || "<body style='background:#fff'></body>"} title="Modern rebuild" sandbox="allow-scripts allow-popups" />
          )}

          <nav className="hud">
            <button className="hud-btn" onClick={back} title="Back to the start"><Icon name="back" /><span className="lbl">Back</span></button>
            <span className="sep" />
            <span className="hud-addr" title={current?.url}>
              <b>{current ? fmt(current.ts) : "…"}</b>
              {current?.url ?? "raising…"}
            </span>
            {rebornReady && (
              <>
                <div className="seg">
                  <button className={`hud-btn ${mode === "original" ? "on" : ""}`} onClick={() => setMode("original")}>As it was</button>
                  <button className={`hud-btn ${mode === "modern" ? "on" : ""}`} onClick={goModern}>✦ Reborn</button>
                </div>
                <span className="sep" />
              </>
            )}
            <button className={`hud-btn ${drawer === "autopsy" ? "on" : ""}`} onClick={() => setDrawer(drawer === "autopsy" ? "none" : "autopsy")}>
              <Icon name="autopsy" /><span className="lbl">Autopsy</span>{repaired > 0 && <span className="count">{repaired}</span>}
            </button>
            <button className={`hud-btn ${drawer === "graves" ? "on" : ""}`} onClick={() => setDrawer(drawer === "graves" ? "none" : "graves")}>
              <Icon name="graves" /><span className="lbl">Graveyard</span>
            </button>
            <span className="sep" />
            <button className="hud-btn" onClick={keepPage} disabled={keeping} title="Download this page as one file, images included">
              <Icon name="keep" /><span className="lbl">{keeping ? "Packing…" : "Keep it"}</span>
            </button>
            <button className="hud-btn" onClick={copyLink} title="Copy resurrection link">
              <Icon name={copied ? "check" : "link"} /><span className="lbl">{copied ? "Copied" : "Copy link"}</span>
            </button>
          </nav>

          <aside className={`drawer right ${drawer === "autopsy" ? "open" : ""}`} aria-label="Autopsy report">
            <h3>Autopsy</h3>
            <p className="lede">What Necronet repaired so this page could live again.</p>
            {autopsy ? (
              <>
                <Organ label="Images restored" v={autopsy.imagesRestored} good />
                <Organ label="Links rewired through time" v={autopsy.linksRewired} good />
                <Organ label="Stylesheets reattached" v={autopsy.stylesheets} good />
                <Organ label="CSS backgrounds & imports" v={autopsy.cssUrls} good />
                <Organ label="Frames revived" v={autopsy.frames} good />
                <Organ label="Flash movies (via Ruffle)" v={autopsy.flash} good />
                <Organ label="Flash movies lost to time" v={autopsy.flashLost ?? 0} warn />
                <Organ label="Scripts kept alive" v={autopsy.scripts} />
                <Organ label="<blink> tags re-blinking" v={autopsy.blinkTags} />
                <Organ label="<marquee> tags" v={autopsy.marquees} />
                <Organ label="MIDI soundtracks found" v={autopsy.midi} warn />
                <Organ label="MIDI soundtracks playable again" v={autopsy.midiRestored ?? 0} good />
                <Organ label="Java applets (unrecoverable)" v={autopsy.applets} warn />
                <Organ label="Forms disabled (server is gone)" v={autopsy.formsDisabled} warn />
                <div className="organ"><span>Text encoding</span><b>{autopsy.charset}</b></div>
                <div className="organ"><span>JS errors caught</span><b className={errors.length ? "warn" : "good"}>{errors.length}</b></div>
                {errors.length > 0 && (
                  <div className="errors">{errors.slice(0, 12).map((e, i) => <div key={i}>{e}</div>)}</div>
                )}
              </>
            ) : (
              <p className="empty">Waiting for a heartbeat…</p>
            )}
          </aside>

          <aside className={`drawer left ${drawer === "graves" ? "open" : ""}`} aria-label="Graveyard">
            <h3>Graveyard</h3>
            <p className="lede">Pages you&apos;ve raised. Stored only in this browser.</p>
            {graves.length ? (
              graves.map((g) => (
                <button
                  key={`${g.url}${g.ts}`}
                  className="grave"
                  onClick={() => {
                    setDrawer("none");
                    raise({ ts: g.ts, original: g.url, length: 0 });
                  }}
                >
                  <div>{g.title || g.url}</div>
                  <small>{fmt(g.ts)} · {g.url}</small>
                </button>
              ))
            ) : (
              <p className="empty">Nothing buried here yet.</p>
            )}
          </aside>

          {mode === "original" && byYear.size > 1 && current && (
            <div className="scrub">
              <div className="scrub-head"><span>Travel through time</span><b>{fmt(current.ts)}</b></div>
              <div className="bars">
                {years.map((y) => {
                  const list = byYear.get(y) ?? [];
                  return (
                    <button
                      key={y}
                      className={`bar ${list.length ? "has" : ""} ${current.ts.startsWith(y) ? "sel" : ""}`}
                      style={{ height: `${Math.max(10, (list.length / 12) * 100)}%` }}
                      title={y}
                      onClick={() => {
                        if (!list.length) return;
                        setFrameSrc(`/api/raise?ts=${list[0].ts}&url=${encodeURIComponent(list[0].original)}`);
                        history.replaceState(null, "", `/?url=${encodeURIComponent(list[0].original)}&ts=${list[0].ts}`);
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {building > 0 && (
            <div className="building"><i />Claude is rebuilding it · {building.toLocaleString()} chars</div>
          )}
        </section>
      )}
    </main>
  );
}

function Organ({ label, v, good, warn }: { label: string; v: number; good?: boolean; warn?: boolean }) {
  return (
    <div className="organ">
      <span>{label}</span>
      <b className={v > 0 ? (warn ? "warn" : good ? "good" : "") : ""}>{v}</b>
    </div>
  );
}
