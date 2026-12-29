import { isForbiddenKey, safeRecord } from "../router/core/safety.js";
import {
  SecurityError,
  assertSafeCookiePath,
  assertSafeHeaderName,
  assertSafeHeaderValue,
  validateRedirectTarget,
} from "./security.js";

const REDIRECT_SYMBOL = Symbol.for("welt.redirect");
export const NOT_FOUND_SYMBOL: unique symbol = Symbol.for("welt.notFound") as never;

export interface RedirectInit {
  readonly status?: 301 | 302 | 303 | 307 | 308;
  readonly headers?: HeadersInit;
  readonly external?: boolean;
}

export interface WeltRedirect {
  readonly [REDIRECT_SYMBOL]: true;
  readonly to: string;
  readonly status: 301 | 302 | 303 | 307 | 308;
  readonly external: boolean;
  readonly headers?: HeadersInit;
}

export interface WeltNotFound {
  readonly [NOT_FOUND_SYMBOL]: true;
  readonly data?: unknown;
}

function validateHeadersInit(init: HeadersInit): Headers {
  if (init instanceof Headers) {
    init.forEach((v, k) => {
      assertSafeHeaderName(k);
      assertSafeHeaderValue(v);
    });
    return new Headers(init);
  }
  const out = new Headers();
  const entries = Array.isArray(init) ? init : Object.entries(init);
  for (const [k, v] of entries) {
    assertSafeHeaderName(k);
    assertSafeHeaderValue(v);
    out.append(k, v);
  }
  return out;
}

export function redirect(to: string, init?: number | RedirectInit): WeltRedirect {
  const status = (typeof init === "number" ? init : init?.status ?? 302) as
    | 301
    | 302
    | 303
    | 307
    | 308;
  if (![301, 302, 303, 307, 308].includes(status)) {
    throw new SecurityError("WELT_ERR_INVALID_STATUS", 500, `Invalid redirect status ${status}.`);
  }
  const external = typeof init === "object" ? Boolean(init.external) : false;
  if (typeof init === "object" && init.headers) {
    validateHeadersInit(init.headers);
  }
  // Eagerly check obvious CRLF / scheme attacks even before request origin is known.
  assertSafeHeaderValue(to);
  if (to.includes("\\") || /^(javascript|data|vbscript):/i.test(to.trim())) {
    throw new SecurityError("WELT_ERR_OPEN_REDIRECT", 400, `Unsafe redirect target "${to}".`);
  }
  if (!external && (to.trim().startsWith("//") || /^https?:\/\//i.test(to.trim()))) {
    // Allow same-origin check at response time only if validated against request URL,
    // or fail early when external is false and scheme is absolute to a different host.
    if (to.trim().startsWith("//")) {
      throw new SecurityError(
        "WELT_ERR_OPEN_REDIRECT",
        400,
        `Protocol-relative redirect "${to}" is blocked.`,
      );
    }
  }
  return {
    [REDIRECT_SYMBOL]: true,
    to,
    status,
    external,
    ...(typeof init === "object" && init.headers ? { headers: init.headers } : {}),
  };
}

export function isWeltRedirect(value: unknown): value is WeltRedirect {
  return (
    typeof value === "object" &&
    value !== null &&
    REDIRECT_SYMBOL in value &&
    (value as Record<symbol, unknown>)[REDIRECT_SYMBOL] === true
  );
}

export function buildRedirectResponse(
  redir: WeltRedirect,
  requestUrl: string | URL,
  allowedOrigins: readonly string[] = [],
  extraHeaders?: Headers,
): Response {
  const safeLocation = validateRedirectTarget(redir.to, requestUrl, {
    external: redir.external,
    allowedOrigins,
  });
  const headers = new Headers(redir.headers);
  if (extraHeaders) {
    extraHeaders.forEach((v, k) => {
      if (k.toLowerCase() === "set-cookie") headers.append(k, v);
      else if (!headers.has(k)) headers.set(k, v);
    });
  }
  headers.set("location", safeLocation);
  return new Response(null, { status: redir.status, headers });
}

/**
 * Creates a 404 sentinel to be thrown from a loader, action, or middleware (`throw notFound()`).
 * Do not return it from typed loaders, actions, or middleware.
 */
export function notFound(data?: unknown): WeltNotFound {
  return { [NOT_FOUND_SYMBOL]: true, data };
}

export function isWeltNotFound(value: unknown): value is WeltNotFound {
  return (
    typeof value === "object" &&
    value !== null &&
    NOT_FOUND_SYMBOL in value &&
    (value as Record<symbol, unknown>)[NOT_FOUND_SYMBOL] === true
  );
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = init.headers ? validateHeadersInit(init.headers) : new Headers();
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json; charset=utf-8");
  }
  return new Response(JSON.stringify(data), {
    status: init.status ?? 200,
    headers,
  });
}

