import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadWeltConfig } from "../config.js";
import { startBuiltServer, type RunningProdServer } from "../deploy/node.js";
import { startDevServer, type RunningDevServer } from "../vite/dev.js";

export interface DevDoorInfo {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly pid: number;
  readonly startedAt: string;
}

function devDoorPath(root: string): string {
  return join(resolve(root), ".welt", "dev.json");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Publishes the running `welt dev` server address to `.welt/dev.json` (`0600`)
 * so `welt drive`, `welt shot`, `welt describe`, and `welt mcp` can attach to the running app.
 */
export function writeDevDoor(root: string, info: Omit<DevDoorInfo, "pid" | "startedAt">): void {
  const dir = join(resolve(root), ".welt");
  mkdirSync(dir, { recursive: true });
  const file = devDoorPath(root);
  const payload: DevDoorInfo = {
    ...info,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  };
  writeFileSync(file, JSON.stringify(payload, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
}

export function removeDevDoor(root: string, ownerPid = process.pid): void {
  const file = devDoorPath(root);
  if (!existsSync(file)) return;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<DevDoorInfo>;
    if (parsed.pid === ownerPid) {
      unlinkSync(file);
    }
  } catch {
    // ignore
  }
}

/**
 * Reads `.welt/dev.json` if a live `welt dev` process is currently running for `root`.
 */
export function readLiveDevDoor(root: string): DevDoorInfo | null {
  const file = devDoorPath(root);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as DevDoorInfo;
    if (typeof parsed.url === "string" && isPidAlive(parsed.pid)) {
      return parsed;
    }
  } catch {
    // ignore stale/corrupt file
  }
  return null;
}

export interface ResolvedAppTarget {
  readonly url: string;
  readonly source: "url" | "dev" | "built" | "dev-started";
  close(): Promise<void>;
}

/**
 * Resolves a live HTTP base URL for `welt shot`, `describe`, `drive`, and `mcp`:
 * 1. Explicit URL
 * 2. Running `welt dev` server via `.welt/dev.json` (live door in development!)
 * 3. Built app in `dist/manifest.json`
 * 4. Starts a temporary `welt dev` server if routes exist
 */
export async function resolveAppTarget(options: {
  readonly root: string;
  readonly url?: string;
}): Promise<ResolvedAppTarget> {
  if (options.url) {
    return {
      url: options.url.replace(/\/+$/, ""),
      source: "url",
      async close() {},
    };
  }

  const absRoot = resolve(options.root);
  const liveDev = readLiveDevDoor(absRoot);
  if (liveDev) {
    return {
      url: liveDev.url.replace(/\/+$/, ""),
      source: "dev",
      async close() {},
    };
  }

  if (existsSync(join(absRoot, "dist", "manifest.json"))) {
    const cfg = await loadWeltConfig(absRoot);
    const prod: RunningProdServer = await startBuiltServer(cfg, { host: "127.0.0.1", port: 0 });
    return {
      url: prod.url,
      source: "built",
      async close() {
        await prod.close();
      },
    };
  }

  const cfg = await loadWeltConfig(absRoot);
  const dev: RunningDevServer = await startDevServer(cfg, { host: "127.0.0.1", port: 0 });
  return {
    url: dev.url,
    source: "dev-started",
    async close() {
      await dev.close();
    },
  };
}
