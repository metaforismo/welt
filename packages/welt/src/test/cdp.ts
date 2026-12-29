import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface CdpEvent {
  readonly method: string;
  readonly params: Record<string, unknown>;
  readonly sessionId?: string;
}

export interface CdpConsoleEntry {
  readonly type: string;
  readonly text: string;
  readonly timestamp: number;
}

export interface CdpPageError {
  readonly message: string;
  readonly url?: string;
  readonly lineNumber?: number;
  readonly columnNumber?: number;
}

export interface CdpNetworkEntry {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly resourceType?: string;
  status?: number;
  statusText?: string;
  failed?: boolean;
  errorText?: string;
  readonly timestamp: number;
}

export interface CdpFetchInterceptRule {
  readonly matcher: string | RegExp | ((url: string, method: string) => boolean);
  readonly responder: (request: Request) => Promise<Response> | Response;
}

export interface CdpPageOptions {
  readonly width?: number;
  readonly height?: number;
  readonly deviceScaleFactor?: number;
  readonly mobile?: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly javaScriptEnabled?: boolean;
  readonly reducedMotion?: boolean;
}

export interface CdpPage {
  readonly sessionId: string;
  readonly targetId: string;
  readonly browserContextId: string;
  readonly consoleMessages: CdpConsoleEntry[];
  readonly pageErrors: CdpPageError[];
  readonly networkRequests: CdpNetworkEntry[];
  cdp<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T>;
  onEvent(listener: (ev: CdpEvent) => void): () => void;
  evaluate<T>(expressionOrFn: string | ((...args: never[]) => unknown), ...args: unknown[]): Promise<T>;
  goto(url: string, opts?: { readonly timeoutMs?: number; readonly waitUntil?: "load" | "domcontentloaded" }): Promise<void>;
  screenshot(opts?: { readonly fullPage?: boolean; readonly quality?: number }): Promise<Uint8Array>;
  setViewport(opts: {
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor?: number;
    readonly mobile?: boolean;
  }): Promise<void>;
  setColorScheme(scheme: "light" | "dark" | "no-preference"): Promise<void>;
  setJavaScriptEnabled(enabled: boolean): Promise<void>;
  setNetworkThrottling(profile: "none" | "slow-3g" | "offline"): Promise<void>;
  setPermission(origin: string, name: string, setting: "granted" | "denied" | "prompt"): Promise<void>;
  installClock(initialMs: number): Promise<void>;
  setClock(epochMs: number): Promise<void>;
  addFetchIntercept(rule: CdpFetchInterceptRule): Promise<void>;
  clearFetchIntercepts(): void;
  close(): Promise<void>;
}

export interface CdpBrowser {
  readonly wsUrl: string;
  readonly executable: string | null;
  openPage(opts?: CdpPageOptions): Promise<CdpPage>;
  close(): Promise<void>;
}

const MAC_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];

const LINUX_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
  "/usr/bin/microsoft-edge-stable",
];

const WIN_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

const PATH_BINARIES = [
  "google-chrome",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
  "msedge",
];

/**
 * Finds a locally installed Chromium-family browser (Chrome, Edge, Chromium) with zero downloads.
 */
