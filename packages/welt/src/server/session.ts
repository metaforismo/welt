import type { CookieSetOptions, Cookies } from "./responses.js";
import { stripPrototypeKeys } from "./security.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(str)) return null;
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function hmacSha256(payload: string, secret: string): Promise<Uint8Array> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload));
  return new Uint8Array(sig);
}

export async function signCookieValue(value: string, secret: string): Promise<string> {
  const encoded = toBase64Url(textEncoder.encode(value));
  const sig = toBase64Url(await hmacSha256(encoded, secret));
  return `${encoded}.${sig}`;
}

export async function verifyCookieValue(
  signed: string,
  secret: string | readonly string[],
): Promise<string | null> {
  const dot = signed.indexOf(".");
  if (dot <= 0 || dot !== signed.lastIndexOf(".")) return null;
  const payload = signed.slice(0, dot);
  const sigStr = signed.slice(dot + 1);
  const sigBytes = fromBase64Url(sigStr);
  if (!sigBytes) return null;

  const secrets = typeof secret === "string" ? [secret] : secret;
  for (const s of secrets) {
    if (!s) continue;
    const expected = await hmacSha256(payload, s);
    if (timingSafeEqual(sigBytes, expected)) {
      const raw = fromBase64Url(payload);
      if (!raw) return null;
      return textDecoder.decode(raw);
    }
  }
  return null;
}

export interface CookieSessionOptions {
  /** Cookie name. Defaults to "welt_session". */
  readonly name?: string;
  /** Signing secret (or array of secrets for rotation: first signs, all verify). */
  readonly secret: string | readonly string[];
  /** Session lifetime in seconds. Defaults to 7 days. */
  readonly maxAge?: number;
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: "Lax" | "Strict" | "None";
}

export interface CookieSession<T extends Record<string, unknown>> {
  get(cookies: Cookies): Promise<T | null>;
  set(cookies: Cookies, data: T): Promise<void>;
  clear(cookies: Cookies): void;
}

export function createCookieSession<T extends Record<string, unknown>>(
  options: CookieSessionOptions,
): CookieSession<T> {
  const name = options.name ?? "welt_session";
  const maxAge = options.maxAge ?? 60 * 60 * 24 * 7;
  const secrets = typeof options.secret === "string" ? [options.secret] : [...options.secret];
  const signingSecret = secrets[0];
  if (!signingSecret || signingSecret.length < 16) {
    throw new Error("createCookieSession() requires a signing secret of at least 16 characters.");
  }

  const cookieOpts: CookieSetOptions = {
    path: options.path ?? "/",
    maxAge,
    httpOnly: options.httpOnly ?? true,
    secure: options.secure ?? false,
    sameSite: options.sameSite ?? "Lax",
  };

  return {
    async get(cookies: Cookies): Promise<T | null> {
      const raw = cookies.get(name);
      if (!raw) return null;
      const verified = await verifyCookieValue(raw, secrets);
      if (!verified) return null;
      try {
        const parsed = stripPrototypeKeys(JSON.parse(verified)) as {
          readonly exp?: unknown;
          readonly data?: unknown;
        };
        if (typeof parsed.exp === "number" && Date.now() > parsed.exp) {
          return null;
        }
        if (!parsed.data || typeof parsed.data !== "object" || Array.isArray(parsed.data)) {
          return null;
        }
        return { ...(parsed.data as T) };
      } catch {
        return null;
      }
    },

    async set(cookies: Cookies, data: T): Promise<void> {
      const envelope = JSON.stringify({
        exp: Date.now() + maxAge * 1000,
        data,
      });
      const signed = await signCookieValue(envelope, signingSecret);
      cookies.set(name, signed, cookieOpts);
    },

    clear(cookies: Cookies): void {
      cookies.delete(name, cookieOpts.path);
    },
  };
}
