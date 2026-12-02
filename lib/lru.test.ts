// Tests for the LRU cache and retry decision. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { LRU } from "./lru.ts";
import { shouldRetry } from "./wayback.ts";

// ── shouldRetry ───────────────────────────────────────────────────────────────

test("shouldRetry: retries on 429", () => {
  assert.equal(shouldRetry(429), true);
});

test("shouldRetry: retries on all 5xx", () => {
  for (const status of [500, 502, 503, 504, 599]) {
    assert.equal(shouldRetry(status), true, `expected retry on ${status}`);
  }
});

test("shouldRetry: does not retry on 4xx other than 429", () => {
  for (const status of [400, 401, 403, 404, 410, 422]) {
    assert.equal(shouldRetry(status), false, `expected no retry on ${status}`);
  }
});

test("shouldRetry: does not retry on 2xx or 3xx", () => {
  for (const status of [200, 201, 301, 302, 304]) {
    assert.equal(shouldRetry(status), false, `expected no retry on ${status}`);
  }
});

test("shouldRetry: retries on AbortError", () => {
  const err = Object.assign(new Error("aborted"), { name: "AbortError" });
  assert.equal(shouldRetry(err), true);
});

test("shouldRetry: does not retry on generic Error", () => {
  assert.equal(shouldRetry(new Error("network failed")), false);
});

test("shouldRetry: does not retry on TypeError", () => {
  assert.equal(shouldRetry(new TypeError("failed to fetch")), false);
});

// ── LRU: basic get / set / has ────────────────────────────────────────────────

test("LRU: get returns undefined for missing key", () => {
  const lru = new LRU<string, number>();
  assert.equal(lru.get("x"), undefined);
});

test("LRU: set and get round-trip", () => {
  const lru = new LRU<string, number>();
  lru.set("a", 1);
  assert.equal(lru.get("a"), 1);
});

test("LRU: has reflects set and delete", () => {
  const lru = new LRU<string, number>();
  assert.equal(lru.has("a"), false);
  lru.set("a", 42);
  assert.equal(lru.has("a"), true);
  lru.delete("a");
  assert.equal(lru.has("a"), false);
});

test("LRU: size tracks entry count", () => {
  const lru = new LRU<string, number>({ maxEntries: 10 });
  lru.set("a", 1);
  lru.set("b", 2);
  assert.equal(lru.size, 2);
  lru.delete("a");
  assert.equal(lru.size, 1);
});

test("LRU: overwrite keeps size stable", () => {
  const lru = new LRU<string, number>({ maxEntries: 10 });
  lru.set("a", 1);
  lru.set("a", 2);
  assert.equal(lru.size, 1);
  assert.equal(lru.get("a"), 2);
});

test("LRU: clear empties the cache", () => {
  const lru = new LRU<string, number>({ maxEntries: 10 });
  lru.set("a", 1);
  lru.set("b", 2);
  lru.clear();
  assert.equal(lru.size, 0);
  assert.equal(lru.totalBytes, 0);
  assert.equal(lru.get("a"), undefined);
});

// ── LRU: eviction order ───────────────────────────────────────────────────────

test("LRU: evicts the least-recently-used entry when maxEntries is reached", () => {
  const lru = new LRU<string, number>({ maxEntries: 3 });
  lru.set("a", 1);
  lru.set("b", 2);
  lru.set("c", 3);
  // "a" is LRU; inserting "d" should evict it.
  lru.set("d", 4);
  assert.equal(lru.size, 3);
  assert.equal(lru.has("a"), false, "oldest entry should have been evicted");
  assert.equal(lru.has("b"), true);
  assert.equal(lru.has("c"), true);
  assert.equal(lru.has("d"), true);
});

test("LRU: get refreshes recency so the accessed entry survives eviction", () => {
  const lru = new LRU<string, number>({ maxEntries: 3 });
  lru.set("a", 1);
  lru.set("b", 2);
  lru.set("c", 3);
  // Touch "a" so it moves to MRU position; now "b" is LRU.
  lru.get("a");
  lru.set("d", 4);
  assert.equal(lru.has("a"), true, "accessed entry should survive eviction");
  assert.equal(lru.has("b"), false, "newly LRU entry should have been evicted");
});

test("LRU: eviction order: last inserted without reads is evicted first", () => {
  const lru = new LRU<string, number>({ maxEntries: 2 });
  lru.set("x", 10);
  lru.set("y", 20);
  lru.set("z", 30); // "x" evicted
  assert.equal(lru.has("x"), false);
  assert.equal(lru.has("y"), true);
  assert.equal(lru.has("z"), true);
});

