"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Autopsy } from "@/lib/rewrite";

type Snapshot = { ts: string; original: string; length: number };
type Vitals = { alive: boolean; status: number | null; cause: string; detail: string };
type Probe = { url: string; vitals: Vitals | null; snapshots: Snapshot[] };
type Grave = { url: string; ts: string; title: string; at: number };
type Phase = "idle" | "probing" | "diagnosed" | "raising" | "raised";

const OMENS = [
  "geocities.com/Area51/Shadowlands/6583",
  "www.geocities.com/SiliconValley/",
  "www.angelfire.com/",
  "www.homestead.com/",
  "www.altavista.com/",
];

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

  const [rebornReady, setRebornReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setGraves(loadGraves()), []);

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

  const summon = useCallback(async (raw: string) => {
    const target = raw.trim();
    if (!target) return;
    setInput(target);
    setError("");
    setPhase("probing");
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
      setYear(best);
      setPicked(data.snapshots.find((s) => s.ts.startsWith(best)) ?? data.snapshots[0]);
      setPhase("diagnosed");
    } catch (e) {
      setError((e as Error).message);
      setPhase("idle");
    }
  }, []);

  const raise = useCallback((snap: Snapshot) => {
    modernAbort.current?.abort();
    setPhase("raising");
    setMode("original");
    setAutopsy(null);
    setErrors([]);
    setFlash((f) => f + 1);
    setTimeout(() => {
      setFrameSrc(`/api/raise?ts=${snap.ts}&url=${encodeURIComponent(snap.original)}`);
      setPhase("raised");
      history.replaceState(null, "", `/?url=${encodeURIComponent(snap.original)}&ts=${snap.ts}`);
    }, 1400);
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
          `<body style="background:#06080a;color:#ff5a4e;font:14px monospace;display:grid;place-items:center;height:100vh;margin:0">${String((e as Error).message).replace(/</g, "&lt;")}</body>`,
        );
      }
    } finally {
      setBuilding(0);
    }
  }, [current]);

  const back = () => {
    modernAbort.current?.abort();
    setPhase(probe ? "diagnosed" : "idle");
    setFrameSrc("");
    setDrawer("none");
    history.replaceState(null, "", "/");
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
          <div className="crypt-inner">
            <div className="mark"><i />Necronet</div>
            <h1 className="headline">
              Every dead link<br />deserves a <em>second life.</em>
            </h1>
            <p className="sub">
              Paste a website that&apos;s gone. Necronet digs it out of the Wayback Machine and stitches it back
              together, with working images, links, frames and even Flash.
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
                {phase === "probing" ? "Checking pulse…" : "⚡ Find it"}
              </button>
            </form>
            {phase === "idle" && (
              <div className="omens">
                {OMENS.map((o) => (
                  <button key={o} className="omen" onClick={() => summon(o)}>{o}</button>
                ))}
              </div>
            )}
            {phase === "idle" && (
              <div style={{ marginTop: 16 }}>
                <a href="/heal" className="heal-link">⚕ Got a live page full of dead links? Heal it.</a>
              </div>
            )}
            {error && <div className="err">{error}</div>}
          </div>
        </section>
      )}

      {phase !== "raised" && (
        <svg className="ekg" viewBox="0 0 1400 120" preserveAspectRatio="none" aria-hidden>
          {phase === "raising" ? (
            <path className="beat" d="M0 80 H420 l20 -6 l14 6 H520 l12 22 l18 -96 l18 110 l14 -30 H700 l20 -8 l16 8 H900 l12 22 l18 -96 l18 110 l14 -30 H1400" />
          ) : (
            <path className="flat" d="M0 80 H1400" />
          )}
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
                  className="omen"
                  style={picked?.ts === s.ts ? { color: "var(--life)", borderColor: "var(--life)" } : undefined}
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
              <button className="ghost-btn" onClick={() => { setPhase("idle"); setProbe(null); }}>Cancel</button>
              <button className="btn-raise" disabled={!picked} onClick={() => picked && raise(picked)}>⚡ Raise it</button>
            </div>
          </div>
        </section>
      )}

      {phase === "raising" && (
        <div className="ritual">
          <div className="ritual-inner">
            <h2>It&apos;s alive…</h2>
            <p>stitching {picked ? fmt(picked.ts) : ""} back together</p>
          </div>
        </div>
      )}

      {flash > 0 && <div key={flash} className="flash" />}

      {phase === "raised" && (
        <section className={`raised ${mode}`}>
          {mode === "original" ? (
            <iframe
              key={frameSrc}
              src={frameSrc}
              title="Raised page"
              sandbox="allow-scripts allow-popups allow-forms"
            />
          ) : (
            <iframe srcDoc={modernDoc || "<body style='background:#06080a'></body>"} title="Modern rebuild" sandbox="allow-scripts allow-popups" />
          )}

          <nav className="hud">
            <button className="hud-btn" onClick={back} title="Back to the crypt">←<span className="lbl">Crypt</span></button>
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
              ✚<span className="lbl">Autopsy{repaired ? ` · ${repaired}` : ""}</span>
            </button>
            <button className={`hud-btn ${drawer === "graves" ? "on" : ""}`} onClick={() => setDrawer(drawer === "graves" ? "none" : "graves")}>
              ⚰<span className="lbl">Graveyard</span>
            </button>
            <span className="sep" />
            <button className="hud-btn" onClick={copyLink} title="Copy resurrection link">
              🔗<span className="lbl">{copied ? "Copied" : "Copy link"}</span>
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
              <div className="scrub-head"><span>Travel through time</span><span>{fmt(current.ts)}</span></div>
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
