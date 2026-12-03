"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DeadLink, HealResult } from "@/app/api/heal/route";
import { normalizeUrl } from "@/lib/wayback";
import {
  ArrowDownTrayIcon,
  BoltIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClipboardDocumentIcon,
  HeartIcon,
} from "@heroicons/react/20/solid";

// Wikipedia articles with plenty of dead citations. Checked 2026-12-02.
const EXAMPLES = [
  { label: "GeoCities", url: "https://en.wikipedia.org/wiki/GeoCities" },
  { label: "Space Jam (1996)", url: "https://en.wikipedia.org/wiki/Space_Jam_(film)" },
];

type Phase = "idle" | "scanning" | "done" | "error";

const SITE = "https://necronet-nu.vercel.app";

/** A GitHub repo's badge counts its README; anything else counts the page itself. */
function badgeQuery(url: string) {
  const repo = url.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/)?.[1];
  return repo ? `repo=${repo}` : `url=${encodeURIComponent(url)}`;
}

function badgeMarkdown(url: string) {
  return `[![dead links](${SITE}/api/badge?${badgeQuery(url)})](${SITE}/heal?url=${encodeURIComponent(url)})`;
}

const CAUSE_LABELS: Record<string, string> = {
  "http-error": "HTTP error",
  dns: "Domain gone",
  timeout: "Timed out",
  refused: "Connection refused",
  unknown: "Unreachable",
};

function causeLabel(cause: string) {
  return CAUSE_LABELS[cause] ?? cause;
}

function downloadBlob(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCsv(dead: DeadLink[]) {
  const header = "dead_url,archive_url,cause\n";
  const rows = dead
    .map(
      (d) =>
        `"${d.url.replace(/"/g, '""')}","${(d.archiveUrl ?? "").replace(/"/g, '""')}","${causeLabel(d.cause)}"`,
    )
    .join("\n");
  downloadBlob(header + rows, "dead-links.csv", "text/csv");
}

function exportMarkdown(dead: DeadLink[]) {
  const header = "| Dead URL | Replacement | Cause |\n|---|---|---|\n";
  const rows = dead
    .map((d) => {
      const link = d.archiveUrl ? `[archive](${d.archiveUrl})` : "none found";
      return `| ${d.url} | ${link} | ${causeLabel(d.cause)} |`;
    })
    .join("\n");
  downloadBlob(header + rows, "dead-links.md", "text/markdown");
}

function BadgeSection({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const snippet = badgeMarkdown(url);

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard blocked: the snippet is selectable, so the user can still copy it by hand.
    }
  }

  return (
    <section className="heal-badge" aria-labelledby="heal-badge-title">
      <div className="heal-badge-head">
        <div>
          <h2 id="heal-badge-title" className="heal-badge-title">Add a badge</h2>
          <p className="heal-badge-desc">A death count for your README. Rechecked every few hours.</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="heal-badge-preview"
          src={`/api/badge?${badgeQuery(url)}`}
          alt="Dead link badge preview"
          height={20}
        />
      </div>
      <div className="heal-badge-code">
        <code>{snippet}</code>
        <button className="ghost-btn heal-badge-copy" onClick={copy} aria-live="polite">
          {copied ? <><CheckIcon className="ico" aria-hidden />Copied</> : <><ClipboardDocumentIcon className="ico" aria-hidden />Copy</>}
        </button>
      </div>
    </section>
  );
}

