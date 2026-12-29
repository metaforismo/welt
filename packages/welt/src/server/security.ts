import { isForbiddenKey, safeRecord } from "../router/core/safety.js";

export class SecurityError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.name = "SecurityError";
    this.code = code;
    this.status = status;
  }
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// Reject all C0 control characters (except HTAB in general headers) and DEL.
const HEADER_CONTROL_CHAR_RE = /[\x00-\x08\x0a-\x1f\x7f]/;
const STRICT_CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export function assertSafeHeaderName(name: string): void {
  if (!HEADER_NAME_RE.test(name)) {
    throw new SecurityError(
      "WELT_ERR_HEADER_INJECTION",
      400,
      `Invalid HTTP header name "${name}".`,
    );
  }
}

export function assertSafeHeaderValue(value: string): void {
  if (HEADER_CONTROL_CHAR_RE.test(value)) {
    throw new SecurityError(
      "WELT_ERR_HEADER_INJECTION",
      400,
      "HTTP header value contains forbidden control characters.",
    );
  }
}

export function assertSafeCookiePath(path: string): void {
  if (
    !path.startsWith("/") ||
    STRICT_CONTROL_CHAR_RE.test(path) ||
    path.includes(";") ||
    path.includes("\\")
  ) {
    throw new SecurityError(
      "WELT_ERR_HEADER_INJECTION",
      400,
      `Invalid cookie Path "${path}".`,
    );
  }
}

/**
 * Extract the raw pathname from a request URL string before `new URL()` collapses dot segments.
 */
export function extractRawPathname(rawUrl: string): string {
  const schemeIdx = rawUrl.indexOf("://");
  let start = 0;
  if (schemeIdx >= 0) {
    const slashAfterHost = rawUrl.indexOf("/", schemeIdx + 3);
    if (slashAfterHost < 0) return "/";
    start = slashAfterHost;
  }
  let end = rawUrl.length;
  const q = rawUrl.indexOf("?", start);
  if (q >= 0 && q < end) end = q;
  const h = rawUrl.indexOf("#", start);
  if (h >= 0 && h < end) end = h;
  return rawUrl.slice(start, end) || "/";
}

/**
 * Reject double slashes, encoded slashes/backslashes/NULs, encoded/double-encoded dots,
 * and raw dot-traversal segments in incoming HTTP request pathnames.
 */
export function assertSafeRequestPathname(rawPathname: string): void {
  if (STRICT_CONTROL_CHAR_RE.test(rawPathname)) {
    throw new SecurityError(
      "WELT_ERR_BAD_PATH",
      400,
      "Request pathname contains forbidden control characters.",
    );
  }
  if (rawPathname.includes("//")) {
    throw new SecurityError(
      "WELT_ERR_BAD_PATH",
      400,
      "Double slashes are not permitted in request paths.",
    );
  }
  if (
    rawPathname.includes("\\") ||
    /(%2f|%5c|%00|%252e|%252f|%255c|%2500)/i.test(rawPathname)
  ) {
    throw new SecurityError(
      "WELT_ERR_PATH_ESCAPE",
      400,
      "Encoded slashes, backslashes, NUL bytes, or double-encoded traversal sequences are forbidden.",
    );
  }

  const rawSegments = rawPathname.split("/");
  for (const rawSeg of rawSegments) {
    if (!rawSeg) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      throw new SecurityError(
        "WELT_ERR_PATH_ESCAPE",
        400,
        "Malformed percent-encoding in URL path.",
      );
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0") ||
      STRICT_CONTROL_CHAR_RE.test(decoded) ||
      /(%2e|%2f|%5c|%00)/i.test(decoded)
    ) {
      throw new SecurityError(
        "WELT_ERR_PATH_ESCAPE",
        400,
        "Path traversal or encoded path separators are forbidden.",
      );
    }
  }
}

export interface RedirectValidationOptions {
  readonly external?: boolean;
  readonly allowedOrigins?: readonly string[];
}

