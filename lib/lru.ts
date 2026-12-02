/**
 * Generic in-memory LRU cache with an optional byte-size limit.
 * No external dependencies. The byte estimate is provided by the caller
 * via a `sizeOf` function; if omitted every entry counts as 1 byte (so
 * maxBytes effectively acts as a second max-entries limit).
 *
 * Internally backed by a Map (guaranteed insertion-order iteration) with a
 * doubly-linked list for O(1) recency updates.
 */

interface Node<K, V> {
  key: K;
  value: V;
  bytes: number;
  prev: Node<K, V> | null;
  next: Node<K, V> | null;
}

export interface LRUOptions<K, V> {
  /** Maximum number of entries. Default: 200. */
  maxEntries?: number;
  /** Maximum total bytes across all entries. Default: 60 MB. */
  maxBytes?: number;
  /**
   * Returns the byte size of a single value. Called on `set`.
   * If omitted each entry counts as 1 byte.
   */
  sizeOf?: (value: V, key: K) => number;
}

export class LRU<K, V> {
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly sizeOf: (value: V, key: K) => number;

  private readonly map = new Map<K, Node<K, V>>();
  private head: Node<K, V> | null = null; // most-recently used
  private tail: Node<K, V> | null = null; // least-recently used
  private _totalBytes = 0;

  constructor(options: LRUOptions<K, V> = {}) {
    this.maxEntries = options.maxEntries ?? 200;
    this.maxBytes = options.maxBytes ?? 60 * 1024 * 1024; // 60 MB
    this.sizeOf = options.sizeOf ?? (() => 1);
  }

  get size(): number {
    return this.map.size;
  }

  get totalBytes(): number {
    return this._totalBytes;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  get(key: K): V | undefined {
    const node = this.map.get(key);
    if (!node) return undefined;
    this.moveToHead(node);
    return node.value;
  }

  set(key: K, value: V): void {
    const bytes = Math.max(0, this.sizeOf(value, key));

    if (this.map.has(key)) {
      const node = this.map.get(key)!;
      this._totalBytes -= node.bytes;
      node.value = value;
      node.bytes = bytes;
      this._totalBytes += bytes;
      this.moveToHead(node);
    } else {
      const node: Node<K, V> = { key, value, bytes, prev: null, next: null };
      this.map.set(key, node);
      this._totalBytes += bytes;
      this.prependToHead(node);
    }

    this.evict();
  }

  delete(key: K): boolean {
    const node = this.map.get(key);
    if (!node) return false;
    this.removeNode(node);
    this.map.delete(key);
    this._totalBytes -= node.bytes;
    return true;
  }

  clear(): void {
    this.map.clear();
    this.head = null;
    this.tail = null;
    this._totalBytes = 0;
  }

  // ── private helpers ───────────────────────────────────────────────────────

  private prependToHead(node: Node<K, V>): void {
    node.prev = null;
    node.next = this.head;
    if (this.head) this.head.prev = node;
    this.head = node;
    if (!this.tail) this.tail = node;
  }

  private moveToHead(node: Node<K, V>): void {
    if (node === this.head) return;
    this.removeNode(node);
    this.prependToHead(node);
  }

  private removeNode(node: Node<K, V>): void {
    if (node.prev) node.prev.next = node.next;
    else this.head = node.next;
    if (node.next) node.next.prev = node.prev;
    else this.tail = node.prev;
    node.prev = null;
    node.next = null;
  }

  private evict(): void {
    while (
      this.tail &&
      (this.map.size > this.maxEntries || this._totalBytes > this.maxBytes)
    ) {
      const lru = this.tail;
      this.removeNode(lru);
      this.map.delete(lru.key);
      this._totalBytes -= lru.bytes;
    }
  }
}
