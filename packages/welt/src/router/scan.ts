import { existsSync, readdirSync, statSync } from "node:fs";
import { join, posix, relative, resolve } from "node:path";
import type { ResolvedWeltConfig } from "../config.js";
import { compileFromConfig, compileFromFiles } from "./core/tree.js";
import {
  RouteTreeError,
  type FileEntry,
  type RouteConfigNode,
  type RouteTree,
} from "./core/types.js";

const ROUTES_CONFIG_FILES = ["routes.ts", "routes.mts", "routes.js", "routes.mjs", "src/routes.ts"];

function toPosix(p: string): string {
  return p.replace(/\\/g, "/");
}

function walkRouteFiles(absRoutesDir: string, absRoot: string, current = absRoutesDir): FileEntry[] {
  const out: FileEntry[] = [];
  const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const dirent of entries) {
    if (dirent.name.startsWith(".")) continue;
    const absPath = join(current, dirent.name);
    if (dirent.isDirectory()) {
      out.push(...walkRouteFiles(absRoutesDir, absRoot, absPath));
    } else if (dirent.isFile()) {
      const relativePath = toPosix(relative(absRoutesDir, absPath));
      const file = toPosix(relative(absRoot, absPath));
      out.push({ relativePath, file });
    }
  }
  return out;
}

function hasAnyRouteFiles(absRoutesDir: string): boolean {
  if (!existsSync(absRoutesDir) || !statSync(absRoutesDir).isDirectory()) return false;
  const entries = walkRouteFiles(absRoutesDir, absRoutesDir);
  return entries.some((e) => /\.(tsx|jsx|ts|js)$/.test(e.relativePath) && !e.relativePath.endsWith(".d.ts"));
}

async function loadRoutesConfig(absFile: string, absRoot: string): Promise<readonly RouteConfigNode[]> {
  const { loadConfigFromFile } = await import("vite");
  const loaded = await loadConfigFromFile(
    { command: "serve", mode: "development" },
    absFile,
    absRoot,
    "silent",
  );
  const raw = loaded?.config as unknown;
  if (!Array.isArray(raw)) {
    throw new RouteTreeError(
      "WELT_ERR_ROUTES_CONFIG",
      `Expected default export of "${toPosix(relative(absRoot, absFile))}" to be an array of route definitions.`,
      toPosix(relative(absRoot, absFile)),
    );
  }
  return raw as readonly RouteConfigNode[];
}

type Platform = "web" | "ios";

export function pickPlatformFiles(files: readonly FileEntry[], platform: Platform): FileEntry[] {
  if (!files.some(entry => /\.(ios|native|web)\.[jt]sx?$/.test(entry.relativePath))) return [...files];
  const priority = platform === "ios" ? ["ios", "native", ""] : ["web", ""];
  const chosen = new Map<string, { rank: number; entry: FileEntry }>();
  for (const entry of files) {
    const path = entry.relativePath;
    const match = /(?:\.(ios|native|web))?(\.[jt]sx?)$/.exec(path);
    const rank = priority.indexOf(match?.[1] ?? "");
    if (rank < 0) continue;
    const stem = match ? path.slice(0, match.index) : path;
    const previous = chosen.get(stem);
    if (!previous || rank < previous.rank) {
      const relativePath = match?.[1] ? stem + match[2] : path;
      chosen.set(stem, { rank, entry: { relativePath, file: entry.file } });
    }
  }
  return Array.from(chosen.values(), ({ entry }) => entry);
}

export async function discoverRouteTree(
  config: ResolvedWeltConfig,
  options: { platform?: Platform } = {},
): Promise<RouteTree> {
  const absRoot = resolve(config.root);
  const absRoutesDir = resolve(absRoot, config.routesDir);
  const configFile = ROUTES_CONFIG_FILES.map((f) => resolve(absRoot, f)).find((p) =>
    existsSync(p),
  );
  const hasDir = hasAnyRouteFiles(absRoutesDir);

  if (configFile && hasDir) {
    throw new RouteTreeError(
      "WELT_ERR_ROUTES_BOTH",
      `Found both "${toPosix(relative(absRoot, configFile))}" and route files in "${config.routesDir}/". Use routes.ts or file routes, never both.`,
      toPosix(relative(absRoot, configFile)),
    );
  }

  if (configFile) {
    const nodes = await loadRoutesConfig(configFile, absRoot);
    return compileFromConfig(nodes, {
      rootDir: posix.dirname(toPosix(relative(absRoot, configFile))),
      defaultMode: config.web.defaultRenderMode,
    });
  }

  if (!existsSync(absRoutesDir)) {
    return compileFromFiles([], {
      rootDir: config.routesDir,
      defaultMode: config.web.defaultRenderMode,
    });
  }

  const files = walkRouteFiles(absRoutesDir, absRoot);
  return compileFromFiles(pickPlatformFiles(files, options.platform ?? "web"), {
    rootDir: config.routesDir,
    defaultMode: config.web.defaultRenderMode,
  });
}
