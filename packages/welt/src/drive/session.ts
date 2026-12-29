import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createConnection, createServer, type Server as NetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  launchCdpBrowser,
  type CdpBrowser,
  type CdpConsoleEntry,
  type CdpNetworkEntry,
  type CdpPage,
  type CdpPageError,
} from "../test/cdp.js";
import { WeltTestFailure } from "../test/errors.js";
import { captureWebSnapshot } from "../test/web-driver.js";
import {
  describeLivePage,
  inspectLiveStyles,
  readLiveRouterState,
  type ElementStyleSnapshot,
  type PageDescription,
  type RouterStateSnapshot,
} from "./describe.js";
import { resolveAppTarget, type ResolvedAppTarget } from "./dev-door.js";

export interface DriveDelta {
  readonly router: RouterStateSnapshot;
  readonly consoleSinceLast: readonly CdpConsoleEntry[];
  readonly errorsSinceLast: readonly CdpPageError[];
  readonly requestsSinceLast: readonly CdpNetworkEntry[];
}

export interface DriveCommandRequest {
  readonly cmd:
    | "open"
    | "tap"
    | "type"
    | "choose"
    | "scroll"
    | "back"
    | "describe"
    | "shot"
    | "state"
    | "styles"
    | "viewport"
    | "stop";
  readonly path?: string;
  readonly target?: string;
  readonly field?: string;
  readonly value?: string;
  readonly option?: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly fullPage?: boolean;
  readonly outFile?: string;
  readonly maxChars?: number;
}

export interface DriveCommandResponse {
  readonly ok: boolean;
  readonly code: string;
  readonly cmd: string;
  readonly message?: string;
  readonly description?: PageDescription;
  readonly styles?: ElementStyleSnapshot | null;
  readonly pngBase64?: string;
  readonly outFile?: string;
  readonly bytes?: number;
  readonly delta?: DriveDelta;
}

export interface DriveSessionMetadata {
  readonly socketPath: string;
  readonly pid: number;
  readonly root: string;
  readonly url: string;
  readonly source: ResolvedAppTarget["source"];
  readonly startedAt: string;
}

export interface DriveSession {
  readonly url: string;
  readonly source: ResolvedAppTarget["source"];
  readonly page: CdpPage;
  execute(req: DriveCommandRequest): Promise<DriveCommandResponse>;
  close(): Promise<void>;
}

const MAX_SOCKET_LINE_BYTES = 1024 * 1024;

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function driveMetadataPath(root: string): string {
  return join(resolve(root), ".welt", "drive.json");
}

/**
 * Resolves a local UNIX domain socket path within macOS's 104-byte `sun_path` limit.
 * Never opens a TCP port.
 */
export function resolveDriveSocketPath(root: string, explicit?: string): string {
  if (explicit) {
    const abs = resolve(explicit);
    if (Buffer.byteLength(abs, "utf8") > 98) {
      throw new Error(
        `[WELT_ERR_DRIVE_SOCKET] Socket path exceeds 98 bytes (${abs.length} chars): ${abs}`,
      );
    }
    return abs;
  }
  const absRoot = resolve(root);
  const localCandidate = join(absRoot, ".welt", "drive.sock");
  if (Buffer.byteLength(localCandidate, "utf8") <= 96) {
    return localCandidate;
  }
  const hash = createHash("sha1").update(absRoot).digest("hex").slice(0, 12);
  return join(tmpdir(), `welt-drv-${hash}.sock`);
}

export function readDriveMetadata(root: string): DriveSessionMetadata | null {
  const file = driveMetadataPath(root);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as DriveSessionMetadata;
    if (
      typeof data.socketPath === "string" &&
      isPidAlive(data.pid) &&
      existsSync(data.socketPath)
    ) {
      return data;
    }
  } catch {
    // ignore stale metadata
  }
  return null;
}

