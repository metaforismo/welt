import { createServer, type Server } from "node:http";
import { loadWeltConfig } from "../config.js";
import { startBuiltServer, type RunningProdServer } from "../deploy/node.js";
import { nodeRequestToWeb, writeWebResponseToNode } from "../vite/node-http.js";
import {
  getSharedBrowser,
  type CdpBrowser,
  type CdpPage,
} from "./cdp.js";
import { WeltTestFailure } from "./errors.js";
import type {
  OpenOptions,
  PermissionState,
  PictureOptions,
  ScreenElementSummary,
  ScrollOptions,
  TestScreenSnapshot,
  TypeOptions,
  UnifiedClock,
  UnifiedNetwork,
  UnifiedNetworkIntercept,
  UnifiedPermissions,
  UnifiedRecordedRequest,
  UnifiedScreen,
  UnifiedTestContext,
  WaitOptions,
} from "./types.js";

export interface WebTestOptions {
  /** Base URL of an already running server (e.g. `http://127.0.0.1:3000`). */
  readonly url?: string;
  /** Root directory of a built Welt project (`welt build` output). */
  readonly root?: string;
  /** Standard Fetch handler to serve on an ephemeral local port for real browser testing. */
  readonly handler?: (request: Request) => Promise<Response>;
  /** Optional CDP browser instance; defaults to the single shared browser process. */
  readonly browser?: CdpBrowser;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly colorScheme?: "light" | "dark";
  readonly javaScriptEnabled?: boolean;
  readonly initialTimeMs?: number;
  readonly defaultTimeoutMs?: number;
}

const builtServersByRoot = new Map<string, Promise<RunningProdServer>>();
let builtServerHookRegistered = false;

async function getSharedBuiltServer(root: string): Promise<RunningProdServer> {
  let promise = builtServersByRoot.get(root);
  if (!promise) {
    promise = (async () => {
      const cfg = await loadWeltConfig(root);
      return startBuiltServer(cfg, { host: "127.0.0.1", port: 0 });
    })();
    builtServersByRoot.set(root, promise);
    if (!builtServerHookRegistered) {
      builtServerHookRegistered = true;
      process.once("beforeExit", () => {
        void closeSharedBuiltServers();
      });
    }
  }
  return promise;
}

export async function closeSharedBuiltServers(): Promise<void> {
  const entries = [...builtServersByRoot.values()];
  builtServersByRoot.clear();
  await Promise.all(
    entries.map(async (p) => {
      try {
        const s = await p;
        await s.close();
      } catch {
        // ignore
      }
    }),
  );
}

async function startHandlerServer(
  handler: (request: Request) => Promise<Response>,
): Promise<{ readonly url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const origin = `http://${req.headers.host ?? `127.0.0.1:${port}`}`;
    const webReq = nodeRequestToWeb(req, origin);
    handler(webReq)
      .then((webRes) => writeWebResponseToNode(webRes, res))
      .catch(() => {
        res.statusCode = 500;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end("Internal server error.");
      });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      }),
  };
}

function isContextDestroyedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("Execution context was destroyed") ||
    msg.includes("Cannot find context") ||
    msg.includes("Target closed") ||
    msg.includes("Inspected target navigated")
  );
}

const SNAPSHOT_SCRIPT = `(() => {
  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const labelFor = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const txt = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (txt) return txt;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.textContent) return lbl.textContent.trim().replace(/\\s+/g, " ");
      }
      const parentLbl = el.closest("label");
      if (parentLbl) {
        const clone = parentLbl.cloneNode(true);
        clone.querySelectorAll("input, textarea, select").forEach((c) => c.remove());
        const txt = (clone.textContent || "").trim().replace(/\\s+/g, " ");
        if (txt) return txt;
      }
      if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button") && el.value) {
        return el.value.trim();
      }
      if ("placeholder" in el && el.placeholder) return el.placeholder.trim();
      if (el.name) return el.name;
    }
    if (el instanceof HTMLImageElement && el.alt) return el.alt.trim();
    return (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 120);
  };
  const roleFor = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button") return "button";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "img") return "img";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (t === "submit" || t === "button") return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      return "textbox";
    }
    return tag;
  };
  const selector = "h1,h2,h3,a[href],button,input,textarea,select,[role='button'],[role='link'],[role='tab'],[role='switch'],[role='checkbox'],[role='radio'],[role='alert'],[data-testid]";
  const nodes = [...document.querySelectorAll(selector)];
  const elements = [];
  for (const el of nodes) {
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    let value;
    if (el instanceof HTMLInputElement) {
      const t = (el.type || "text").toLowerCase();
      if (t === "checkbox" || t === "radio") value = el.checked ? "checked" : "unchecked";
      else if (t !== "submit" && t !== "button" && t !== "password") value = el.value;
    } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      value = el.value;
    }
    elements.push({
      role: roleFor(el),
      label: labelFor(el),
      ...(value !== undefined ? { value } : {}),
      ...(el.getAttribute("data-testid") ? { testId: el.getAttribute("data-testid") } : {}),
      ...("disabled" in el && el.disabled ? { disabled: true } : {}),
      ...(el instanceof HTMLAnchorElement ? { href: el.getAttribute("href") || undefined } : {}),
      rect: {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
    });
    if (elements.length >= 60) break;
  }
  const bodyText = (document.body?.innerText || document.body?.textContent || "")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, 500);
  return {
    target: "web",
    url: window.location.pathname + window.location.search + window.location.hash,
    title: document.title || "",
    elements,
    textSnippet: bodyText,
  };
})()`;