export function findBrowserExecutable(): string {
  const envCandidates = [
    process.env.WELT_BROWSER,
    process.env.CHROME,
    process.env.EDGE,
  ];
  for (const p of envCandidates) {
    if (p && existsSync(p)) return p;
  }

  const osList =
    process.platform === "darwin"
      ? MAC_CANDIDATES
      : process.platform === "win32"
        ? WIN_CANDIDATES
        : LINUX_CANDIDATES;

  for (const p of osList) {
    if (existsSync(p)) return p;
  }

  const locator = process.platform === "win32" ? "where" : "which";
  for (const bin of PATH_BINARIES) {
    const res = spawnSync(locator, [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (res.status === 0) {
      const first = (res.stdout ?? "").split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
      if (first && existsSync(first)) return first;
    }
  }

  throw new Error(
    "[WELT_ERR_TEST_BROWSER] No Chrome, Edge, or Chromium installation found. Install a Chromium browser or set WELT_BROWSER=/path/to/chrome.",
  );
}

function buildClockInitScript(initialMs: number): string {
  return `(() => {
    if (window.__WELT_CLOCK_INSTALLED__) {
      window.__WELT_CLOCK_MS__ = ${JSON.stringify(initialMs)};
      return;
    }
    const RealDate = window.Date;
    window.__WELT_CLOCK_INSTALLED__ = true;
    window.__WELT_CLOCK_MS__ = ${JSON.stringify(initialMs)};
    function FakeDate(...args) {
      if (!(this instanceof FakeDate)) {
        return new RealDate(window.__WELT_CLOCK_MS__).toString();
      }
      if (args.length === 0) {
        return new RealDate(window.__WELT_CLOCK_MS__);
      }
      return new RealDate(...args);
    }
    FakeDate.prototype = RealDate.prototype;
    FakeDate.UTC = RealDate.UTC.bind(RealDate);
    FakeDate.parse = RealDate.parse.bind(RealDate);
    FakeDate.now = () => window.__WELT_CLOCK_MS__;
    Object.setPrototypeOf(FakeDate, RealDate);
    window.Date = FakeDate;
    window.__WELT_SET_CLOCK__ = (ms) => { window.__WELT_CLOCK_MS__ = ms; };
  })();`;
}

function mapPermissionName(name: string): string {
  const lower = name.toLowerCase();
  const table: Record<string, string> = {
    geolocation: "geolocation",
    location: "geolocation",
    notifications: "notifications",
    camera: "videoCapture",
    microphone: "audioCapture",
    clipboard: "clipboardReadWrite",
    "clipboard-read": "clipboardReadWrite",
    "clipboard-write": "clipboardSanitizedWrite",
  };
  return table[lower] ?? lower;
}

interface PendingRpc {
  readonly resolve: (val: Record<string, unknown>) => void;
  readonly reject: (err: Error) => void;
  readonly method: string;
}

async function connectCdpWebSocket(
  wsUrl: string,
  executable: string | null,
  child: ChildProcess | null,
  profileDir: string | null,
): Promise<CdpBrowser> {
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolveOpen, rejectOpen) => {
    const timer = setTimeout(() => rejectOpen(new Error("Timed out connecting to browser CDP WebSocket.")), 10_000);
    ws.addEventListener(
      "open",
      () => {
        clearTimeout(timer);
        resolveOpen();
      },
      { once: true },
    );
    ws.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        rejectOpen(new Error(`Failed to connect to CDP WebSocket at ${wsUrl}`));
      },
      { once: true },
    );
  });

  let nextId = 0;
  let closed = false;
  const pending = new Map<number, PendingRpc>();
  const sessionListeners = new Map<string, Set<(ev: CdpEvent) => void>>();

  ws.addEventListener("message", (event) => {
    const raw = typeof event.data === "string" ? event.data : String(event.data);
    const msg = JSON.parse(raw) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
      result?: Record<string, unknown>;
      error?: { message?: string; code?: number };
    };
    if (typeof msg.id === "number") {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(`CDP ${entry.method}: ${msg.error.message ?? "Unknown error"}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }
    if (msg.method && msg.sessionId) {
      const listeners = sessionListeners.get(msg.sessionId);
      if (listeners) {
        const ev: CdpEvent = {
          method: msg.method,
          params: msg.params ?? {},
          sessionId: msg.sessionId,
        };
        for (const fn of [...listeners]) {
          fn(ev);
        }
      }
    }
  });

  ws.addEventListener("close", () => {
    closed = true;
    for (const entry of pending.values()) {
      entry.reject(new Error(`CDP connection closed while awaiting ${entry.method}`));
    }
    pending.clear();
  });

  const send = <T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> => {
    if (closed || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket is closed (cannot call ${method}).`));
    }
    return new Promise<T>((resolveRes, rejectRes) => {
      const id = ++nextId;
      pending.set(id, {
        resolve: resolveRes as (val: Record<string, unknown>) => void,
        reject: rejectRes,
        method,
      });
      const payload: Record<string, unknown> = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  };

  async function openPage(opts: CdpPageOptions = {}): Promise<CdpPage> {
    const width = opts.width ?? 1280;
    const height = opts.height ?? 800;
    const deviceScaleFactor = opts.deviceScaleFactor ?? 1;
    const mobile = opts.mobile ?? false;

    const { browserContextId } = await send<{ browserContextId: string }>(
      "Target.createBrowserContext",
      { disposeOnDetach: false },
    );
    const { targetId } = await send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
      browserContextId,
      width,
      height,
    });
    const { sessionId } = await send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });

    const cdp = <T = Record<string, unknown>>(
      method: string,
      params: Record<string, unknown> = {},
    ): Promise<T> => send<T>(method, params, sessionId);

    const listeners = new Set<(ev: CdpEvent) => void>();
    sessionListeners.set(sessionId, listeners);

    const consoleMessages: CdpConsoleEntry[] = [];
    const pageErrors: CdpPageError[] = [];
    const networkRequests: CdpNetworkEntry[] = [];
    const reqById = new Map<string, CdpNetworkEntry>();
    const fetchRules: CdpFetchInterceptRule[] = [];
    let fetchEnabled = false;
    let throttled = false;
    let pageClosed = false;

    const onCoreEvent = (ev: CdpEvent): void => {
      if (ev.method === "Runtime.consoleAPICalled") {
        const type = String(ev.params.type ?? "log");
        const args = Array.isArray(ev.params.args)
          ? (ev.params.args as Array<{ value?: unknown; description?: string }>)
          : [];
        const text = args
          .map((a) =>
            a.value !== undefined
              ? typeof a.value === "string"
                ? a.value
                : JSON.stringify(a.value)
              : a.description ?? "",
          )
          .join(" ");
        consoleMessages.push({ type, text, timestamp: Date.now() });
      } else if (ev.method === "Runtime.exceptionThrown") {
        const details = (ev.params.exceptionDetails ?? {}) as {
          text?: string;
          url?: string;
          lineNumber?: number;
          columnNumber?: number;
          exception?: { description?: string };
        };
        pageErrors.push({
          message: details.exception?.description ?? details.text ?? "Uncaught exception",
          url: details.url,
          lineNumber: typeof details.lineNumber === "number" ? details.lineNumber + 1 : undefined,
          columnNumber: typeof details.columnNumber === "number" ? details.columnNumber + 1 : undefined,
        });
      } else if (ev.method === "Network.requestWillBeSent") {
        const requestId = String(ev.params.requestId ?? "");
        const req = (ev.params.request ?? {}) as { url?: string; method?: string };
        const entry: CdpNetworkEntry = {
          requestId,
          url: String(req.url ?? ""),
          method: String(req.method ?? "GET"),
          resourceType: typeof ev.params.type === "string" ? ev.params.type : undefined,
          timestamp: Date.now(),
        };
        reqById.set(requestId, entry);
        networkRequests.push(entry);
      } else if (ev.method === "Network.responseReceived") {
        const requestId = String(ev.params.requestId ?? "");
        const res = (ev.params.response ?? {}) as { status?: number; statusText?: string };
        const entry = reqById.get(requestId);
        if (entry) {
          entry.status = res.status;
          entry.statusText = res.statusText;
        }
      } else if (ev.method === "Network.loadingFailed") {
        const requestId = String(ev.params.requestId ?? "");
        const entry = reqById.get(requestId);
        if (entry) {
          entry.failed = true;
          entry.errorText = typeof ev.params.errorText === "string" ? ev.params.errorText : "Failed";
        }
      } else if (ev.method === "Fetch.requestPaused") {
        const requestId = String(ev.params.requestId ?? "");
        const req = (ev.params.request ?? {}) as {
          url?: string;
          method?: string;
          headers?: Record<string, string>;
          postData?: string;
        };
        const reqUrl = String(req.url ?? "");
        const reqMethod = String(req.method ?? "GET");

        void (async () => {
          for (let i = fetchRules.length - 1; i >= 0; i--) {
            const rule = fetchRules[i]!;
            const matched =
              typeof rule.matcher === "string"
                ? reqUrl.includes(rule.matcher)
                : rule.matcher instanceof RegExp
                  ? rule.matcher.test(reqUrl)
                  : rule.matcher(reqUrl, reqMethod);
            if (!matched) continue;
            try {
              const init: RequestInit = {
                method: reqMethod,
                headers: req.headers,
                ...(req.postData !== undefined && reqMethod !== "GET" && reqMethod !== "HEAD"
                  ? { body: req.postData }
                  : {}),
              };
              const response = await rule.responder(new Request(reqUrl, init));
              const ab = await response.arrayBuffer();
              const bodyBase64 = Buffer.from(ab).toString("base64");
              const responseHeaders: Array<{ name: string; value: string }> = [];
              response.headers.forEach((value, name) => {
                responseHeaders.push({ name, value });
              });
              await cdp("Fetch.fulfillRequest", {
                requestId,
                responseCode: response.status,
                responseHeaders,
                body: bodyBase64,
              });
            } catch {
              await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => {});
            }
            return;
          }
          await cdp("Fetch.continueRequest", { requestId }).catch(() => {});
        })();
      }
    };

    listeners.add(onCoreEvent);

    const initCalls: Array<Promise<unknown>> = [
      cdp("Page.enable"),
      cdp("Runtime.enable"),
      cdp("Network.enable"),
      cdp("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor,
        mobile,
      }),
      cdp("Emulation.setFocusEmulationEnabled", { enabled: true }),
    ];

    const mediaFeatures: Array<{ name: string; value: string }> = [];
    if (opts.colorScheme) {
      mediaFeatures.push({ name: "prefers-color-scheme", value: opts.colorScheme });
    }
    if (opts.reducedMotion) {
      mediaFeatures.push({ name: "prefers-reduced-motion", value: "reduce" });
    }
    if (mediaFeatures.length > 0) {
      initCalls.push(cdp("Emulation.setEmulatedMedia", { features: mediaFeatures }));
    }
    if (opts.javaScriptEnabled === false) {
      initCalls.push(cdp("Emulation.setScriptExecutionDisabled", { value: true }));
    }
    await Promise.all(initCalls);

    let jsDisabled = opts.javaScriptEnabled === false;

    return {
      sessionId,
      targetId,
      browserContextId,
      consoleMessages,
      pageErrors,
      networkRequests,
      cdp,
      onEvent(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      async evaluate<T>(
        expressionOrFn: string | ((...args: never[]) => unknown),
        ...args: unknown[]
      ): Promise<T> {
        const expression =
          typeof expressionOrFn === "string"
            ? args.length > 0
              ? `(${expressionOrFn})(...${JSON.stringify(args)})`
              : expressionOrFn
            : `(${expressionOrFn.toString()})(...${JSON.stringify(args)})`;
        const res = await cdp<{
          result?: { value?: T; description?: string };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        }>("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (res.exceptionDetails) {
          throw new Error(
            res.exceptionDetails.exception?.description ??
              res.exceptionDetails.text ??
              "Runtime evaluation failed",
          );
        }
        return res.result?.value as T;
      },
      async goto(url, gotoOpts = {}) {
        const timeoutMs = gotoOpts.timeoutMs ?? 15_000;
        const targetEvent =
          gotoOpts.waitUntil === "domcontentloaded"
            ? "Page.domContentEventFired"
            : "Page.loadEventFired";

        const loaded = new Promise<void>((resolveLoad, rejectLoad) => {
          const timer = setTimeout(() => {
            listeners.delete(hook);
            rejectLoad(new Error(`Timed out navigating to ${url} after ${timeoutMs} ms`));
          }, timeoutMs);
          const hook = (ev: CdpEvent): void => {
            if (ev.method === targetEvent) {
              clearTimeout(timer);
              listeners.delete(hook);
              resolveLoad();
            }
          };
          listeners.add(hook);
        });

        const nav = await cdp<{ errorText?: string }>("Page.navigate", { url });
        if (nav.errorText) {
          throw new Error(`Navigation to ${url} failed: ${nav.errorText}`);
        }
        await loaded;
      },
      async screenshot(shotOpts = {}) {
        const params: Record<string, unknown> = { format: "png" };
        if (shotOpts.fullPage) params.captureBeyondViewport = true;
        const res = await cdp<{ data: string }>("Page.captureScreenshot", params);
        return new Uint8Array(Buffer.from(res.data, "base64"));
      },
      async setViewport(vp) {
        await cdp("Emulation.setDeviceMetricsOverride", {
          width: vp.width,
          height: vp.height,
          deviceScaleFactor: vp.deviceScaleFactor ?? 1,
          mobile: vp.mobile ?? false,
        });
      },
      async setColorScheme(scheme) {
        await cdp("Emulation.setEmulatedMedia", {
          features:
            scheme === "no-preference"
              ? []
              : [{ name: "prefers-color-scheme", value: scheme }],
        });
      },
      async setJavaScriptEnabled(enabled) {
        jsDisabled = !enabled;
        await cdp("Emulation.setScriptExecutionDisabled", { value: !enabled });
      },
      async setNetworkThrottling(profile) {
        if (profile === "none") {
          if (!throttled) return;
          throttled = false;
          await cdp("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          });
        } else if (profile === "offline") {
          throttled = true;
          await cdp("Network.emulateNetworkConditions", {
            offline: true,
            latency: 0,
            downloadThroughput: 0,
            uploadThroughput: 0,
          });
        } else {
          throttled = true;
          await cdp("Network.emulateNetworkConditions", {
            offline: false,
            latency: 350,
            downloadThroughput: 50_000,
            uploadThroughput: 25_000,
          });
        }
      },
      async setPermission(origin, name, setting) {
        const mapped = mapPermissionName(name);
        await send("Browser.setPermission", {
          origin,
          browserContextId,
          permission: { name: mapped },
          setting,
        }).catch(() => {});
        if (!jsDisabled) {
          await cdp("Runtime.evaluate", {
            expression: `(() => {
              window.__WELT_PERMISSIONS__ = window.__WELT_PERMISSIONS__ || {};
              window.__WELT_PERMISSIONS__[${JSON.stringify(name.toLowerCase())}] = ${JSON.stringify(setting)};
              if (navigator.permissions && !navigator.permissions.__weltPatched) {
                const orig = navigator.permissions.query.bind(navigator.permissions);
                navigator.permissions.query = async (desc) => {
                  const key = String(desc && desc.name || "").toLowerCase();
                  if (key in window.__WELT_PERMISSIONS__) {
                    return { state: window.__WELT_PERMISSIONS__[key], onchange: null, addEventListener() {}, removeEventListener() {} };
                  }
                  return orig(desc);
                };
                navigator.permissions.__weltPatched = true;
              }
            })();`,
          }).catch(() => {});
        }
      },
      async installClock(initialMs) {
        const src = buildClockInitScript(initialMs);
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: src });
        if (!jsDisabled) {
          await cdp("Runtime.evaluate", { expression: src }).catch(() => {});
        }
      },
      async setClock(epochMs) {
        if (!jsDisabled) {
          await cdp("Runtime.evaluate", {
            expression: `if (typeof window.__WELT_SET_CLOCK__ === "function") window.__WELT_SET_CLOCK__(${JSON.stringify(epochMs)});`,
          }).catch(() => {});
        }
      },
      async addFetchIntercept(rule) {
        fetchRules.push(rule);
        if (!fetchEnabled) {
          fetchEnabled = true;
          await cdp("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
        }
      },
      clearFetchIntercepts() {
        fetchRules.length = 0;
      },
      async close() {
        if (pageClosed) return;
        pageClosed = true;
        sessionListeners.delete(sessionId);
        await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      },
    };
  }

  return {
    wsUrl,
    executable,
    openPage,
    async close() {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
      await stopBrowserAndCleanProfile(child, profileDir);
    },
  };
}

