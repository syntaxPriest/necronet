// The reanimation engine: takes a raw archived page and makes it work again inside Necronet.
// Pure functions only (no network) so the rules can be property-tested.
import * as cheerio from "cheerio";

export const RUFFLE_VERSION = "0.8.0";

export type Autopsy = {
  charset: string;
  imagesRestored: number;
  linksRewired: number;
  stylesheets: number;
  scripts: number;
  flash: number;
  flashLost: number;
  frames: number;
  blinkTags: number;
  marquees: number;
  midi: number;
  midiRestored: number;
  applets: number;
  formsDisabled: number;
  cssUrls: number;
};

export function emptyAutopsy(charset = "utf-8"): Autopsy {
  return {
    charset,
    imagesRestored: 0,
    linksRewired: 0,
    stylesheets: 0,
    scripts: 0,
    flash: 0,
    flashLost: 0,
    frames: 0,
    blinkTags: 0,
    marquees: 0,
    midi: 0,
    midiRestored: 0,
    applets: 0,
    formsDisabled: 0,
    cssUrls: 0,
  };
}

const SKIP = /^(javascript:|mailto:|data:|tel:|about:|#)/i;
const ASSET_EXT = /\.(gif|jpe?g|png|bmp|ico|svg|webp|css|js|swf|mid|midi|wav|au|mp3|ra|ram|zip|exe|pdf|txt|class|jar)(\?|#|$)/i;

/** Resolves `ref` against the archived page URL. Returns null for refs we must not touch. */
export function resolveRef(ref: string | undefined, base: string): string | null {
  if (!ref) return null;
  const clean = ref.trim().replace(/[\n\r\t]/g, "");
  if (!clean || SKIP.test(clean)) return null;
  // Already proxied (idempotency).
  if (clean.startsWith("/api/asset?") || clean.startsWith("/api/raise?")) return null;
  try {
    const u = new URL(clean, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function assetPath(ts: string, url: string): string {
  return `/api/asset?ts=${ts}&url=${encodeURIComponent(url)}`;
}

export function raisePath(ts: string, url: string): string {
  return `/api/raise?ts=${ts}&url=${encodeURIComponent(url)}`;
}

export function isAssetUrl(url: string): boolean {
  try {
    return ASSET_EXT.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Rewrites url(...) and @import inside CSS so backgrounds and fonts load from the archive. */
export function rewriteCss(css: string, base: string, ts: string, autopsy?: Autopsy): string {
  const swap = (ref: string) => {
    const abs = resolveRef(ref, base);
    if (!abs) return null;
    if (autopsy) autopsy.cssUrls++;
    return assetPath(ts, abs);
  };
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (whole, q: string, ref: string) => {
      const p = swap(ref);
      return p ? `url(${q}${p}${q})` : whole;
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (whole, q: string, ref: string) => {
      const p = swap(ref);
      return p ? `@import ${q}${p}${q}` : whole;
    });
}

/** Injected into every raised page: keeps old JS from killing the page and reports to the Necronet shell. */
function runtimeScript(ts: string, original: string, autopsy: Autopsy): string {
  const payload = JSON.stringify({ ts, original, autopsy }).replace(/</g, "\\u003c");
  return `<script data-necronet>(function(){var N=${payload};
function post(m){try{parent.postMessage(Object.assign({necronet:true},m),"*")}catch(e){}}
window.onerror=function(msg){post({type:"error",message:String(msg).slice(0,200)});return true;};
window.addEventListener("load",function(){post({type:"nav",ts:N.ts,url:N.original,title:document.title||"",autopsy:N.autopsy});});
})();</script>`;
}

const STYLE_FIXES = `<style data-necronet>
blink{animation:necro-blink 1s step-end infinite}
@keyframes necro-blink{50%{visibility:hidden}}
</style>`;

function ruffleScripts(): string {
  const base = `https://unpkg.com/@ruffle-rs/ruffle@${RUFFLE_VERSION}/`;
  return `<script data-necronet>window.RufflePlayer=window.RufflePlayer||{};window.RufflePlayer.config={autoplay:"on",unmuteOverlay:"visible",splashScreen:false,publicPath:"${base}",allowScriptAccess:false};</script><script data-necronet src="${base}ruffle.js"></script>`;
}

export type Resurrection = { html: string; autopsy: Autopsy };

const SWF = /\.swf(\?|#|$)/i;
export const MIDI_REGEX = /\.midi?(\?|#|$)/i;

const MIDI_LIB = "https://cdn.jsdelivr.net/combine/npm/tone@14.7.58,npm/@magenta/music@1.23.1/es6/core.js,npm/focus-visible@5,npm/html-midi-player@1.5.0";
const MIDI_SOUNDFONT = "https://storage.googleapis.com/magentadata/js/soundfonts/sgm_plus";

/** Injects an inline 'Play the soundtrack' pill control. Loads html-midi-player lazily on first click. */
function midiPlayerScript(midiUrls: string[], year: string): string {
  // Serialise the array safely into a JS literal
  const urlsJson = JSON.stringify(midiUrls).replace(/</g, "\\u003c");
  const yearLabel = year ? ` (${year})` : "";
  return `<script data-necronet-midi>(function(){
var URLS=${urlsJson};
var lib="${MIDI_LIB}";
var sf="${MIDI_SOUNDFONT}";
var loaded=false,player=null,playing=false;
var btn=document.createElement("button");
btn.setAttribute("data-necronet-midi-btn","");
btn.textContent="\\u25B6 Play the soundtrack${yearLabel}";
btn.style.cssText="position:fixed;bottom:18px;left:18px;z-index:9999;padding:7px 14px;background:#0a0a0a;border:1px solid #0a0a0a;border-radius:999px;color:#fff;font:500 12px/1 'Geist',system-ui,sans-serif;box-shadow:0 8px 24px -8px rgba(0,0,0,.4);cursor:pointer;opacity:0.92";
document.body.appendChild(btn);
function fail(){btn.disabled=false;btn.style.animation="";btn.textContent="Soundtrack could not be raised";btn.style.background="#fff";btn.style.borderColor="#e5322d";btn.style.color="#e5322d";}
function startPlayer(){
  player=document.createElement("midi-player");
  player.setAttribute("src",URLS[0]);
  player.setAttribute("sound-font",sf);
  player.style.display="none";
  document.body.appendChild(player);
  player.addEventListener("load",function(){player.start();playing=true;btn.disabled=false;btn.style.animation="";btn.textContent="\\u23F9 Stop soundtrack${yearLabel}";});
  player.addEventListener("error",function(){fail();});
}
btn.addEventListener("click",function(){
  if(!loaded){
    loaded=true;
    btn.disabled=true;
    btn.textContent="\\u29D7 Summoning the soundtrack\\u2026";
    btn.style.animation="__nm_pulse 1.2s ease-in-out infinite";
    var style=document.createElement("style");
    style.textContent="@keyframes __nm_pulse{0%,100%{opacity:0.92}50%{opacity:0.4}}";
    document.head.appendChild(style);
    var timer=setTimeout(function(){fail();},30000);
    var s=document.createElement("script");
    s.src=lib;
    s.onload=function(){clearTimeout(timer);startPlayer();};
    s.onerror=function(){clearTimeout(timer);fail();};
    document.head.appendChild(s);
    return;
  }
  if(player){
    if(playing){player.stop();playing=false;btn.textContent="\\u25B6 Play the soundtrack${yearLabel}";}
    else{player.start();playing=true;btn.textContent="\\u23F9 Stop soundtrack${yearLabel}";}
  }
});
})();</script>`;
}

/** Absolute URLs of every Flash movie a raw archived page asks for. */
export function findFlashUrls(html: string, base: string): string[] {
  const $ = cheerio.load(html, { scriptingEnabled: false });
  const refs = [
    ...$("embed[src]").map((_, n) => $(n).attr("src")).get(),
    ...$("object[data]").map((_, n) => $(n).attr("data")).get(),
    ...$("param").filter((_, n) => /^(movie|src|filename)$/i.test($(n).attr("name") ?? "")).map((_, n) => $(n).attr("value")).get(),
  ];
  const urls = refs.map((r) => resolveRef(r, base)).filter((u): u is string => !!u && SWF.test(u));
  return [...new Set(urls)];
}

/** Real SWFs start with FWS (plain), CWS (zlib) or ZWS (LZMA). Anything else is an archived error page. */
export function isSwf(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false;
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2]);
  return sig === "FWS" || sig === "CWS" || sig === "ZWS";
}

function flashPlaque(width?: string, height?: string): string {
  const dim = (v: string | undefined, d: string) => (v && /^\d+%?$/.test(v) ? (v.endsWith("%") ? v : `${v}px`) : d);
  return `<div data-necronet-flash-lost style="display:inline-grid;place-items:center;width:${dim(width, "320px")};height:${dim(height, "240px")};max-width:100%;background:#f7f7f5;border:1px solid rgba(10,10,10,.16);border-radius:10px;color:#6f6f6b;font:13px/1.5 system-ui,sans-serif;text-align:center">This Flash movie was never archived.<br>It is lost to time.</div>`;
}

/**
 * Rewires an archived HTML page so that every image, stylesheet, script, frame and link
 * resolves through Necronet (and therefore through the Wayback Machine at the same moment in time).
 */
export function resurrectHtml(
  html: string,
  opts: { base: string; ts: string; charset?: string; lostFlash?: Set<string> },
): Resurrection {
  const { base, ts } = opts;
  const autopsy = emptyAutopsy(opts.charset);
  const $ = cheerio.load(html, { scriptingEnabled: false });

  const toAsset = (el: cheerio.Cheerio<any>, attr: string, counter?: keyof Autopsy) => {
    const abs = resolveRef(el.attr(attr), base);
    if (!abs) return;
    el.attr(attr, assetPath(ts, abs));
    if (counter) (autopsy[counter] as number)++;
  };
  const toPage = (el: cheerio.Cheerio<any>, attr: string, counter: keyof Autopsy) => {
    const abs = resolveRef(el.attr(attr), base);
    if (!abs) return;
    el.attr(attr, isAssetUrl(abs) ? assetPath(ts, abs) : raisePath(ts, abs));
    (autopsy[counter] as number)++;
  };

  $("img[src], input[type=image][src]").each((_, n) => toAsset($(n), "src", "imagesRestored"));
  $("img[lowsrc]").each((_, n) => toAsset($(n), "lowsrc"));
  $("[background]").each((_, n) => toAsset($(n), "background", "imagesRestored"));
  $("link[href]").each((_, n) => {
    const el = $(n);
    const rel = (el.attr("rel") ?? "").toLowerCase();
    toAsset(el, "href", rel.includes("stylesheet") ? "stylesheets" : undefined);
  });
  $("script[src]").each((_, n) => toAsset($(n), "src", "scripts"));
  $("script:not([src])").each(() => {
    autopsy.scripts++;
  });
  $("audio[src], video[src], source[src]").each((_, n) => toAsset($(n), "src"));

  // Sound: <bgsound> and MIDI embeds.
  // Collect asset URLs, remove/neutralise the original tags (browsers can't play MIDI natively),
  // then inject a 'Play soundtrack' control if any MIDI was found.
  const midiUrlsRaw: string[] = [];
  $("bgsound[src]").each((_, n) => {
    const el = $(n);
    const abs = resolveRef(el.attr("src"), base);
    if (abs && MIDI_REGEX.test(abs)) {
      midiUrlsRaw.push(assetPath(ts, abs));
      autopsy.midi++;
    }
    // <bgsound> is always removed — no browser supports it and it autoplays without consent.
    el.remove();
  });
  $("embed[src]").each((_, n) => {
    const el = $(n);
    const src = el.attr("src") ?? "";
    if (MIDI_REGEX.test(src)) {
      const abs = resolveRef(src, base);
      if (abs) midiUrlsRaw.push(assetPath(ts, abs));
      autopsy.midi++;
      el.remove();
    }
  });
  $("object[data]").each((_, n) => {
    const el = $(n);
    const data = el.attr("data") ?? "";
    if (MIDI_REGEX.test(data)) {
      const abs = resolveRef(data, base);
      if (abs) midiUrlsRaw.push(assetPath(ts, abs));
      autopsy.midi++;
      el.remove();
    }
  });
  // Deduplicate while preserving order
  const midiUrlList = [...new Set(midiUrlsRaw)];
  if (midiUrlList.length > 0) {
    autopsy.midiRestored = 1;
  }

  // Flash the archive never kept: swap the whole plugin block for a plaque before Ruffle chokes on an error page.
  const lost = opts.lostFlash;
  if (lost?.size) {
    const isLost = (ref: string | undefined) => {
      const abs = resolveRef(ref, base);
      return !!abs && lost.has(abs);
    };
    $("object").each((_, n) => {
      const el = $(n);
      if (!el.parent().length || el.parents("object").length) return;
      const refs = [
        el.attr("data"),
        ...el.find("param").filter((_, p) => /^(movie|src|filename)$/i.test($(p).attr("name") ?? "")).map((_, p) => $(p).attr("value")).get(),
        ...el.find("embed").map((_, e) => $(e).attr("src")).get(),
      ];
      if (!refs.some(isLost)) return;
      const inner = el.find("embed").first();
      el.replaceWith(flashPlaque(el.attr("width") ?? inner.attr("width"), el.attr("height") ?? inner.attr("height")));
      autopsy.flashLost++;
    });
    $("embed[src]").each((_, n) => {
      const el = $(n);
      if (!isLost(el.attr("src"))) return;
      el.replaceWith(flashPlaque(el.attr("width"), el.attr("height")));
      autopsy.flashLost++;
    });
  }

  // Flash and other plugins.
  $("embed[src]").each((_, n) => {
    const el = $(n);
    const src = el.attr("src") ?? "";
    if (/\.swf(\?|$)/i.test(src)) autopsy.flash++;
    toAsset(el, "src");
  });
  $("object[data]").each((_, n) => {
    const el = $(n);
    if (/\.swf(\?|$)/i.test(el.attr("data") ?? "") || /flash/i.test(el.attr("type") ?? "")) autopsy.flash++;
    toAsset(el, "data");
  });
  $("object").each((_, n) => {
    const el = $(n);
    if (el.attr("data")) return;
    if (/D27CDB6E-AE6D-11cf-96B8-444553540000/i.test(el.attr("classid") ?? "")) autopsy.flash++;
  });
  $("param").each((_, n) => {
    const el = $(n);
    if (/^(movie|src|filename)$/i.test(el.attr("name") ?? "")) toAsset(el, "value");
  });
  $("applet").each((_, n) => {
    autopsy.applets++;
    const el = $(n);
    el.replaceWith(
      `<div data-necronet-applet style="display:inline-block;padding:8px 12px;border:1px solid rgba(10,10,10,.16);border-radius:8px;background:#f7f7f5;color:#6f6f6b;font:13px system-ui,sans-serif">Java applet "${(el.attr("code") ?? "unknown").replace(/[<>"]/g, "")}" could not be raised</div>`,
    );
  });

  // Navigation: links, image maps, frames. All stay inside the Necronet time bubble.
  $("a[href], area[href]").each((_, n) => {
    const el = $(n);
    toPage(el, "href", "linksRewired");
    if (el.attr("target") === "_top" || el.attr("target") === "_parent") el.attr("target", "_self");
  });
  $("frame[src], iframe[src]").each((_, n) => toPage($(n), "src", "frames"));

  // Forms posted to 1999 servers that no longer exist; disable instead of 404ing.
  $("form").each((_, n) => {
    const el = $(n);
    el.attr("action", "javascript:void(0)");
    el.attr("data-necronet-form", "disabled");
    autopsy.formsDisabled++;
  });

  // CSS in <style> blocks and style="" attributes.
  $("style").each((_, n) => {
    const el = $(n);
    el.text(rewriteCss(el.text(), base, ts, autopsy));
  });
  $("[style]").each((_, n) => {
    const el = $(n);
    el.attr("style", rewriteCss(el.attr("style") ?? "", base, ts, autopsy));
  });

  autopsy.blinkTags = $("blink").length;
  autopsy.marquees = $("marquee").length;

  // Old <base href> would break our rewritten relative paths.
  $("base").remove();

  const inject = runtimeScript(ts, base, autopsy) + STYLE_FIXES + (autopsy.flash > 0 ? ruffleScripts() : "");
  const head = $("head");
  if (head.length) head.prepend(inject);
  else $.root().prepend(inject);

  // MIDI player control: injected at end of body so the button renders after the page content.
  if (midiUrlList.length > 0) {
    const year = ts.slice(0, 4);
    const midiInject = midiPlayerScript(midiUrlList, year);
    const body = $("body");
    if (body.length) body.append(midiInject);
    else $.root().append(midiInject);
  }

  return { html: $.html(), autopsy };
}

/** Pulls the living content out of a page so Claude can rebuild it. */
export function extractEssence(html: string, opts: { base: string; ts: string }) {
  const $ = cheerio.load(html, { scriptingEnabled: false });
  $("script, style, noscript").remove();
  const title = $("title").first().text().trim();
  const bg = $("body").attr("bgcolor") ?? "";
  const text = $("body").attr("text") ?? "";
  const link = $("body").attr("link") ?? "";
  const images: { src: string; alt: string }[] = [];
  $("img[src]").each((_, n) => {
    const abs = resolveRef($(n).attr("src"), opts.base);
    if (abs && images.length < 40) images.push({ src: assetPath(opts.ts, abs), alt: ($(n).attr("alt") ?? "").trim() });
  });
  const links: { href: string; text: string }[] = [];
  $("a[href]").each((_, n) => {
    const abs = resolveRef($(n).attr("href"), opts.base);
    const t = $(n).text().replace(/\s+/g, " ").trim();
    if (abs && t && links.length < 80) links.push({ href: isAssetUrl(abs) ? assetPath(opts.ts, abs) : raisePath(opts.ts, abs), text: t });
  });
  const body = $("body").text().replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  return { title, palette: { bg, text, link }, images, links, body };
}