// ── LRU: byte-size limit ──────────────────────────────────────────────────────

test("LRU: evicts when total bytes exceed maxBytes", () => {
  // Each value is a 10-byte buffer; allow 25 bytes total → max 2 entries.
  const sizeOf = (v: Uint8Array) => v.byteLength;
  const lru = new LRU<string, Uint8Array>({ maxEntries: 100, maxBytes: 25, sizeOf });
  const buf = new Uint8Array(10);
  lru.set("a", buf);
  lru.set("b", buf);
  assert.equal(lru.size, 2);
  assert.equal(lru.totalBytes, 20);

  lru.set("c", buf); // now 30 bytes → "a" (LRU) must be evicted
  assert.equal(lru.size, 2);
  assert.ok(lru.totalBytes <= 25, `totalBytes ${lru.totalBytes} exceeds maxBytes 25`);
  assert.equal(lru.has("a"), false);
});

test("LRU: totalBytes is updated on delete", () => {
  const lru = new LRU<string, Uint8Array>({
    maxBytes: 1_000_000,
    sizeOf: (v) => v.byteLength,
  });
  const buf = new Uint8Array(100);
  lru.set("a", buf);
  assert.equal(lru.totalBytes, 100);
  lru.delete("a");
  assert.equal(lru.totalBytes, 0);
});

test("LRU: overwriting a key updates totalBytes correctly", () => {
  const lru = new LRU<string, Uint8Array>({
    maxBytes: 1_000_000,
    sizeOf: (v) => v.byteLength,
  });
  lru.set("a", new Uint8Array(100));
  lru.set("a", new Uint8Array(200)); // replace with larger value
  assert.equal(lru.totalBytes, 200);
  assert.equal(lru.size, 1);
});

// ── LRU: fast-check property ──────────────────────────────────────────────────

test("property: totalBytes never exceeds maxBytes for any sequence of set operations", () => {
  const MAX_BYTES = 500;

  // Arbitrary sequence of (key, byteLength) pairs.
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          key: fc.string({ minLength: 1, maxLength: 4 }),
          size: fc.integer({ min: 0, max: 200 }),
        }),
        { minLength: 0, maxLength: 50 },
      ),
      (ops) => {
        const lru = new LRU<string, Uint8Array>({
          maxEntries: 100,
          maxBytes: MAX_BYTES,
          sizeOf: (v) => v.byteLength,
        });

        for (const { key, size } of ops) {
          lru.set(key, new Uint8Array(size));
          assert.ok(
            lru.totalBytes <= MAX_BYTES,
            `totalBytes ${lru.totalBytes} exceeded maxBytes ${MAX_BYTES} after set("${key}", ${size})`,
          );
        }
      },
    ),
  );
});

test("property: size never exceeds maxEntries for any sequence of set operations", () => {
  const MAX_ENTRIES = 10;

  fc.assert(
    fc.property(
      fc.array(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 0, maxLength: 100 }),
      (keys) => {
        const lru = new LRU<string, number>({ maxEntries: MAX_ENTRIES });
        for (const key of keys) {
          lru.set(key, 1);
          assert.ok(
            lru.size <= MAX_ENTRIES,
            `size ${lru.size} exceeded maxEntries ${MAX_ENTRIES}`,
          );
        }
      },
    ),
  );
});

test("property: getting an existing key never evicts it on the next insert", () => {
  // After touching key K, inserting one new entry must not evict K
  // as long as there is room (cache not over limits).
  fc.assert(
    fc.property(
      // 3-5 distinct initial keys so there's something to access and something to evict.
      fc.uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { minLength: 3, maxLength: 5 }),
      fc.string({ minLength: 1, maxLength: 4 }),
      (initialKeys, newKey) => {
        // Keep the new key distinct from initial keys so it actually adds an entry.
        fc.pre(!initialKeys.includes(newKey));

        const MAX = initialKeys.length; // exactly full after setup
        const lru = new LRU<string, number>({ maxEntries: MAX });
        for (const k of initialKeys) lru.set(k, 1);

        // Access the first key, making it MRU.
        const accessed = initialKeys[0];
        lru.get(accessed);

        // Add one new key — this should evict LRU, not `accessed`.
        lru.set(newKey, 1);

        assert.equal(lru.has(accessed), true, `accessed key "${accessed}" was wrongly evicted`);
      },
    ),
  );
});
