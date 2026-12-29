import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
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

export interface WeltConfig {
  /** Directory containing file routes. Defaults to "app". */
  readonly routesDir?: string;
  /** Output directory relative to root. Defaults to "dist". */
  readonly outDir?: string;
  /** Public static directory relative to root. Defaults to "public". */
  readonly publicDir?: string;
  readonly web?: WebConfig;
  readonly security?: SecurityConfig;
}

export interface ResolvedWeltConfig {
  readonly root: string;
  readonly routesDir: string;
  readonly outDir: string;
  readonly publicDir: string;
  readonly web: Required<WebConfig>;
  readonly security: Required<SecurityConfig>;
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