function DeadLinksTable({ links }: { links: DeadLink[] }) {
  return (
    <table className="heal-table">
      <thead>
        <tr>
          <th>Dead URL</th>
          <th>Cause</th>
          <th>Nearest capture</th>
          <th>Raise it</th>
        </tr>
      </thead>
      <tbody>
        {links.map((d) => (
          <tr key={d.url}>
            <td className="heal-url" title={d.url}>
              <span className="heal-url-text">{d.url}</span>
              <span className="heal-detail">{d.detail}</span>
            </td>
            <td>
              <span className="heal-cause">{causeLabel(d.cause)}</span>
            </td>
            <td>
              {d.archiveUrl && d.ts ? (
                <a href={d.archiveUrl} target="_blank" rel="noreferrer" className="heal-archive-link">
                  {formatTs(d.ts)}
                </a>
              ) : (
                <span className="heal-none">Not in archive</span>
              )}
            </td>
            <td>
              {d.necronetUrl ? (
                <a href={d.necronetUrl} className="heal-raise-link">
                  <BoltIcon className="ico" aria-hidden />Raise
                </a>
              ) : (
                <span className="heal-none">—</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function HealPage() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [input, setInput] = useState("");
  const [result, setResult] = useState<HealResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [uncertainOpen, setUncertainOpen] = useState(false);
  const [scannedUrl, setScannedUrl] = useState("");

  const scan = useCallback(async (raw: string) => {
    const target = raw.trim();
    if (!target) return;
    setPhase("scanning");
    setResult(null);
    setErrorMsg("");
    setUncertainOpen(false);
    setScannedUrl(normalizeUrl(target) ?? target);
    try {
      const res = await fetch(`/api/heal?url=${encodeURIComponent(target)}`);
      const data = (await res.json()) as HealResult & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error ?? "Something went wrong. Try again.");
        setPhase("error");
        return;
      }
      setResult(data);
      setPhase("done");
    } catch {
      setErrorMsg("Could not reach the server. Check your connection.");
      setPhase("error");
    }
  }, []);

  // /heal?url=... (where README badges point) starts the scan on arrival.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current) return;
    autoStarted.current = true;
    const fromQuery = new URLSearchParams(window.location.search).get("url")?.trim();
    if (!fromQuery) return;
    setInput(fromQuery);
    scan(fromQuery);
  }, [scan]);

  const uncertain = result?.uncertain ?? [];

  return (
    <main className="stage">
      <div className="fog" />
      <div className="grain" />

      <div className="heal-shell">
        <header className="heal-header">
          <a href="/" className="heal-back" title="Back to Necronet"><i />Necronet</a>
          <a href="/" className="toplink">Raise a dead page</a>
        </header>

        <section className="heal-hero">
          <div className="mark"><i />Link-rot healer</div>
          <h1 className="heal-title">
            Find every<br /><em>dead link</em> on a page.
          </h1>
          <p className="heal-sub">
            Paste a URL. Necronet checks every outbound link and finds the nearest
            Wayback Machine capture for each one that&apos;s gone.
          </p>

          <form
            className="summon"
            onSubmit={(e) => {
              e.preventDefault();
              scan(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="https://en.wikipedia.org/wiki/Your_article"
              aria-label="Page URL to scan"
              autoFocus
              spellCheck={false}
            />
            <button className="btn-raise" disabled={phase === "scanning"}>
              {phase === "scanning" ? "Scanning…" : <><HeartIcon className="ico" aria-hidden />Scan it</>}
            </button>
          </form>

          {phase !== "scanning" && !result && (
            <div className="omens">
              <span className="omens-label">Try a Wikipedia article</span>
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.url}
                  className="omen"
                  onClick={() => {
                    setInput(ex.url);
                    scan(ex.url);
                  }}
                >
                  {ex.label}
                </button>
              ))}
            </div>
          )}

          {phase === "error" && <div className="err">{errorMsg}</div>}
        </section>

        {phase === "scanning" && (
          <div className="heal-scanning">
            <div className="heal-pulse">
              <svg viewBox="0 0 320 60" aria-hidden>
                <path className="beat" d="M0 40 H80 l10 -4 l8 4 H140 l6 14 l10 -50 l10 60 l8 -18 H320" />
              </svg>
            </div>
            <p className="heal-scanning-msg">Checking links… this may take a moment.</p>
          </div>
        )}

        {phase === "done" && result && (
          <div className="heal-results">
            <div className="heal-summary">
              <div className="heal-stat">
                <span className="heal-stat-n">{result.scanned}</span>
                <span className="heal-stat-l">outbound links checked</span>
              </div>
              <div className="heal-stat">
                <span className="heal-stat-n good">{result.live}</span>
                <span className="heal-stat-l">still alive</span>
              </div>
              <div className="heal-stat">
                <span className={`heal-stat-n ${result.dead.length ? "blood" : "good"}`}>{result.dead.length}</span>
                <span className="heal-stat-l">deceased</span>
              </div>
              {uncertain.length > 0 && (
                <div className="heal-stat">
                  <span className="heal-stat-n muted">{uncertain.length}</span>
                  <span className="heal-stat-l">unconfirmed</span>
                </div>
              )}
            </div>

            {result.dead.length === 0 && uncertain.length === 0 && (
              <div className="heal-clear">
                All {result.scanned} outbound link{result.scanned === 1 ? "" : "s"} on this page are still breathing.
                Nothing to repair.
              </div>
            )}

            {result.dead.length > 0 && (
              <>
                <div className="heal-export-row">
                  <span className="heal-export-label">Export replacements:</span>
                  <button className="ghost-btn heal-export-btn" onClick={() => exportCsv(result.dead)}>
                    <ArrowDownTrayIcon className="ico" aria-hidden />CSV
                  </button>
                  <button className="ghost-btn heal-export-btn" onClick={() => exportMarkdown(result.dead)}>
                    <ArrowDownTrayIcon className="ico" aria-hidden />Markdown
                  </button>
                </div>

                <DeadLinksTable links={result.dead} />
              </>
            )}

            {uncertain.length > 0 && (
              <div className="heal-uncertain-section">
                <button
                  className="heal-uncertain-toggle"
                  aria-expanded={uncertainOpen}
                  onClick={() => setUncertainOpen((o) => !o)}
                >
                  <span className="heal-uncertain-icon">{uncertainOpen ? <ChevronDownIcon className="ico" aria-hidden /> : <ChevronRightIcon className="ico" aria-hidden />}</span>
                  <span className="heal-uncertain-title">
                    No pulse detected, but not confirmed dead
                  </span>
                  <span className="heal-uncertain-count">{uncertain.length}</span>
                </button>
                <p className="heal-uncertain-desc">
                  These links timed out or were otherwise unreachable during the scan. The server may be slow,
                  behind a firewall, or blocking automated requests. They are excluded from exports.
                </p>
                {uncertainOpen && <DeadLinksTable links={uncertain} />}
              </div>
            )}

            {scannedUrl && <BadgeSection url={scannedUrl} />}
          </div>
        )}
      </div>
    </main>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatTs(ts: string) {
  const mo = Number(ts.slice(4, 6));
  return `${MONTHS[mo - 1] ?? ""} ${ts.slice(0, 4)}`;
}