export class SafeHeaders {
  private readonly inner = new Headers();

  set(name: string, value: string): void {
    assertSafeHeaderName(name);
    assertSafeHeaderValue(value);
    this.inner.set(name, value);
  }

  append(name: string, value: string): void {
    assertSafeHeaderName(name);
    assertSafeHeaderValue(value);
    this.inner.append(name, value);
  }

  get(name: string): string | null {
    return this.inner.get(name);
  }

  delete(name: string): void {
    this.inner.delete(name);
  }

  toHeaders(): Headers {
    return new Headers(this.inner);
  }
}

export interface CookieSetOptions {
  readonly path?: string;
  readonly maxAge?: number;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: "Lax" | "Strict" | "None";
}

export interface CookieDeleteOptions {
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: "Lax" | "Strict" | "None";
}

let warnedLegacyCookieDelete = false;

export class Cookies {
  private readonly parsed: Record<string, string>;
  private readonly outHeaders: SafeHeaders;

  constructor(cookieHeader: string | null, outHeaders: SafeHeaders) {
    this.parsed = safeRecord<string>();
    this.outHeaders = outHeaders;
    if (cookieHeader) {
      for (const part of cookieHeader.split(";")) {
        const eq = part.indexOf("=");
        if (eq <= 0) continue;
        const name = part.slice(0, eq).trim();
        if (!name || isForbiddenKey(name)) continue;
        const rawVal = part.slice(eq + 1).trim();
        try {
          this.parsed[name] = decodeURIComponent(rawVal);
        } catch {
          this.parsed[name] = rawVal;
        }
      }
    }
  }

  get(name: string): string | undefined {
    if (isForbiddenKey(name)) return undefined;
    return this.parsed[name];
  }

  getAll(): Readonly<Record<string, string>> {
    return this.parsed;
  }

  set(name: string, value: string, options: CookieSetOptions = {}): void {
    assertSafeHeaderName(name);
    assertSafeHeaderValue(value);
    const cookiePath = options.path ?? "/";
    assertSafeCookiePath(cookiePath);
    const parts = [`${name}=${encodeURIComponent(value)}`];
    parts.push(`Path=${cookiePath}`);
    if (options.maxAge !== undefined) {
      parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
    }
    if (options.httpOnly ?? true) parts.push("HttpOnly");
    if (options.secure) parts.push("Secure");
    parts.push(`SameSite=${options.sameSite ?? "Lax"}`);
    this.outHeaders.append("set-cookie", parts.join("; "));
  }

  delete(name: string, options?: CookieDeleteOptions): void;
  /** @deprecated Pass an options object `{ path }` instead of a string path. Will be removed in 0.2.0. */
  delete(name: string, path: string): void;
  delete(name: string, optionsOrPath: CookieDeleteOptions | string = {}): void {
    if (typeof optionsOrPath === "string") {
      if (!warnedLegacyCookieDelete) {
        warnedLegacyCookieDelete = true;
        console.warn(
          "[welt] cookies.delete(name, path) with a string path is deprecated and will be removed in 0.2.0. Use cookies.delete(name, { path }).",
        );
      }
      this.set(name, "", { path: optionsOrPath, maxAge: 0 });
      return;
    }
    this.set(name, "", {
      path: optionsOrPath.path ?? "/",
      httpOnly: optionsOrPath.httpOnly,
      secure: optionsOrPath.secure,
      sameSite: optionsOrPath.sameSite,
      maxAge: 0,
    });
  }
}