function signalBrowserTree(child: ChildProcess, sig: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {
    try {
      child.kill(sig);
    } catch {
      // process already gone
    }
  }
}

/**
 * Closes the browser when this process ends without a chance to do it (a killed test run, a closed terminal).
 * Without it every interrupted run leaves an invisible browser behind.
 */
function guardBrowser(browserPid: number, profileDir: string): void {
  if (process.platform === "win32") return;
  const script =
    'while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 1; done; ' +
    'if kill -0 "$2" 2>/dev/null; then kill -TERM -- "-$2"; sleep 2; kill -KILL -- "-$2" 2>/dev/null; rm -rf "$3"; fi';
  const guard = spawn("/bin/sh", ["-c", script, "welt-browser-guard", String(process.pid), String(browserPid), profileDir], {
    stdio: "ignore",
    detached: true,
  });
  guard.on("error", () => {});
  guard.unref();
}

async function stopBrowserAndCleanProfile(
  child: ChildProcess | null,
  profileDir: string | null,
  exitTimeoutMs = 5_000,
): Promise<void> {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise<void>((done) => {
      child.once("exit", () => done());
    });
    signalBrowserTree(child, "SIGTERM");
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        signalBrowserTree(child, "SIGKILL");
      }
    }, exitTimeoutMs);
    timer.unref();
    await Promise.race([exited, new Promise<void>((r) => setTimeout(r, exitTimeoutMs + 2_000))]);
    clearTimeout(timer);
  }
  if (!profileDir) return;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOTEMPTY" || code === "EBUSY" || code === "EPERM") {
        await new Promise<void>((r) => setTimeout(r, 150));
        continue;
      }
      throw err;
    }
  }
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/**
 * Launches a local headless Chromium-family browser over CDP (no Playwright, no download).
 */
