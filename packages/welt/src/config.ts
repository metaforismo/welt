import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { KNOWN_IOS_PERMISSION_KEYS } from "./device/permissions.js";
import type { RenderMode } from "./router/core/types.js";

export type AdapterName = "static" | "node" | "bun" | "deno" | "vercel" | "cloudflare" | "docker";

export interface SecurityConfig {
  /** Allowed external redirect origins (same-origin is always allowed). */
  readonly allowedRedirectOrigins?: readonly string[];
  /** Maximum request body size in bytes. Defaults to 1 MiB. */
  readonly maxBodyBytes?: number;
  /** Maximum time in milliseconds to receive a complete request body. Defaults to 10000 ms. */
  readonly bodyTimeoutMs?: number;
  /** Maximum request URL length in characters. Defaults to 8192. */
  readonly maxUrlLength?: number;
  /** Enable CSRF origin checks on non-GET page actions and cross-site API requests. Defaults to true. */
  readonly csrfProtection?: boolean;
  /** Additional CSP directives merged into defaults. */
  readonly cspDirectives?: Readonly<Record<string, string>>;
}

export interface WebConfig {
  /** Default render mode for pages without +static/+server/+client. Defaults to "static". */
  readonly defaultRenderMode?: Exclude<RenderMode, "api">;
  /** Deployment adapter. Defaults to "node". */
  readonly adapter?: AdapterName;
  /** Base public origin used in sitemap.xml and canonical URLs. */
  readonly siteUrl?: string;
  /** Keep previous build's hashed assets reachable on rebuild. Defaults to true. */
  readonly skewProtection?: boolean;
}

export interface IosConfig {
  /** Permission usage descriptions mapped by short key (camera, location, ...) or Info.plist key. */
  readonly permissions?: Readonly<Record<string, string>>;
  /** Permitted background task identifiers written to BGTaskSchedulerPermittedIdentifiers. */
  readonly backgroundTaskIdentifiers?: readonly string[];
}

export interface WeltConfig {
  readonly phone?: {
    server?: string;
    scheme?: string;
    domains?: readonly string[];
    /** Numeric App Store ID for the update button. */
    appStoreId?: string;
  };
  /** Directory containing file routes. Defaults to "app". */
  readonly routesDir?: string;
  /** Output directory relative to root. Defaults to "dist". */
  readonly outDir?: string;
  /** Public static directory relative to root. Defaults to "public". */
  readonly publicDir?: string;
  readonly web?: WebConfig;
  readonly security?: SecurityConfig;
  readonly ios?: IosConfig;
}

export interface ResolvedWeltConfig {
  readonly phone?: WeltConfig["phone"];
  readonly root: string;
  readonly routesDir: string;
  readonly outDir: string;
  readonly publicDir: string;
  readonly web: Required<WebConfig>;
  readonly security: Required<SecurityConfig>;
  readonly ios: {
    readonly permissions: Readonly<Record<string, string>>;
    readonly backgroundTaskIdentifiers: readonly string[];
  };
}

function validateIosConfig(raw?: IosConfig): ResolvedWeltConfig["ios"] {
  const permissions: Record<string, string> = {};
  if (raw?.permissions) {
    const validKeys = Object.keys(KNOWN_IOS_PERMISSION_KEYS).sort().join(", ");
    for (const [key, value] of Object.entries(raw.permissions)) {
      if (!(key in KNOWN_IOS_PERMISSION_KEYS)) {
        throw new Error(
          `[WELT_ERR_CONFIG] Unknown iOS permission key "${key}". Expected one of: ${validKeys}.`,
        );
      }
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error(
          `[WELT_ERR_CONFIG] iOS permission text for "${key}" must be a non-empty string.`,
        );
      }
      permissions[key] = value.trim();
    }
  }

  const backgroundTaskIdentifiers: string[] = [];
  if (raw?.backgroundTaskIdentifiers) {
    for (const id of raw.backgroundTaskIdentifiers) {
      if (typeof id !== "string" || id.trim().length === 0) {
        throw new Error(
          "[WELT_ERR_CONFIG] ios.backgroundTaskIdentifiers entries must be non-empty strings.",
        );
      }
      backgroundTaskIdentifiers.push(id.trim());
    }
  }

  return { permissions, backgroundTaskIdentifiers };
}

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
export const DEFAULT_BODY_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_URL_LENGTH = 8192;

export function defineConfig(config: WeltConfig): WeltConfig {
  return config;
}

function canonicalRoot(root: string): string {
  const abs = resolve(root);
  return existsSync(abs) ? realpathSync(abs) : abs;
}

export function resolveWeltConfig(root: string, user: WeltConfig = {}): ResolvedWeltConfig {
  return {
    root: canonicalRoot(root),
    routesDir: user.routesDir ?? "app",
    outDir: user.outDir ?? "dist",
    publicDir: user.publicDir ?? "public",
    web: {
      defaultRenderMode: user.web?.defaultRenderMode ?? "static",
      adapter: user.web?.adapter ?? "node",
      siteUrl: user.web?.siteUrl ?? "http://localhost:3000",
      skewProtection: user.web?.skewProtection ?? true,
    },
    security: {
      allowedRedirectOrigins: user.security?.allowedRedirectOrigins ?? [],
      maxBodyBytes: user.security?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
      bodyTimeoutMs: user.security?.bodyTimeoutMs ?? DEFAULT_BODY_TIMEOUT_MS,
      maxUrlLength: user.security?.maxUrlLength ?? DEFAULT_MAX_URL_LENGTH,
      csrfProtection: user.security?.csrfProtection ?? true,
      cspDirectives: user.security?.cspDirectives ?? {},
    },
    phone: user.phone,
    ios: validateIosConfig(user.ios),
  };
}

const CONFIG_CANDIDATES = ["welt.config.ts", "welt.config.mts", "welt.config.js", "welt.config.mjs"];

export async function loadWeltConfig(root: string): Promise<ResolvedWeltConfig> {
  const absRoot = resolve(root);
  const configFile = CONFIG_CANDIDATES.map((f) => resolve(absRoot, f)).find((p) => existsSync(p));
  if (!configFile) {
    return resolveWeltConfig(absRoot);
  }
  const { loadConfigFromFile } = await import("vite");
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    configFile,
    absRoot,
    "silent",
  );
  const raw = (loaded?.config ?? {}) as WeltConfig;
  return resolveWeltConfig(absRoot, raw);
}