export function validateRedirectTarget(
  rawTarget: string,
  requestUrl: string | URL,
  options: RedirectValidationOptions = {},
): string {
  if (typeof rawTarget !== "string" || rawTarget.length === 0) {
    throw new SecurityError("WELT_ERR_OPEN_REDIRECT", 400, "Redirect target must be non-empty.");
  }
  if (STRICT_CONTROL_CHAR_RE.test(rawTarget)) {
    throw new SecurityError(
      "WELT_ERR_HEADER_INJECTION",
      400,
      "Redirect target contains forbidden control characters.",
    );
  }
  const trimmed = rawTarget.trim();
  // Reject backslashes (browsers normalize /\evil.com to //evil.com).
  if (trimmed.includes("\\")) {
    throw new SecurityError(
      "WELT_ERR_OPEN_REDIRECT",
      400,
      `Unsafe redirect target "${trimmed}".`,
    );
  }
  // Reject dangerous schemes.
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    throw new SecurityError(
      "WELT_ERR_OPEN_REDIRECT",
      400,
      `Forbidden redirect scheme in "${trimmed}".`,
    );
  }
  // Protocol-relative URLs like //evil.com are open redirects.
  if (trimmed.startsWith("//")) {
    if (!options.external) {
      throw new SecurityError(
        "WELT_ERR_OPEN_REDIRECT",
        400,
        `Protocol-relative redirect "${trimmed}" is blocked.`,
      );
    }
  }

  const base = typeof requestUrl === "string" ? new URL(requestUrl) : requestUrl;
  let resolved: URL;
  try {
    resolved = new URL(trimmed, base);
  } catch {
    throw new SecurityError("WELT_ERR_OPEN_REDIRECT", 400, `Invalid redirect URL "${trimmed}".`);
  }

  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    throw new SecurityError(
      "WELT_ERR_OPEN_REDIRECT",
      400,
      `Unsupported redirect protocol "${resolved.protocol}".`,
    );
  }

  if (resolved.origin !== base.origin) {
    const allowed = options.allowedOrigins?.includes(resolved.origin) ?? false;
    if (!options.external && !allowed) {
      throw new SecurityError(
        "WELT_ERR_OPEN_REDIRECT",
        400,
        `Cross-origin redirect to "${resolved.origin}" is blocked.`,
      );
    }
    return resolved.toString();
  }

  // Relative or same-origin URL: return normalized path + search + hash.
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  return resolved.pathname + resolved.search + resolved.hash;
}

export interface CsrfCheckOptions {
  /** Require at least one of Origin, Referer, or Sec-Fetch-Site when Cookie header is present. */
  readonly requireOriginOnCookies?: boolean;
}

export function verifyCsrfOrigin(request: Request, options: CsrfCheckOptions = {}): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const url = new URL(request.url);
  const expectedOrigin = url.origin;

  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    throw new SecurityError(
      "WELT_ERR_CSRF",
      403,
      `Cross-site ${method} request blocked (Sec-Fetch-Site: ${secFetchSite}).`,
    );
  }

  const origin = request.headers.get("origin");
  if (origin !== null) {
    if (origin === "null" || origin !== expectedOrigin) {
      throw new SecurityError(
        "WELT_ERR_CSRF",
        403,
        `Cross-origin ${method} request blocked (Origin: ${origin}).`,
      );
    }
    return;
  }

  const referer = request.headers.get("referer");
  if (referer !== null) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin !== expectedOrigin) {
        throw new SecurityError(
          "WELT_ERR_CSRF",
          403,
          `Cross-origin ${method} request blocked (Referer origin mismatch).`,
        );
      }
      return;
    } catch (err) {
      if (err instanceof SecurityError) throw err;
      throw new SecurityError("WELT_ERR_CSRF", 403, "Invalid Referer header on form submission.");
    }
  }

  if (
    options.requireOriginOnCookies &&
    request.headers.has("cookie") &&
    secFetchSite !== "same-origin"
  ) {
    // Origin and Referer were absent. Never override even an empty Sec-Fetch-Site.
    if (secFetchSite === null) {
      const app = request.headers.get("x-welt-app")?.trim();
      if (app && app.length <= 200) return;
    }
    throw new SecurityError(
      "WELT_ERR_CSRF",
      403,
      `Authenticated ${method} request missing Origin, Referer, or Sec-Fetch-Site header.`,
    );
  }
}

