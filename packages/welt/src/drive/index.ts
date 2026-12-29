import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  describeLivePage,
  formatCompactDescription,
  inspectLiveStyles,
  readLiveRouterState,
  type DescribedControl,
  type ElementStyleSnapshot,
  type PageDescription,
  type RouterStateSnapshot,
} from "./describe.js";
import {
  readLiveDevDoor,
  removeDevDoor,
  resolveAppTarget,
  writeDevDoor,
  type DevDoorInfo,
  type ResolvedAppTarget,
} from "./dev-door.js";
import {
  createDriveSession,
  driveMetadataPath,
  readDriveMetadata,
  resolveDriveSocketPath,
  sendDriveCommand,
  startDriveSocketServer,
  type DriveCommandRequest,
  type DriveCommandResponse,
  type DriveDelta,
  type DriveSession,
  type DriveSessionMetadata,
  type RunningDriveSocketServer,
} from "./session.js";

export {
  describeLivePage,
  formatCompactDescription,
  inspectLiveStyles,
  readLiveRouterState,
  readLiveDevDoor,
  removeDevDoor,
  resolveAppTarget,
  writeDevDoor,
  createDriveSession,
  driveMetadataPath,
  readDriveMetadata,
  resolveDriveSocketPath,
  sendDriveCommand,
  startDriveSocketServer,
  type DescribedControl,
  type ElementStyleSnapshot,
  type PageDescription,
  type RouterStateSnapshot,
  type DevDoorInfo,
  type ResolvedAppTarget,
  type DriveCommandRequest,
  type DriveCommandResponse,
  type DriveDelta,
  type DriveSession,
  type DriveSessionMetadata,
  type RunningDriveSocketServer,
};

const hereDir = dirname(fileURLToPath(import.meta.url));

/**
 * Spawns a detached `welt drive` background daemon holding a persistent browser session
 * on a `0600` local UNIX domain socket.
 */
export function startDriveDaemon(options: {
  readonly root: string;
  readonly url?: string;
  readonly socketPath?: string;
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
}): Promise<DriveSessionMetadata> {
  const daemonScript = join(hereDir, "daemon.js");
  const args = [daemonScript, "--root", resolve(options.root)];
  if (options.url) args.push("--url", options.url);
  if (options.socketPath) args.push("--socket", options.socketPath);
  if (options.width) args.push("--width", String(options.width));
  if (options.height) args.push("--height", String(options.height));
  if (options.colorScheme) args.push("--color-scheme", options.colorScheme);

  return new Promise((resolveMeta, rejectMeta) => {
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGTERM");
      rejectMeta(new Error(`Drive daemon startup timed out: ${stderr}`));
    }, 20_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const nl = stdout.indexOf("\n");
      if (nl >= 0 && !settled) {
        settled = true;
        clearTimeout(timer);
        const line = stdout.slice(0, nl).trim();
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        try {
          const parsed = JSON.parse(line) as { ok?: boolean; metadata?: DriveSessionMetadata; message?: string };
          if (parsed.ok && parsed.metadata) resolveMeta(parsed.metadata);
          else rejectMeta(new Error(parsed.message ?? "Drive daemon failed to start."));
        } catch (err) {
          rejectMeta(err);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectMeta(new Error(`Drive daemon exited early (code ${code}): ${stderr || stdout}`));
    });
  });
}

export async function stopDriveDaemon(root: string, explicitSocket?: string): Promise<boolean> {
  const meta = readDriveMetadata(root);
  const socketPath = explicitSocket ? resolve(explicitSocket) : meta?.socketPath;
  if (!socketPath) return false;
  try {
    await sendDriveCommand(socketPath, { cmd: "stop" }, 5_000);
    return true;
  } catch {
    if (meta?.pid) {
      try {
        process.kill(meta.pid, "SIGTERM");
      } catch {
        // ignore
      }
    }
    return false;
  }
}

/**
 * One-shot `welt describe <route-or-url>`: opens the route (reusing an active drive session if present),
 * returns compact text under 400 tokens plus console, requests, and router state.
 */
export async function describeRoute(options: {
  readonly root: string;
  readonly routeOrUrl: string;
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
}): Promise<DriveCommandResponse> {
  const isFullUrl =
    options.routeOrUrl.startsWith("http://") || options.routeOrUrl.startsWith("https://");
  const session = await createDriveSession({
    root: options.root,
    url: isFullUrl ? new URL(options.routeOrUrl).origin : options.url,
    width: options.width,
    height: options.height,
    colorScheme: options.colorScheme,
  });
  try {
    const path = isFullUrl
      ? new URL(options.routeOrUrl).pathname +
        new URL(options.routeOrUrl).search +
        new URL(options.routeOrUrl).hash
      : options.routeOrUrl;
    return await session.execute({ cmd: "open", path });
  } finally {
    await session.close();
  }
}

/**
 * One-shot `welt shot <route-or-url>`: captures a PNG screenshot plus console, requests, and router state.
 */
export async function shotRoute(options: {
  readonly root: string;
  readonly routeOrUrl: string;
  readonly outFile?: string;
  readonly fullPage?: boolean;
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
}): Promise<DriveCommandResponse> {
  const isFullUrl =
    options.routeOrUrl.startsWith("http://") || options.routeOrUrl.startsWith("https://");
  const session = await createDriveSession({
    root: options.root,
    url: isFullUrl ? new URL(options.routeOrUrl).origin : options.url,
    width: options.width,
    height: options.height,
    colorScheme: options.colorScheme,
  });
  try {
    const path = isFullUrl
      ? new URL(options.routeOrUrl).pathname +
        new URL(options.routeOrUrl).search +
        new URL(options.routeOrUrl).hash
      : options.routeOrUrl;
    await session.execute({ cmd: "open", path });
    return await session.execute({
      cmd: "shot",
      outFile: options.outFile,
      fullPage: options.fullPage,
    });
  } finally {
    await session.close();
  }
}