async function waitForPageReady(page: CdpPage, timeoutMs = 4000): Promise<void> {
  await page
    .evaluate(
      `new Promise((resolve) => {
        const ready = () => {
          if (document.readyState === "loading") return false;
          const root = document.getElementById("welt-root");
          const hasMod = document.querySelector('script[type="module"]') !== null;
          if (root && root.hasAttribute("data-welt-ssr") && hasMod && !root.hasAttribute("data-welt-hydrated")) {
            return false;
          }
          return true;
        };
        if (ready()) { resolve(true); return; }
        let done = false;
        const finish = () => { if (!done) { done = true; obs.disconnect(); clearTimeout(t); resolve(true); } };
        const obs = new MutationObserver(() => { if (ready()) finish(); });
        obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        const t = setTimeout(finish, ${timeoutMs});
      })`,
    )
    .catch(() => {});
}

/**
 * Creates a live persistent browser driving session with incremental console,
 * error, network, and router-state reporting since the previous call.
 */
export async function createDriveSession(options: {
  readonly root: string;
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
  readonly browser?: CdpBrowser;
}): Promise<DriveSession> {
  const target = await resolveAppTarget({ root: options.root, url: options.url });
  const ownsBrowser = !options.browser;
  const browser = options.browser ?? (await launchCdpBrowser());
  const page = await browser.openPage({
    width: options.width ?? 1280,
    height: options.height ?? 800,
    colorScheme: options.colorScheme,
  });

  let consoleCursor = 0;
  let errorCursor = 0;
  let requestCursor = 0;

  const takeDelta = async (): Promise<DriveDelta> => {
    const consoleSinceLast = page.consoleMessages.slice(consoleCursor).slice(-40);
    consoleCursor = page.consoleMessages.length;

    const errorsSinceLast = page.pageErrors.slice(errorCursor).slice(-20);
    errorCursor = page.pageErrors.length;

    const requestsSinceLast = page.networkRequests.slice(requestCursor).slice(-60);
    requestCursor = page.networkRequests.length;

    const router = await readLiveRouterState(page);
    return {
      router,
      consoleSinceLast,
      errorsSinceLast,
      requestsSinceLast,
    };
  };

  const resolveUrl = (pathOrUrl: string): string => {
    if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) return pathOrUrl;
    const clean = pathOrUrl.startsWith("/") ? pathOrUrl : "/" + pathOrUrl;
    return `${target.url}${clean}`;
  };

  const execute = async (req: DriveCommandRequest): Promise<DriveCommandResponse> => {
    try {
      switch (req.cmd) {
        case "open": {
          const dest = req.path ?? "/";
          await page.goto(resolveUrl(dest), { timeoutMs: 15_000, waitUntil: "domcontentloaded" });
          await waitForPageReady(page);
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "open", description, delta };
        }

        case "tap": {
          const label = req.target;
          if (!label && (typeof req.x !== "number" || typeof req.y !== "number")) {
            return {
              ok: false,
              code: "WELT_ERR_DRIVE_ARGS",
              cmd: "tap",
              message: "tap requires a target label or x/y coordinates.",
            };
          }
          let coords: { x: number; y: number } | null = null;
          if (typeof req.x === "number" && typeof req.y === "number") {
            coords = { x: req.x, y: req.y };
          } else if (label) {
            coords = await page.evaluate<{ x: number; y: number } | null>(
              `(q) => {
                const qTrim = String(q).trim();
                const qLow = qTrim.toLowerCase();
                const nodes = [...document.querySelectorAll(
                  "button, a[href], input[type='submit'], input[type='button'], [role='button'], [role='tab'], [role='link'], [role='switch'], [role='checkbox'], [role='radio'], summary, [data-testid]"
                )];
                const isVis = (el) => {
                  const st = getComputedStyle(el);
                  if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
                  if ("disabled" in el && el.disabled) return false;
                  const r = el.getBoundingClientRect();
                  return r.width > 0 && r.height > 0;
                };
                const getLabel = (el) => {
                  const a = el.getAttribute("aria-label");
                  if (a && a.trim()) return a.trim();
                  if (el instanceof HTMLInputElement && el.value) return el.value.trim();
                  return (el.textContent || "").trim().replace(/\\s+/g, " ");
                };
                const isButtonLike = (n) => {
                  const tag = n.tagName.toLowerCase();
                  return (
                    tag === "button" ||
                    (tag === "input" && (n.type === "submit" || n.type === "button")) ||
                    n.getAttribute("role") === "button"
                  );
                };
                const vis = nodes.filter(isVis);
                const btns = vis.filter(isButtonLike);
                let el =
                  vis.find((n) => n.getAttribute("data-testid") === qTrim) ||
                  btns.find((n) => getLabel(n) === qTrim) ||
                  vis.find((n) => getLabel(n) === qTrim) ||
                  vis.find((n) => (n.getAttribute("data-testid") || "").toLowerCase() === qLow) ||
                  btns.find((n) => getLabel(n).toLowerCase() === qLow) ||
                  vis.find((n) => getLabel(n).toLowerCase() === qLow);
                if (!el && /^[.#\\[]/.test(qTrim)) {
                  try { const s = document.querySelector(qTrim); if (s && isVis(s)) el = s; } catch {}
                }
                if (!el) return null;
                el.scrollIntoView({ block: "nearest", inline: "nearest" });
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
              }`,
              label,
            );
          }

          if (!coords) {
            const snap = await captureWebSnapshot(page);
            const failure = new WeltTestFailure(
              "WELT_ERR_DRIVE_NOT_FOUND",
              `Could not find "${label}" to tap.`,
              "tap",
              label,
              snap,
            );
            return {
              ok: false,
              code: failure.code,
              cmd: "tap",
              message: failure.message,
              delta: await takeDelta(),
            };
          }

          await Promise.all([
            page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: coords.x, y: coords.y }),
            page.cdp("Input.dispatchMouseEvent", {
              type: "mousePressed",
              x: coords.x,
              y: coords.y,
              button: "left",
              clickCount: 1,
            }),
            page.cdp("Input.dispatchMouseEvent", {
              type: "mouseReleased",
              x: coords.x,
              y: coords.y,
              button: "left",
              clickCount: 1,
            }),
          ]);
          // Give microtasks / immediate SPA route transition a frame to settle.
          await page
            .evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))")
            .catch(() => {});
          await waitForPageReady(page, 2000);
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "tap", description, delta };
        }

        case "type": {
          const field = req.field ?? req.target;
          const value = req.value ?? "";
          if (!field) {
            return {
              ok: false,
              code: "WELT_ERR_DRIVE_ARGS",
              cmd: "type",
              message: "type requires `field` and `value`.",
            };
          }
          const matched = await page.evaluate<boolean>(
            `(args) => {
              const q = String(args.field).trim();
              const qLow = q.toLowerCase();
              const vis = [...document.querySelectorAll("input, textarea, [contenteditable='true']")].filter((el) => {
                const st = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return st.display !== "none" && st.visibility !== "hidden" && r.width > 0 && r.height > 0;
              });
              const getNames = (el) => {
                const out = [];
                for (const attr of ["data-testid", "aria-label", "name", "placeholder", "id"]) {
                  const v = el.getAttribute(attr); if (v) out.push(v);
                }
                if (el.id) {
                  const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
                  if (l && l.textContent) out.push(l.textContent.trim().replace(/\\s+/g, " "));
                }
                const wrap = el.closest("label");
                if (wrap) {
                  const c = wrap.cloneNode(true);
                  c.querySelectorAll("input,textarea,select").forEach((n) => n.remove());
                  const t = (c.textContent || "").trim().replace(/\\s+/g, " ");
                  if (t) out.push(t);
                }
                return out;
              };
              let el =
                vis.find((n) => getNames(n).some((s) => s === q)) ||
                vis.find((n) => getNames(n).some((s) => s.toLowerCase() === qLow));
              if (!el && /^[.#\\[]/.test(q)) {
                try { el = document.querySelector(q); } catch {}
              }
              if (!el) return false;
              el.focus();
              if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
                if (setter) setter.call(el, String(args.value));
                else el.value = String(args.value);
              } else {
                el.textContent = String(args.value);
              }
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              return true;
            }`,
            { field, value },
          );
          if (!matched) {
            const snap = await captureWebSnapshot(page);
            const failure = new WeltTestFailure(
              "WELT_ERR_DRIVE_NOT_FOUND",
              `Could not find input "${field}" to type into.`,
              "type",
              field,
              snap,
            );
            return {
              ok: false,
              code: failure.code,
              cmd: "type",
              message: failure.message,
              delta: await takeDelta(),
            };
          }
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "type", description, delta };
        }

        case "choose": {
          const field = req.field ?? req.target;
          if (!field) {
            return {
              ok: false,
              code: "WELT_ERR_DRIVE_ARGS",
              cmd: "choose",
              message: "choose requires a field or option name.",
            };
          }
          const matched = await page.evaluate<boolean>(
            `(args) => {
              const fQ = String(args.field).trim();
              const fLow = fQ.toLowerCase();
              const oQ = args.option !== undefined ? String(args.option).trim() : null;
              const oLow = oQ ? oQ.toLowerCase() : null;
              const getLabel = (el) => {
                const a = el.getAttribute("aria-label"); if (a) return a.trim();
                if (el.id) {
                  const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
                  if (l && l.textContent) return l.textContent.trim();
                }
                const wrap = el.closest("label");
                if (wrap) {
                  const c = wrap.cloneNode(true);
                  c.querySelectorAll("input,textarea,select").forEach((n) => n.remove());
                  const t = (c.textContent || "").trim();
                  if (t) return t;
                }
                return (el.getAttribute("name") || el.getAttribute("data-testid") || el.textContent || "").trim();
              };
              if (oQ !== null) {
                const sel = [...document.querySelectorAll("select")].find(
                  (s) => s.name === fQ || s.getAttribute("data-testid") === fQ || getLabel(s).toLowerCase() === fLow,
                );
                if (sel) {
                  const opt = [...sel.options].find(
                    (o) => o.text.trim() === oQ || o.value === oQ || o.text.trim().toLowerCase() === oLow || o.value.toLowerCase() === oLow,
                  );
                  if (!opt) return false;
                  sel.value = opt.value;
                  sel.dispatchEvent(new Event("input", { bubbles: true }));
                  sel.dispatchEvent(new Event("change", { bubbles: true }));
                  return true;
                }
              }
              const target = (oQ ?? fQ).toLowerCase();
              const ctrl = [...document.querySelectorAll("input[type='checkbox'], input[type='radio'], [role='switch'], [role='checkbox'], [role='radio']")].find(
                (c) => (c.getAttribute("data-testid") || "").toLowerCase() === target || getLabel(c).toLowerCase() === target,
              );
              if (!ctrl) return false;
              ctrl.click();
              return true;
            }`,
            { field, option: req.option },
          );
          if (!matched) {
            const snap = await captureWebSnapshot(page);
            const failure = new WeltTestFailure(
              "WELT_ERR_DRIVE_NOT_FOUND",
              `Could not choose "${req.option ? `${field} -> ${req.option}` : field}".`,
              "choose",
              req.option ?? field,
              snap,
            );
            return {
              ok: false,
              code: failure.code,
              cmd: "choose",
              message: failure.message,
              delta: await takeDelta(),
            };
          }
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "choose", description, delta };
        }

        case "scroll": {
          const dx = req.x ?? 0;
          const dy = req.y ?? 400;
          await page.evaluate(
            `(a) => {
              if (a.target) {
                const el = document.querySelector('[data-testid="' + CSS.escape(a.target) + '"]') || document.querySelector(a.target);
                if (el) { el.scrollBy(a.dx, a.dy); return; }
              }
              window.scrollBy(a.dx, a.dy);
            }`,
            { dx, dy, target: req.target },
          );
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "scroll", description, delta };
        }

        case "back": {
          await page.evaluate("window.history.back()");
          await page
            .evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))")
            .catch(() => {});
          await waitForPageReady(page, 2000);
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "back", description, delta };
        }

        case "viewport": {
          await page.setViewport({
            width: req.width ?? 1280,
            height: req.height ?? 800,
            mobile: false,
          });
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "viewport", description, delta };
        }

        case "describe": {
          const description = await describeLivePage(page, { maxChars: req.maxChars });
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "describe", description, delta };
        }

        case "state": {
          const delta = await takeDelta();
          return { ok: true, code: "WELT_OK", cmd: "state", delta };
        }

        case "styles": {
          if (!req.target) {
            return {
              ok: false,
              code: "WELT_ERR_DRIVE_ARGS",
              cmd: "styles",
              message: "styles requires a target selector or label.",
            };
          }
          const styles = await inspectLiveStyles(page, req.target);
          const delta = await takeDelta();
          return {
            ok: styles !== null,
            code: styles ? "WELT_OK" : "WELT_ERR_DRIVE_NOT_FOUND",
            cmd: "styles",
            styles,
            ...(styles ? {} : { message: `No matching element for "${req.target}".` }),
            delta,
          };
        }

        case "shot": {
          const png = await page.screenshot({ fullPage: Boolean(req.fullPage) });
          const delta = await takeDelta();
          if (req.outFile) {
            const absOut = resolve(req.outFile);
            mkdirSync(dirname(absOut), { recursive: true });
            writeFileSync(absOut, png);
            return {
              ok: true,
              code: "WELT_OK",
              cmd: "shot",
              outFile: absOut,
              bytes: png.byteLength,
              delta,
            };
          }
          return {
            ok: true,
            code: "WELT_OK",
            cmd: "shot",
            bytes: png.byteLength,
            pngBase64: Buffer.from(png).toString("base64"),
            delta,
          };
        }

        case "stop": {
          return { ok: true, code: "WELT_OK", cmd: "stop", message: "Session stopped." };
        }
      }
    } catch (err) {
      return {
        ok: false,
        code: "WELT_ERR_DRIVE",
        cmd: req.cmd,
        message: err instanceof Error ? err.message : String(err),
        delta: await takeDelta().catch(() => undefined),
      };
    }
  };

  return {
    url: target.url,
    source: target.source,
    page,
    execute,
    async close() {
      await page.close().catch(() => {});
      if (ownsBrowser) {
        await browser.close().catch(() => {});
      }
      await target.close().catch(() => {});
    },
  };
}

