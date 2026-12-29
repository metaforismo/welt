export interface CacheEntry<T = unknown> {
  readonly value: T;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly tags: readonly string[];
  readonly path: string;
  readonly etag: string;
}

export interface CacheSetOptions {
  readonly revalidateSeconds: number;
  readonly tags?: readonly string[];
  readonly path: string;
}

/** Fast deterministic FNV-1a 64-bit hex ETag that runs in every JS runtime (Node, Bun, Workers). */
export function computeEtag(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `W/"${hex1}${hex2}-${input.length}"`;
}

export class RevalidationCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string, now = Date.now()): CacheEntry<T> | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    return entry as CacheEntry<T>;
  }

  set<T>(key: string, value: T, options: CacheSetOptions, now = Date.now()): CacheEntry<T> {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    const serialized = typeof value === "string" ? value : JSON.stringify(value ?? null);
    const entry: CacheEntry<T> = {
      value,
      createdAt: now,
      expiresAt: now + Math.max(0, options.revalidateSeconds) * 1000,
      tags: options.tags ? [...options.tags] : [],
      path: options.path,
      etag: computeEtag(serialized),
    };
    this.store.set(key, entry);
    return entry;
  }

  revalidateTag(tag: string): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.tags.includes(tag)) {
        this.store.delete(key);
        removed++;
      }
    }
    return removed;
  }

  revalidatePath(path: string): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.path === path) {
        this.store.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}

export const defaultCache = new RevalidationCache();

export function revalidateTag(tag: string): number {
  return defaultCache.revalidateTag(tag);
}

export function revalidatePath(path: string): number {
  return defaultCache.revalidatePath(path);
}
