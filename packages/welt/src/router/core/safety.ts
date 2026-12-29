const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export function isForbiddenKey(key: string): boolean {
  if (FORBIDDEN_KEYS.has(key)) return true;
  // Also reject bracket-notation keys that reference prototype chain segments.
  if (key.includes("[")) {
    const parts = key.split(/[\[\].]+/);
    for (const part of parts) {
      if (FORBIDDEN_KEYS.has(part)) return true;
    }
  }
  return false;
}

export function safeRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

export function sanitizeParams(
  raw: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const out = safeRecord<string | undefined>();
  for (const key of Object.keys(raw)) {
    if (isForbiddenKey(key)) continue;
    out[key] = raw[key];
  }
  return out;
}

export function parseSafeSearchParams(
  search: string,
): Record<string, string | readonly string[]> {
  const out = safeRecord<string | string[]>();
  const query = search.startsWith("?") ? search.slice(1) : search;
  if (!query) return out;
  const sp = new URLSearchParams(query);
  for (const [rawKey, value] of sp.entries()) {
    if (isForbiddenKey(rawKey)) continue;
    const existing = out[rawKey];
    if (existing === undefined) {
      out[rawKey] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      out[rawKey] = [existing, value];
    }
  }
  return out;
}

export function safeDecodeSegment(raw: string): string | null {
  if (raw.includes("\0")) return null;
  try {
    const decoded = decodeURIComponent(raw);
    if (decoded.includes("\0")) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function normalizePathname(raw: string): string | null {
  if (raw.includes("\0") || raw.includes("\r") || raw.includes("\n")) {
    return null;
  }
  let path = raw.trim();
  if (!path) return "/";
  if (!path.startsWith("/")) path = "/" + path;
  // Collapse multiple slashes.
  path = path.replace(/\/{2,}/g, "/");
  // Remove trailing slash except for root.
  if (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  return path;
}

export function splitPathname(pathname: string): readonly string[] | null {
  const normalized = normalizePathname(pathname);
  if (normalized === null) return null;
  if (normalized === "/") return [];
  const rawParts = normalized.slice(1).split("/");
  const decoded: string[] = [];
  for (const part of rawParts) {
    const value = safeDecodeSegment(part);
    if (value === null) return null;
    decoded.push(value);
  }
  return decoded;
}

export function splitUrl(raw: string): {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
} {
  let rest = raw;
  let hash = "";
  const hashIdx = rest.indexOf("#");
  if (hashIdx >= 0) {
    hash = rest.slice(hashIdx);
    rest = rest.slice(0, hashIdx);
  }
  let search = "";
  const queryIdx = rest.indexOf("?");
  if (queryIdx >= 0) {
    search = rest.slice(queryIdx);
    rest = rest.slice(0, queryIdx);
  }
  const pathname = normalizePathname(rest) ?? "/";
  return { pathname, search, hash };
}
