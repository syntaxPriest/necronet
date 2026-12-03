// README badge rendering: a shields.io "flat" style SVG, drawn without a font engine.
// Pure functions only, so they can be tested with node --test.

import type { Vitals } from "./wayback.ts";

export const BADGE_COLORS = {
  label: "#555",
  alive: "#4c1",
  dead: "#e5322d",
  unknown: "#9f9f9f",
} as const;

// Advance widths of Verdana at 11px (the font shields measures against), in px.
// Anything not listed falls back to the width of a digit, which errs slightly wide.
const VERDANA_11: Record<string, number> = {
  " ": 3.87, "!": 4.33, '"': 5.05, "#": 9.0, $: 7.0, "%": 11.84, "&": 7.99, "'": 2.95,
  "(": 4.99, ")": 4.99, "*": 7.0, "+": 9.0, ",": 4.0, "-": 4.99, ".": 4.0, "/": 4.99,
  "0": 7.0, "1": 7.0, "2": 7.0, "3": 7.0, "4": 7.0, "5": 7.0, "6": 7.0, "7": 7.0, "8": 7.0, "9": 7.0,
  ":": 4.99, ";": 4.99, "<": 9.0, "=": 9.0, ">": 9.0, "?": 6.0, "@": 11.0,
  A: 7.52, B: 7.54, C: 7.68, D: 8.48, E: 6.96, F: 6.32, G: 8.53, H: 8.27, I: 4.62, J: 5.0,
  K: 7.62, L: 6.12, M: 9.27, N: 8.23, O: 8.66, P: 6.63, Q: 8.66, R: 7.65, S: 7.52, T: 6.78,
  U: 8.05, V: 7.52, W: 10.88, X: 7.54, Y: 6.77, Z: 7.54,
  "[": 4.99, "\\": 4.99, "]": 4.99, "^": 9.0, _: 7.0, "`": 7.0,
  a: 6.61, b: 6.85, c: 5.73, d: 6.85, e: 6.55, f: 3.87, g: 6.85, h: 6.96, i: 3.02, j: 3.79,
  k: 6.51, l: 3.02, m: 10.7, n: 6.96, o: 6.68, p: 6.85, q: 6.85, r: 4.69, s: 5.73, t: 4.33,
  u: 6.96, v: 6.51, w: 9.0, x: 6.51, y: 6.51, z: 5.79,
  "{": 6.98, "|": 4.99, "}": 6.98, "~": 9.0, "…": 11.0, "·": 4.0,
};
const FALLBACK_WIDTH = 7.0;

/** Approximate rendered width of `text` in Verdana 11px. */
export function textWidth(text: string): number {
  let w = 0;
  for (const ch of text) w += VERDANA_11[ch] ?? FALLBACK_WIDTH;
  return w;
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface BadgeSpec {
  label: string;
  message: string;
  color: string;
  /** Where the badge points when the SVG is opened directly. */
  link?: string;
}

/** Renders a shields.io flat badge: 20px tall, 3px radius, soft top gradient, shadowed text. */
export function renderBadge({ label, message, color, link }: BadgeSpec): string {
  const pad = 10; // 5px each side, as shields does
  const lw = Math.round(textWidth(label) + pad);
  const mw = Math.round(textWidth(message) + pad);
  const w = lw + mw;
  const title = `${label}: ${message}`;
  // Text is laid out at 10x and scaled down for sub-pixel accuracy.
  const lx = lw * 5;
  const mx = (lw + mw / 2) * 10;
  const lLen = Math.round(textWidth(label) * 10);
  const mLen = Math.round(textWidth(message) * 10);
  // Ids unique per badge, so two badges inlined on one page don't share a clip path.
  const id = `${w}${color.replace(/[^a-z0-9]/gi, "")}`;
  const L = escapeXml(label);
  const M = escapeXml(message);

  const body =
    `<linearGradient id="s${id}" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>` +
    `<clipPath id="r${id}"><rect width="${w}" height="20" rx="3" fill="#fff"/></clipPath>` +
    `<g clip-path="url(#r${id})"><rect width="${lw}" height="20" fill="${BADGE_COLORS.label}"/><rect x="${lw}" width="${mw}" height="20" fill="${escapeXml(color)}"/><rect width="${w}" height="20" fill="url(#s${id})"/></g>` +
    `<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">` +
    `<text aria-hidden="true" x="${lx}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${lLen}">${L}</text>` +
    `<text x="${lx}" y="140" transform="scale(.1)" fill="#fff" textLength="${lLen}">${L}</text>` +
    `<text aria-hidden="true" x="${mx}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${mLen}">${M}</text>` +
    `<text x="${mx}" y="140" transform="scale(.1)" fill="#fff" textLength="${mLen}">${M}</text>` +
    `</g>`;

  const inner = link ? `<a target="_blank" href="${escapeXml(link)}">${body}</a>` : body;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${escapeXml(title)}">` +
    `<title>${escapeXml(title)}</title>${inner}</svg>`
  );
}

export type Tally = { total: number; checked: number; dead: number; unconfirmed: number };

/** Causes the healer counts as definitely dead. Timeouts, unknowns and guarded statuses are not. */
const DEAD_CAUSES = new Set<Vitals["cause"]>(["http-error", "dns", "refused"]);

export function isDead(v: Pick<Vitals, "alive" | "cause">): boolean {
  return !v.alive && DEAD_CAUSES.has(v.cause);
}

/**
 * Counts results. `results[i]` is null when link i was not checked in time;
 * those (and timeouts/unknowns) are unconfirmed, never dead.
 */
export function tally(results: (Pick<Vitals, "alive" | "cause"> | null)[]): Tally {
  let checked = 0;
  let dead = 0;
  let unconfirmed = 0;
  for (const v of results) {
    if (!v) {
      unconfirmed++;
      continue;
    }
    checked++;
    if (isDead(v)) dead++;
    else if (!v.alive && v.cause !== "guarded") unconfirmed++;
  }
  return { total: results.length, checked, dead, unconfirmed };
}

/** Chooses the badge message and colour for a tally, or null tally for an error. */
export function badgeFor(t: Tally | null): { message: string; color: string } {
  if (!t) return { message: "unknown", color: BADGE_COLORS.unknown };
  if (t.total === 0) return { message: "none found", color: BADGE_COLORS.unknown };
  if (t.dead > 0) return { message: `${t.dead} dead`, color: BADGE_COLORS.dead };
  if (t.checked === 0) return { message: "unknown", color: BADGE_COLORS.unknown };
  return { message: "0 dead", color: BADGE_COLORS.alive };
}
