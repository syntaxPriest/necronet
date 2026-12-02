---
inclusion: always
---

# Structure steering

```
app/
  page.tsx              full-screen stage: crypt → diagnosis → ritual → raised view
  globals.css           design tokens + all styles
  api/probe/route.ts    vitals check + Wayback CDX index (one capture per month)
  api/raise/route.ts    fetch raw capture (id_), decode, resurrectHtml(), serve
  api/asset/route.ts    proxied archived assets; CSS gets url() rewriting
  api/modernize/route.ts  streams a Claude rebuild of the page ("Reborn")
lib/
  wayback.ts            archive client: normalizeUrl, checkVitals, listSnapshots, fetchCapture, decodeHtml
  rewrite.ts            pure reanimation engine: resurrectHtml, rewriteCss, extractEssence
  *.test.ts             property-based tests
```

Rules:
- `lib/` stays pure and framework-free where possible so it can be tested with `node --test`.
- UI is one full-screen stage with floating controls (HUD, drawers, scrubber), not a scrolling page.
- New repair types must add a counter to `Autopsy`, a row in the Autopsy drawer, and a property test.