export async function captureWebSnapshot(page: CdpPage): Promise<TestScreenSnapshot> {
  try {
    return await page.evaluate<TestScreenSnapshot>(SNAPSHOT_SCRIPT);
  } catch {
    return {
      target: "web",
      url: "/",
      title: "",
      elements: [],
      textSnippet: "",
    };
  }
}

async function waitForPageSettled(page: CdpPage, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const done = await page.evaluate<boolean>(`new Promise((resolve) => {
        const isReady = () => {
          if (document.readyState === "loading") return false;
          const root = document.getElementById("welt-root");
          const hasModuleScript = document.querySelector('script[type="module"]') !== null;
          if (root && root.hasAttribute("data-welt-ssr") && hasModuleScript && !root.hasAttribute("data-welt-hydrated")) {
            return false;
          }
          return true;
        };
        if (isReady()) { resolve(true); return; }
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          obs.disconnect();
          window.removeEventListener("load", check);
          clearTimeout(timer);
          resolve(ok);
        };
        const check = () => { if (isReady()) finish(true); };
        const obs = new MutationObserver(check);
        obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-welt-hydrated"] });
        window.addEventListener("load", check, { once: true });
        const timer = setTimeout(() => finish(false), ${Math.max(100, Math.min(timeoutMs, 4000))});
      })`);
      if (done) return;
      return;
    } catch (err) {
      if (!isContextDestroyedError(err)) return;
      await new Promise<void>((r) => setTimeout(r, 15));
    }
  }
}

/**
 * Runs an event-driven MutationObserver wait inside the page. Resolves on the exact DOM mutation
 * without arbitrary sleeps, and survives full-page navigations cleanly.
 */
async function waitInDom<T>(
  page: CdpPage,
  checkBody: string,
  args: Record<string, unknown>,
  timeoutMs: number,
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = Math.max(50, deadline - Date.now());
    const script = `new Promise((resolve) => {
      const args = ${JSON.stringify(args)};
      const check = () => { ${checkBody} };
      const immediate = check();
      if (immediate !== null && immediate !== undefined && immediate !== false) {
        resolve({ found: true, value: immediate });
        return;
      }
      let done = false;
      const finish = (found, value) => {
        if (done) return;
        done = true;
        obs.disconnect();
        window.removeEventListener("load", onChange);
        window.removeEventListener("popstate", onChange);
        document.removeEventListener("input", onChange, true);
        document.removeEventListener("change", onChange, true);
        clearTimeout(timer);
        resolve({ found, value });
      };
      const onChange = () => {
        const res = check();
        if (res !== null && res !== undefined && res !== false) finish(true, res);
      };
      const obs = new MutationObserver(onChange);
      if (document.documentElement) {
        obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
      }
      window.addEventListener("load", onChange);
      window.addEventListener("popstate", onChange);
      document.addEventListener("input", onChange, true);
      document.addEventListener("change", onChange, true);
      const timer = setTimeout(() => {
        const last = check();
        if (last !== null && last !== undefined && last !== false) finish(true, last);
        else finish(false, null);
      }, ${remaining});
    })`;

    try {
      const res = await page.evaluate<{ found: boolean; value: T }>(script);
      if (res.found) return res.value;
      return null;
    } catch (err) {
      if (isContextDestroyedError(err)) {
        await new Promise<void>((r) => setTimeout(r, 15));
        continue;
      }
      throw err;
    }
  }
  return null;
}