export interface RunningDriveSocketServer {
  readonly socketPath: string;
  readonly metadata: DriveSessionMetadata;
  close(): Promise<void>;
}

/**
 * Starts a local UNIX domain socket server (mode `0600`, NEVER a TCP port)
 * holding a persistent browser session between `welt drive` CLI commands.
 */
export async function startDriveSocketServer(options: {
  readonly root: string;
  readonly url?: string;
  readonly socketPath?: string;
  readonly width?: number;
  readonly height?: number;
  readonly colorScheme?: "light" | "dark";
}): Promise<RunningDriveSocketServer> {
  const absRoot = resolve(options.root);
  const socketPath = resolveDriveSocketPath(absRoot, options.socketPath);
  mkdirSync(dirname(socketPath), { recursive: true });
  mkdirSync(join(absRoot, ".welt"), { recursive: true });

  if (existsSync(socketPath)) {
    // Check if an existing session is genuinely alive; refuse if so, else unlink stale socket.
    const existing = readDriveMetadata(absRoot);
    if (existing && existing.socketPath === socketPath) {
      throw new Error(
        `[WELT_ERR_DRIVE_ACTIVE] A drive session is already running (pid ${existing.pid}) on ${socketPath}. Run "welt drive stop" first.`,
      );
    }
    try {
      unlinkSync(socketPath);
    } catch {
      // ignore
    }
  }

  const session = await createDriveSession({
    root: absRoot,
    url: options.url,
    width: options.width,
    height: options.height,
    colorScheme: options.colorScheme,
  });

  let closed = false;
  let server!: NetServer;

  const closeAll = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((done) => server.close(() => done())).catch(() => {});
    if (existsSync(socketPath)) {
      try {
        unlinkSync(socketPath);
      } catch {
        // ignore
      }
    }
    const metaFile = driveMetadataPath(absRoot);
    if (existsSync(metaFile)) {
      try {
        const parsed = JSON.parse(readFileSync(metaFile, "utf8")) as Partial<DriveSessionMetadata>;
        if (parsed.pid === process.pid) unlinkSync(metaFile);
      } catch {
        // ignore
      }
    }
    await session.close();
  };

  // Serialize commands sequentially against the single page.
  let queue: Promise<void> = Promise.resolve();

  server = createServer((socket) => {
    let buf = "";
    socket.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      if (Buffer.byteLength(buf, "utf8") > MAX_SOCKET_LINE_BYTES) {
        socket.end(
          JSON.stringify({
            ok: false,
            code: "WELT_ERR_DRIVE_TOO_LARGE",
            cmd: "unknown",
            message: "Request exceeded 1 MiB limit.",
          }) + "\n",
        );
        return;
      }
      let nl = buf.indexOf("\n");
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) {
          queue = queue.then(async () => {
            let req: DriveCommandRequest;
            try {
              req = JSON.parse(line) as DriveCommandRequest;
            } catch {
              socket.write(
                JSON.stringify({
                  ok: false,
                  code: "WELT_ERR_BAD_JSON",
                  cmd: "unknown",
                  message: "Invalid JSON command.",
                }) + "\n",
              );
              return;
            }
            const res = await session.execute(req);
            socket.write(JSON.stringify(res) + "\n");
            if (req.cmd === "stop") {
              socket.end();
              setImmediate(() => void closeAll());
            }
          });
        }
        nl = buf.indexOf("\n");
      }
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(socketPath, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  // Enforce strict 0600 permissions on the UNIX socket!
  chmodSync(socketPath, 0o600);
  const st = statSync(socketPath);
  if ((st.mode & 0o077) !== 0) {
    await closeAll();
    throw new Error(`[WELT_ERR_DRIVE_PERMS] Could not restrict socket permissions to 0600.`);
  }

  const metadata: DriveSessionMetadata = {
    socketPath,
    pid: process.pid,
    root: absRoot,
    url: session.url,
    source: session.source,
    startedAt: new Date().toISOString(),
  };
  const metaFile = driveMetadataPath(absRoot);
  writeFileSync(metaFile, JSON.stringify(metadata, null, 2) + "\n", { mode: 0o600 });
  chmodSync(metaFile, 0o600);

  return {
    socketPath,
    metadata,
    close: closeAll,
  };
}

/**
 * Sends one command to an active `welt drive` UNIX socket session and returns its JSON reply.
 */
export function sendDriveCommand(
  socketPath: string,
  req: DriveCommandRequest,
  timeoutMs = 20_000,
): Promise<DriveCommandResponse> {
  return new Promise((resolveRes, rejectRes) => {
    const conn = createConnection(socketPath);
    let buf = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      conn.destroy();
      rejectRes(new Error(`Drive command "${req.cmd}" timed out after ${timeoutMs} ms.`));
    }, timeoutMs);

    conn.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectRes(err);
    });

    conn.once("connect", () => {
      conn.write(JSON.stringify(req) + "\n");
    });

    conn.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl >= 0 && !settled) {
        settled = true;
        clearTimeout(timer);
        const line = buf.slice(0, nl).trim();
        conn.end();
        try {
          resolveRes(JSON.parse(line) as DriveCommandResponse);
        } catch (err) {
          rejectRes(err);
        }
      }
    });
  });
}
