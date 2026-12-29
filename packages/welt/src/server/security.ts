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
const CONTROL_CHAR_RE = /[\r\n\0]/;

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
  if (CONTROL_CHAR_RE.test(value)) {
    throw new SecurityError(
      "WELT_ERR_HEADER_INJECTION",
      400,
      "HTTP header value contains forbidden control characters.",
    );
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
  if (CONTROL_CHAR_RE.test(rawTarget)) {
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

export function verifyCsrfOrigin(request: Request): void {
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
    } catch (err) {
      if (err instanceof SecurityError) throw err;
      throw new SecurityError("WELT_ERR_CSRF", 403, "Invalid Referer header on form submission.");
    }
  }
}

export async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const parsed = Number(declared);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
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
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new SecurityError(
          "WELT_ERR_BODY_TOO_LARGE",
          413,
          `Request body exceeds the ${maxBytes}-byte limit.`,
        );
      }
      chunks.push(value);
    }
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

export function stripPrototypeKeys(value: unknown, depth = 0): unknown {
  if (depth > 24 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPrototypeKeys(item, depth + 1));
  }
  const src = value as Record<string, unknown>;
  const out = safeRecord<unknown>();
  for (const key of Object.keys(src)) {
    if (isForbiddenKey(key)) continue;
    out[key] = stripPrototypeKeys(src[key], depth + 1);
  }
  return out;
}

export async function parseBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<{
  readonly raw: Uint8Array;
  readonly formData: FormData | null;
  readonly json: unknown;
  readonly fields: Record<string, string | readonly string[]>;
}> {
  const raw = await readBoundedBody(request, maxBytes);
  const ct = (request.headers.get("content-type") ?? "").toLowerCase();
  const fields = safeRecord<string | string[]>();

  if (ct.includes("application/json")) {
    const text = new TextDecoder().decode(raw);
    const parsed = text.trim() ? stripPrototypeKeys(JSON.parse(text)) : null;
    return { raw, formData: null, json: parsed, fields };
  }

  if (ct.includes("application/x-www-form-urlencoded")) {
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

  if (ct.includes("multipart/form-data")) {
    // Reconstruct a synthetic Request with the already-bounded bytes so FormData parsing is strictly bounded.
    const boundedReq = new Request(request.url, {
      method: "POST",
      headers: { "content-type": request.headers.get("content-type")! },
      body: new Blob([raw as BlobPart]),
    });
    const rawFd = await boundedReq.formData();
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