export async function launchCdpBrowser(opts?: {
  readonly executable?: string;
  readonly connectWsUrl?: string;
}): Promise<CdpBrowser> {
  if (opts?.connectWsUrl) {
    return connectCdpWebSocket(opts.connectWsUrl, null, null, null);
  }

  const executable = opts?.executable ?? findBrowserExecutable();
  const profileDir = mkdtempSync(join(tmpdir(), "welt-cdp-"));

  const child = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--disable-dev-shm-usage",
      "--mute-audio",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" },
  );

  if (child.pid) guardBrowser(child.pid, profileDir);

  const wsUrl = await new Promise<string>((resolveUrl, rejectUrl) => {
    let stderr = "";
    const timer = setTimeout(() => {
      void stopBrowserAndCleanProfile(child, profileDir).finally(() =>
        rejectUrl(new Error(`Browser startup timed out after 15 s: ${stderr.slice(0, 400)}`)),
      );
    }, 15_000);

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      const m = /ws:\/\/\S+/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[0]);
      }
    });

    child.once("error", (err) => {
      clearTimeout(timer);
      void stopBrowserAndCleanProfile(child, profileDir).finally(() => rejectUrl(err));
    });

    child.once("exit", (code) => {
      clearTimeout(timer);
      void stopBrowserAndCleanProfile(null, profileDir).finally(() =>
        rejectUrl(new Error(`Browser exited early (code ${code}): ${stderr.slice(0, 400)}`)),
      );
    });
  });

  return connectCdpWebSocket(wsUrl, executable, child, profileDir);
}