export async function readBoundedBody(
  request: Request,
  maxBytes: number,
  bodyTimeoutMs = 10_000,
): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new SecurityError("WELT_ERR_BAD_BODY", 400, "Invalid Content-Length header.");
    }
    if (parsed > maxBytes) {
      throw new SecurityError(
        "WELT_ERR_BODY_TOO_LARGE",
        413,
        `Request body exceeds the ${maxBytes}-byte limit.`,
      );
    }
  }

  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = bodyTimeoutMs > 0 ? Date.now() + bodyTimeoutMs : 0;

  const readWithDeadline = (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (deadline === 0) return reader.read();
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return Promise.reject(
        new SecurityError(
          "WELT_ERR_BODY_TIMEOUT",
          408,
          `Request body timed out after ${bodyTimeoutMs} ms.`,
        ),
      );
    }
    return new Promise<ReadableStreamReadResult<Uint8Array>>((resolveRead, rejectRead) => {
      const timer = setTimeout(() => {
        rejectRead(
          new SecurityError(
            "WELT_ERR_BODY_TIMEOUT",
            408,
            `Request body timed out after ${bodyTimeoutMs} ms.`,
          ),
        );
      }, remaining);
      reader.read().then(
        (res) => {
          clearTimeout(timer);
          resolveRead(res);
        },
        (err) => {
          clearTimeout(timer);
          rejectRead(err);
        },
      );
    });
  };

  try {
    while (true) {
      const { done, value } = await readWithDeadline();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new SecurityError(
          "WELT_ERR_BODY_TOO_LARGE",
          413,
          `Request body exceeds the ${maxBytes}-byte limit.`,
        );
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof SecurityError && err.code === "WELT_ERR_BODY_TIMEOUT") {
      await reader.cancel().catch(() => undefined);
    }
    throw err;
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function stripPrototypeKeys(value: unknown, depth = 0, maxDepth = 32): unknown {
  if (depth > maxDepth) {
    throw new SecurityError(
      "WELT_ERR_JSON_DEPTH",
      400,
      `JSON nesting depth exceeds maximum of ${maxDepth}.`,
    );
  }
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPrototypeKeys(item, depth + 1, maxDepth));
  }
  const src = value as Record<string, unknown>;
  const out = safeRecord<unknown>();
  for (const key of Object.keys(src)) {
    if (isForbiddenKey(key)) continue;
    out[key] = stripPrototypeKeys(src[key], depth + 1, maxDepth);
  }
  return out;
}

export interface ParseBodyOptions {
  readonly bodyTimeoutMs?: number;
  readonly requireKnownContentType?: boolean;
}

