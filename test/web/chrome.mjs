import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function findChromeExecutable() {
  const candidates = [
    process.env.CHROME,
    process.env.WELT_BROWSER,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

function signalProcessTree(child, sig) {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, sig);
    else child.kill(sig);
  } catch {
    try { child.kill(sig); } catch {}
  }
}

async function stopChromeAndCleanProfile(child, profileDir, exitTimeoutMs = 5_000) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise((done) => child.once("exit", () => done()));
    signalProcessTree(child, "SIGTERM");
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        signalProcessTree(child, "SIGKILL");
      }
    }, exitTimeoutMs);
    timer.unref();
    await Promise.race([exited, new Promise((r) => setTimeout(r, exitTimeoutMs + 2_000))]);
    clearTimeout(timer);
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      return;
    } catch (err) {
      if (err && (err.code === "ENOTEMPTY" || err.code === "EBUSY" || err.code === "EPERM")) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      throw err;
    }
  }
  rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export async function launchChrome() {
  const executable = findChromeExecutable();
  if (!executable) {
    throw new Error("No Chrome or Chromium executable found. Set CHROME env var.");
  }

  const profileDir = mkdtempSync(join(tmpdir(), "welt-chrome-"));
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
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" },
  );

  const wsUrl = await new Promise((resolveUrl, rejectUrl) => {
    let stderr = "";
    const timer = setTimeout(() => rejectUrl(new Error(`Chrome startup timed out: ${stderr}`)), 15_000);
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      const m = /ws:\/\/\S+/.exec(stderr);
      if (m) {
        clearTimeout(timer);
        resolveUrl(m[0]);
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      rejectUrl(new Error(`Chrome exited early (${code}): ${stderr.slice(0, 400)}`));
    });
  });

  const ws = new WebSocket(wsUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener("open", () => resolveOpen(), { once: true });
    ws.addEventListener("error", (e) => rejectOpen(e), { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const sessionListeners = new Map();

  ws.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(String(data));
    if (msg.id) {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
      else entry.resolve(msg.result);
    } else if (msg.sessionId) {
      sessionListeners.get(msg.sessionId)?.(msg);
    }
  });

  const send = (method, params = {}, sessionId) =>
    new Promise((resolveRes, rejectRes) => {
      const id = ++nextId;
      pending.set(id, { resolve: resolveRes, reject: rejectRes, method });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  async function openPage(url, { width = 1200, height = 800 } = {}) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", {
      url: "about:blank",
      browserContextId,
      width,
      height,
    });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const cdp = (method, params = {}) => send(method, params, sessionId);

    const errors = [];
    const hooks = new Set();
    sessionListeners.set(sessionId, (m) => {
      if (m.method === "Runtime.exceptionThrown") {
        errors.push(
          m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text,
        );
      } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
        errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
      }
      for (const h of hooks) h(m);
    });

    await Promise.all([cdp("Page.enable"), cdp("Runtime.enable")]);
    await cdp("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function evaluate(fn, ...args) {
      const expression = `(${fn})(...${JSON.stringify(args)})`;
      const { result, exceptionDetails } = await cdp("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails) {
        throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      }
      return result.value;
    }

    async function waitFor(fn, args = [], timeoutMs = 8000) {
      const deadline = Date.now() + timeoutMs;
      let lastErr;
      while (Date.now() < deadline) {
        try {
          const val = await evaluate(fn, ...args);
          if (val) return val;
        } catch (err) {
          lastErr = err;
        }
        await sleep(20);
      }
      throw new Error(
        `Timed out waiting for condition after ${timeoutMs}ms${lastErr ? `: ${lastErr.message}` : ""}`,
      );
    }

    async function goto(targetUrl) {
      const loaded = new Promise((done) => {
        const hook = (m) => {
          if (m.method === "Page.loadEventFired") {
            hooks.delete(hook);
            done();
          }
        };
        hooks.add(hook);
      });
      await cdp("Page.navigate", { url: targetUrl });
      await loaded;
    }

    async function clickElement(selectorOrText, { byText = false } = {}) {
      const rect = await waitFor(
        (q, matchText) => {
          let el = null;
          if (matchText) {
            const all = [...document.querySelectorAll("a, button, [role='tab']")];
            el = all.find((node) => {
              const r = node.getBoundingClientRect();
              return r.width > 0 && r.height > 0 && node.textContent?.trim() === q;
            });
          } else {
            el = document.querySelector(q);
          }
          if (!el) return null;
          el.scrollIntoView({ block: "nearest", inline: "nearest" });
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0
            ? { x: r.left + r.width / 2, y: r.top + r.height / 2 }
            : null;
        },
        [selectorOrText, byText],
      );
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y });
      await cdp("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: rect.x,
        y: rect.y,
        button: "left",
        clickCount: 1,
      });
      await cdp("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: rect.x,
        y: rect.y,
        button: "left",
        clickCount: 1,
      });
    }

    async function fillInput(selector, value) {
      await waitFor((sel) => Boolean(document.querySelector(sel)), [selector]);
      await evaluate(
        (sel, nextVal) => {
          const el = document.querySelector(sel);
          if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
            throw new Error(`Input not found: ${sel}`);
          }
          el.focus();
          const setter = Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(el),
            "value",
          )?.set;
          if (setter) setter.call(el, nextVal);
          else el.value = nextVal;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        },
        selector,
        value,
      );
    }

    async function pressKey(key) {
      const codeMap = { Escape: 27, Enter: 13, Tab: 9 };
      const vk = codeMap[key] ?? 0;
      await cdp("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key,
        code: key,
        windowsVirtualKeyCode: vk,
      });
      await cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        key,
        code: key,
        windowsVirtualKeyCode: vk,
      });
    }

    if (url) await goto(url);

    return {
      cdp,
      errors,
      evaluate,
      waitFor,
      goto,
      clickText: (text) => clickElement(text, { byText: true }),
      clickSelector: (sel) => clickElement(sel, { byText: false }),
      fillInput,
      pressKey,
      close: async () => {
        sessionListeners.delete(sessionId);
        await send("Target.disposeBrowserContext", { browserContextId });
      },
    };
  }

  return {
    profileDir,
    openPage,
    async close() {
      ws.close();
      await stopChromeAndCleanProfile(child, profileDir);
    },
  };
}