export async function createWebTest(options: WebTestOptions): Promise<UnifiedTestContext> {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 3_000;
  let baseUrl = options.url?.replace(/\/+$/, "");
  let ephemeralServer: { readonly url: string; close(): Promise<void> } | null = null;

  if (!baseUrl) {
    if (options.handler) {
      ephemeralServer = await startHandlerServer(options.handler);
      baseUrl = ephemeralServer.url;
    } else if (options.root) {
      const prod = await getSharedBuiltServer(options.root);
      baseUrl = prod.url;
    } else {
      throw new Error(
        "[WELT_ERR_TEST_CONFIG] createWebTest requires `url`, `root`, or `handler`.",
      );
    }
  }

  const browser = options.browser ?? (await getSharedBrowser());
  const page = await browser.openPage({
    width: options.viewport?.width ?? 1280,
    height: options.viewport?.height ?? 800,
    colorScheme: options.colorScheme,
    javaScriptEnabled: options.javaScriptEnabled,
  });

  // Controllable clock (synchronized between Node Date.now and browser Date).
  const realDateNow = Date.now;
  let clockInstalled = false;
  let clockMs = options.initialTimeMs ?? realDateNow();
  if (options.initialTimeMs !== undefined) {
    clockInstalled = true;
    Date.now = () => clockMs;
    await page.installClock(clockMs);
  }

  const clock: UnifiedClock = {
    now() {
      return clockInstalled ? clockMs : realDateNow();
    },
    async set(epochMs: number) {
      clockMs = epochMs;
      if (!clockInstalled) {
        clockInstalled = true;
        Date.now = () => clockMs;
        await page.installClock(clockMs);
      } else {
        await page.setClock(clockMs);
      }
    },
    async advance(deltaMs: number) {
      await clock.set(clock.now() + deltaMs);
    },
    restore() {
      clockInstalled = false;
      Date.now = realDateNow;
    },
  };

  // Controllable network (browser CDP Fetch interception + Node global fetch interception).
  const realNodeFetch = globalThis.fetch;
  const nodeRules: UnifiedNetworkIntercept[] = [];
  const nodeRecorded: UnifiedRecordedRequest[] = [];
  let nodeFetchPatched = false;

  const ensureNodeFetchPatched = (): void => {
    if (nodeFetchPatched) return;
    nodeFetchPatched = true;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const req = input instanceof Request ? input : new Request(input, init);
      nodeRecorded.push({ url: req.url, method: req.method });
      for (let i = nodeRules.length - 1; i >= 0; i--) {
        const rule = nodeRules[i]!;
        const matched =
          typeof rule.matcher === "string"
            ? req.url.includes(rule.matcher)
            : rule.matcher instanceof RegExp
              ? rule.matcher.test(req.url)
              : rule.matcher(req.url, init);
        if (matched) return rule.responder(req);
      }
      return realNodeFetch(input, init);
    }) as typeof fetch;
  };

  const network: UnifiedNetwork = {
    async intercept(matcher, responder) {
      ensureNodeFetchPatched();
      nodeRules.push({ matcher, responder });
      await page.addFetchIntercept({
        matcher:
          typeof matcher === "function"
            ? (url, method) => matcher(url, { method })
            : matcher,
        responder,
      });
    },
    async offline(enabled: boolean) {
      await page.setNetworkThrottling(enabled ? "offline" : "none");
    },
    clear() {
      nodeRules.length = 0;
      nodeRecorded.length = 0;
      page.clearFetchIntercepts();
      page.networkRequests.length = 0;
    },
    get requests(): readonly UnifiedRecordedRequest[] {
      const browserReqs: UnifiedRecordedRequest[] = page.networkRequests.map((r) => ({
        url: r.url,
        method: r.method,
        status: r.status,
        resourceType: r.resourceType,
        failed: r.failed,
      }));
      return [...browserReqs, ...nodeRecorded];
    },
    async restore() {
      if (nodeFetchPatched) {
        globalThis.fetch = realNodeFetch;
        nodeFetchPatched = false;
      }
      nodeRules.length = 0;
      page.clearFetchIntercepts();
      await page.setNetworkThrottling("none").catch(() => {});
    },
  };

  // Controllable permissions.
  const permState = new Map<string, PermissionState>();
  const permissions: UnifiedPermissions = {
    async grant(name: string) {
      permState.set(name.toLowerCase(), "granted");
      await page.setPermission(baseUrl!, name, "granted");
    },
    async deny(name: string) {
      permState.set(name.toLowerCase(), "denied");
      await page.setPermission(baseUrl!, name, "denied");
    },
    async reset(name?: string) {
      if (name) {
        permState.delete(name.toLowerCase());
        await page.setPermission(baseUrl!, name, "prompt");
      } else {
        const names = [...permState.keys()];
        permState.clear();
        for (const n of names) {
          await page.setPermission(baseUrl!, n, "prompt");
        }
      }
    },
    status(name: string): PermissionState {
      return permState.get(name.toLowerCase()) ?? "prompt";
    },
  };

  const resolveUrl = (path: string): string => {
    if (path.startsWith("http://") || path.startsWith("https://")) return path;
    return `${baseUrl}${path.startsWith("/") ? path : "/" + path}`;
  };

  const screen: UnifiedScreen = {
    async open(path: string, opts: OpenOptions = {}) {
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      if (opts.headers && Object.keys(opts.headers).length > 0) {
        await page.cdp("Network.setExtraHTTPHeaders", { headers: opts.headers });
      }
      await page.goto(resolveUrl(path), {
        timeoutMs: Math.max(timeoutMs, 10_000),
        waitUntil: "domcontentloaded",
      });
      if (options.javaScriptEnabled !== false) {
        await waitForPageSettled(page, timeoutMs);
      }
    },

    async tap(target, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

      if (typeof target !== "string") {
        await Promise.all([
          page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x, y: target.y }),
          page.cdp("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: target.x,
            y: target.y,
            button: "left",
            clickCount: 1,
          }),
          page.cdp("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: target.x,
            y: target.y,
            button: "left",
            clickCount: 1,
          }),
        ]);
        return;
      }

      const hit = await waitInDom<{ x: number; y: number }>(
        page,
        `
        const q = String(args.target).trim();
        const qLow = q.toLowerCase();
        const candidates = [...document.querySelectorAll(
          "button, a[href], input[type='submit'], input[type='button'], [role='button'], [role='tab'], [role='link'], [role='menuitem'], [role='switch'], [role='checkbox'], [role='radio'], summary, [data-testid]"
        )];
        const isVis = (el) => {
          const st = window.getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden" || st.opacity === "0") return false;
          if ("disabled" in el && el.disabled) return false;
          if (el.getAttribute("aria-disabled") === "true") return false;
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
        const visible = candidates.filter(isVis);
        const buttons = visible.filter(isButtonLike);
        let el =
          visible.find((n) => n.getAttribute("data-testid") === q) ||
          buttons.find((n) => getLabel(n) === q) ||
          visible.find((n) => getLabel(n) === q) ||
          visible.find((n) => (n.getAttribute("data-testid") || "").toLowerCase() === qLow) ||
          buttons.find((n) => getLabel(n).toLowerCase() === qLow) ||
          visible.find((n) => getLabel(n).toLowerCase() === qLow);
        if (!el && /^[.#\\[]/.test(q)) {
          try {
            const sel = document.querySelector(q);
            if (sel && isVis(sel)) el = sel;
          } catch {}
        }
        if (!el) return null;
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        `,
        { target },
        timeoutMs,
      );

      if (!hit) {
        const snap = await captureWebSnapshot(page);
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not find "${target}" to tap.`,
          "tap",
          target,
          snap,
          callerStack,
        );
      }

      await Promise.all([
        page.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: hit.x, y: hit.y }),
        page.cdp("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: hit.x,
          y: hit.y,
          button: "left",
          clickCount: 1,
        }),
        page.cdp("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: hit.x,
          y: hit.y,
          button: "left",
          clickCount: 1,
        }),
      ]);
    },

    async type(field: string, value: string, opts: TypeOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const clear = opts.clear !== false;

      const ok = await waitInDom<boolean>(
        page,
        `
        const q = String(args.field).trim();
        const qLow = q.toLowerCase();
        const inputs = [...document.querySelectorAll("input, textarea, [contenteditable='true']")];
        const isVis = (el) => {
          const st = window.getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden") return false;
          if ("disabled" in el && el.disabled) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const getNames = (el) => {
          const names = [];
          const tid = el.getAttribute("data-testid"); if (tid) names.push(tid);
          const aria = el.getAttribute("aria-label"); if (aria) names.push(aria);
          const name = el.getAttribute("name"); if (name) names.push(name);
          const ph = el.getAttribute("placeholder"); if (ph) names.push(ph);
          if (el.id) {
            names.push(el.id);
            const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (lbl && lbl.textContent) names.push(lbl.textContent.trim().replace(/\\s+/g, " "));
          }
          const parentLbl = el.closest("label");
          if (parentLbl) {
            const clone = parentLbl.cloneNode(true);
            clone.querySelectorAll("input, textarea, select").forEach((c) => c.remove());
            const txt = (clone.textContent || "").trim().replace(/\\s+/g, " ");
            if (txt) names.push(txt);
          }
          return names;
        };
        const vis = inputs.filter(isVis);
        let el =
          vis.find((n) => getNames(n).some((s) => s === q)) ||
          vis.find((n) => getNames(n).some((s) => s.toLowerCase() === qLow));
        if (!el && /^[.#\\[]/.test(q)) {
          try {
            const sel = document.querySelector(q);
            if (sel && isVis(sel)) el = sel;
          } catch {}
        }
        if (!el) return null;
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        el.focus();
        const nextVal = args.clear ? String(args.value) : String((el.value || "") + args.value);
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
          if (setter) setter.call(el, nextVal);
          else el.value = nextVal;
        } else {
          el.textContent = nextVal;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
        `,
        { field, value, clear },
        timeoutMs,
      );

      if (!ok) {
        const snap = await captureWebSnapshot(page);
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not find input "${field}" to type into.`,
          "type",
          field,
          snap,
          callerStack,
        );
      }
    },

    async choose(fieldOrOption: string, option?: string, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

      const ok = await waitInDom<boolean>(
        page,
        `
        const fieldQ = String(args.fieldOrOption).trim();
        const optQ = args.option !== undefined ? String(args.option).trim() : null;
        const fLow = fieldQ.toLowerCase();
        const oLow = optQ ? optQ.toLowerCase() : null;
        const isVis = (el) => {
          const st = window.getComputedStyle(el);
          if (st.display === "none" || st.visibility === "hidden") return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const getLabel = (el) => {
          const aria = el.getAttribute("aria-label"); if (aria) return aria.trim();
          if (el.id) {
            const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
            if (lbl && lbl.textContent) return lbl.textContent.trim().replace(/\\s+/g, " ");
          }
          const parentLbl = el.closest("label");
          if (parentLbl) {
            const clone = parentLbl.cloneNode(true);
            clone.querySelectorAll("input, textarea, select").forEach((c) => c.remove());
            const txt = (clone.textContent || "").trim().replace(/\\s+/g, " ");
            if (txt) return txt;
          }
          return (el.getAttribute("name") || el.getAttribute("data-testid") || el.textContent || "").trim();
        };

        if (optQ !== null) {
          const selects = [...document.querySelectorAll("select")].filter(isVis);
          const sel =
            selects.find((s) => s.getAttribute("data-testid") === fieldQ || s.name === fieldQ || getLabel(s) === fieldQ) ||
            selects.find((s) => getLabel(s).toLowerCase() === fLow || getLabel(s).toLowerCase().includes(fLow));
          if (sel) {
            const opts = [...sel.options];
            const match =
              opts.find((o) => o.text.trim() === optQ || o.value === optQ) ||
              opts.find((o) => o.text.trim().toLowerCase() === oLow || o.value.toLowerCase() === oLow);
            if (!match) return null;
            sel.value = match.value;
            sel.dispatchEvent(new Event("input", { bubbles: true }));
            sel.dispatchEvent(new Event("change", { bubbles: true }));
            return true;
          }
        }

        // Single-argument or radio/checkbox/switch match
        const targetLabel = optQ ?? fieldQ;
        const tLow = targetLabel.toLowerCase();
        const controls = [...document.querySelectorAll("input[type='checkbox'], input[type='radio'], [role='switch'], [role='checkbox'], [role='radio']")].filter(isVis);
        const ctrl =
          controls.find((c) => c.getAttribute("data-testid") === targetLabel || getLabel(c) === targetLabel) ||
          controls.find((c) => getLabel(c).toLowerCase() === tLow || getLabel(c).toLowerCase().includes(tLow));
        if (ctrl) {
          ctrl.click();
          return true;
        }
        return null;
        `,
        { fieldOrOption, option },
        timeoutMs,
      );

      if (!ok) {
        const snap = await captureWebSnapshot(page);
        const targetDesc = option !== undefined ? `${fieldOrOption} -> ${option}` : fieldOrOption;
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not choose "${targetDesc}".`,
          "choose",
          option ?? fieldOrOption,
          snap,
          callerStack,
        );
      }
    },

    async see(expected, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const isRegex = expected instanceof RegExp;

      const found = await waitInDom<boolean>(
        page,
        `
        const text = (document.body?.innerText || document.body?.textContent || "").replace(/\\s+/g, " ");
        const values = [...document.querySelectorAll("input, textarea, select")]
          .map((el) => ("value" in el && el.type !== "password" ? String(el.value) : ""))
          .join(" ");
        const hay = text + " " + values + " " + (document.title || "");
        if (args.isRegex) {
          const re = new RegExp(args.pattern, args.flags);
          return re.test(hay) ? true : null;
        }
        return hay.includes(args.literal) ? true : null;
        `,
        isRegex
          ? { isRegex: true, pattern: expected.source, flags: expected.flags }
          : { isRegex: false, literal: expected },
        timeoutMs,
      );

      if (!found) {
        const snap = await captureWebSnapshot(page);
        throw new WeltTestFailure(
          "WELT_ERR_TEST_ASSERT",
          `Expected to see ${isRegex ? String(expected) : JSON.stringify(expected)}.`,
          "see",
          isRegex ? expected.source : expected,
          snap,
          callerStack,
        );
      }
    },

    async gone(unexpected, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const isRegex = unexpected instanceof RegExp;

      const isGone = await waitInDom<boolean>(
        page,
        `
        const text = (document.body?.innerText || document.body?.textContent || "").replace(/\\s+/g, " ");
        if (args.isRegex) {
          const re = new RegExp(args.pattern, args.flags);
          return !re.test(text) ? true : null;
        }
        return !text.includes(args.literal) ? true : null;
        `,
        isRegex
          ? { isRegex: true, pattern: unexpected.source, flags: unexpected.flags }
          : { isRegex: false, literal: unexpected },
        timeoutMs,
      );

      if (!isGone) {
        const snap = await captureWebSnapshot(page);
        throw new WeltTestFailure(
          "WELT_ERR_TEST_ASSERT",
          `Expected ${isRegex ? String(unexpected) : JSON.stringify(unexpected)} to be gone.`,
          "gone",
          isRegex ? unexpected.source : unexpected,
          snap,
          callerStack,
        );
      }
    },

    async back(opts: WaitOptions = {}) {
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const prevUrl = await page.evaluate<string>("window.location.href");
      await page.evaluate("window.history.back()");
      await waitInDom<boolean>(
        page,
        `return window.location.href !== args.prevUrl ? true : null;`,
        { prevUrl },
        Math.min(timeoutMs, 2000),
      );
      if (options.javaScriptEnabled !== false) {
        await waitForPageSettled(page, timeoutMs);
      }
    },

    async scroll(amountOrOpts: number | "up" | "down" | ScrollOptions) {
      const opts: ScrollOptions =
        typeof amountOrOpts === "number"
          ? { y: amountOrOpts }
          : amountOrOpts === "down"
            ? { y: 400 }
            : amountOrOpts === "up"
              ? { y: -400 }
              : amountOrOpts;

      await page.evaluate(
        `(args) => {
          const dx = Number(args.x || 0);
          const dy = Number(args.y || 0);
          if (args.target) {
            const q = String(args.target);
            const el =
              document.querySelector('[data-testid="' + CSS.escape(q) + '"]') ||
              document.querySelector('[aria-label="' + CSS.escape(q) + '"]') ||
              document.querySelector(q);
            if (el) { el.scrollBy(dx, dy); return; }
          }
          window.scrollBy(dx, dy);
        }`,
        opts,
      );
    },

    async picture(opts: PictureOptions = {}) {
      return page.screenshot({ fullPage: opts.fullPage });
    },

    async describe() {
      return captureWebSnapshot(page);
    },

    async url() {
      return page.evaluate<string>("window.location.pathname + window.location.search + window.location.hash");
    },

    async title() {
      return page.evaluate<string>("document.title || ''");
    },
  };

  return {
    target: "web",
    screen,
    clock,
    network,
    permissions,
    async close() {
      clock.restore();
      await network.restore();
      await page.close();
      if (ephemeralServer) {
        await ephemeralServer.close();
      }
    },
  };
}