let sharedBrowserPromise: Promise<CdpBrowser> | null = null;
let exitHookRegistered = false;

/**
 * Reuses one browser process across all tests in the process (or attaches to `WELT_CDP_WS_URL`
 * when spawned by `welt test` parallel workers), giving each test its own fresh BrowserContext.
 */
export function getSharedBrowser(): Promise<CdpBrowser> {
  if (!sharedBrowserPromise) {
    const externalWs = process.env.WELT_CDP_WS_URL;
    sharedBrowserPromise = launchCdpBrowser(
      externalWs ? { connectWsUrl: externalWs } : undefined,
    );
    if (!exitHookRegistered && !externalWs) {
      exitHookRegistered = true;
      const cleanup = (): void => {
        void closeSharedBrowser();
      };
      process.once("beforeExit", cleanup);
      process.once("SIGINT", () => {
        void closeSharedBrowser().finally(() => process.exit(130));
      });
      process.once("SIGTERM", () => {
        void closeSharedBrowser().finally(() => process.exit(143));
      });
    }
  }
  return sharedBrowserPromise;
}

export async function closeSharedBrowser(): Promise<void> {
  const p = sharedBrowserPromise;
  sharedBrowserPromise = null;
  if (!p) return;
  try {
    const browser = await p;
    await browser.close();
  } catch {
    // ignore cleanup error
  }
}