export async function parseBoundedBody(
  request: Request,
  maxBytes: number,
  options: ParseBodyOptions = {},
): Promise<{
  readonly raw: Uint8Array;
  readonly formData: FormData | null;
  readonly json: unknown;
  readonly fields: Record<string, string | readonly string[]>;
}> {
  const rawCt = (request.headers.get("content-type") ?? "").trim();
  const ct = rawCt.toLowerCase();
  const isJson = ct.includes("application/json");
  const isUrlEncoded = ct.includes("application/x-www-form-urlencoded");
  const isMultipart = ct.includes("multipart/form-data");
  const requireKnown = options.requireKnownContentType ?? true;

  if (requireKnown && rawCt && !isJson && !isUrlEncoded && !isMultipart) {
    throw new SecurityError(
      "WELT_ERR_UNSUPPORTED_MEDIA_TYPE",
      415,
      `Unsupported Content-Type "${rawCt.split(";")[0]?.trim() ?? rawCt}". Expected application/x-www-form-urlencoded, multipart/form-data, or application/json.`,
    );
  }

  const raw = await readBoundedBody(request, maxBytes, options.bodyTimeoutMs ?? 10_000);
  const fields = safeRecord<string | string[]>();

  if (requireKnown && !rawCt && raw.byteLength > 0) {
    throw new SecurityError(
      "WELT_ERR_UNSUPPORTED_MEDIA_TYPE",
      415,
      "Missing Content-Type header on non-empty request body.",
    );
  }

  if (isJson) {
    const text = new TextDecoder().decode(raw);
    if (!text.trim()) {
      return { raw, formData: null, json: null, fields };
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      throw new SecurityError("WELT_ERR_BAD_JSON", 400, "Malformed JSON request body.");
    }
    const parsed = stripPrototypeKeys(decoded);
    return { raw, formData: null, json: parsed, fields };
  }

  if (isUrlEncoded) {
    const text = new TextDecoder().decode(raw);
    const sp = new URLSearchParams(text);
    const fd = new FormData();
    for (const [k, v] of sp.entries()) {
      if (isForbiddenKey(k)) continue;
      fd.append(k, v);
      const prev = fields[k];
      if (prev === undefined) fields[k] = v;
      else if (Array.isArray(prev)) prev.push(v);
      else fields[k] = [prev, v];
    }
    return { raw, formData: fd, json: null, fields };
  }

  if (isMultipart) {
    // Reconstruct a synthetic Request with the already-bounded bytes so FormData parsing is strictly bounded.
    let rawFd: FormData;
    try {
      const boundedReq = new Request(request.url, {
        method: "POST",
        headers: { "content-type": rawCt },
        body: new Blob([raw as BlobPart]),
      });
      rawFd = await boundedReq.formData();
    } catch {
      throw new SecurityError("WELT_ERR_BAD_BODY", 400, "Malformed multipart/form-data body.");
    }
    const safeFd = new FormData();
    for (const [k, v] of rawFd.entries()) {
      if (isForbiddenKey(k)) continue;
      safeFd.append(k, v);
      if (typeof v === "string") {
        const prev = fields[k];
        if (prev === undefined) fields[k] = v;
        else if (Array.isArray(prev)) prev.push(v);
        else fields[k] = [prev, v];
      }
    }
    return { raw, formData: safeFd, json: null, fields };
  }

  return { raw, formData: null, json: null, fields };
}

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export interface SecurityHeaderOptions {
  readonly dev?: boolean;
  readonly cspDirectives?: Readonly<Record<string, string>>;
}

export function buildSecurityHeaders(
  nonce: string,
  options: SecurityHeaderOptions = {},
): Headers {
  const directives: Record<string, string> = {
    "default-src": "'self'",
    "script-src": options.dev
      ? `'self' 'nonce-${nonce}' 'unsafe-eval'`
      : `'self' 'nonce-${nonce}'`,
    "style-src": "'self' 'unsafe-inline'",
    "img-src": "'self' data: blob:",
    "font-src": "'self' data:",
    "connect-src": options.dev ? "'self' ws: wss:" : "'self'",
    "object-src": "'none'",
    "base-uri": "'self'",
    "frame-ancestors": "'self'",
    "form-action": "'self'",
    ...(options.cspDirectives ?? {}),
  };

  const csp = Object.entries(directives)
    .map(([k, v]) => `${k} ${v}`)
    .join("; ");

  const headers = new Headers();
  headers.set("content-security-policy", csp);
  headers.set("x-content-type-options", "nosniff");
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("x-frame-options", "SAMEORIGIN");
  headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  return headers;
}
