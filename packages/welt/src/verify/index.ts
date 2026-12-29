import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { loadWeltConfig } from "../config.js";
import { startBuiltServer, type RunningProdServer } from "../deploy/node.js";
import { createMatcher } from "../router/core/matcher.js";
import type { RouteTree } from "../router/core/types.js";
import { discoverRouteTree } from "../router/scan.js";
import { launchCdpBrowser, type CdpBrowser, type CdpPage } from "../test/cdp.js";
import { startDevServer, type RunningDevServer } from "../vite/dev.js";
import { nodeRequestToWeb, writeWebResponseToNode } from "../vite/node-http.js";
import {
  BROWSER_AUDIT_SCRIPT,
  CLS_INIT_SCRIPT,
  type BrowserAuditOutput,
  type RawBrowserFinding,
} from "./checks.js";
import { locateElementInSource } from "./source-locator.js";
import {
  ALL_VERIFY_PROFILES,
  VERIFY_RULE_CODES,
  type ElementLocatorHint,
  type VerifyFinding,
  type VerifyOptions,
  type VerifyProfileName,
  type VerifyResult,
  type VerifyRouteSummary,
  type VerifyRule,
} from "./types.js";

export type {
  ElementLocatorHint,
  VerifyFinding,
  VerifyOptions,
  VerifyProfileName,
  VerifyResult,
  VerifyRouteSummary,
  VerifyRule,
};
export { ALL_VERIFY_PROFILES, VERIFY_RULE_CODES };

interface RouteTarget {
  readonly path: string;
  readonly candidateFiles: readonly string[];
}

function samplePathForRoute(segments: RouteTree["routes"][number]["segments"]): string {
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.kind === "static") {
      parts.push(encodeURIComponent(seg.value));
    } else if (seg.kind === "param") {
      if (seg.name === "lang" || seg.name === "locale") parts.push("en");
      else if (seg.name === "id") parts.push("1");
      else parts.push("sample");
    } else if (seg.kind === "rest" && !seg.optional) {
      parts.push("sample");
    }
  }
  return parts.length === 0 ? "/" : "/" + parts.join("/");
}

async function discoverRoutesToVerify(
  absRoot: string,
  options: VerifyOptions,
): Promise<RouteTarget[]> {
  if (options.routes && options.routes.length > 0) {
    return options.routes.map((p) => {
      const norm = p.startsWith("/") ? p : "/" + p;
      const mapped = options.routeFiles?.[norm];
      return {
        path: norm,
        candidateFiles: mapped ? [mapped] : [],
      };
    });
  }

  const config = await loadWeltConfig(absRoot);
  const tree = await discoverRouteTree(config);
  const targets: RouteTarget[] = [];
  const seen = new Set<string>();

  // If a production build exists, match pre-rendered staticPages against dynamic routes
  // so routes with generateStaticParams() are verified at real paths instead of guessing /sample.
  const staticPathByRouteId = new Map<string, string>();
  const manifestPath = join(absRoot, config.outDir, "manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        staticPages?: readonly string[];
      };
      if (Array.isArray(manifest.staticPages) && manifest.staticPages.length > 0) {
        const matcher = createMatcher(tree.routes, tree);
        for (const sp of manifest.staticPages) {
          const matched = matcher.match(sp);
          if (matched && !staticPathByRouteId.has(matched.route.id)) {
            staticPathByRouteId.set(matched.route.id, sp);
          }
        }
      }
    } catch {
      // Ignore malformed manifest and fall back to heuristic sample paths.
    }
  }

  for (const route of tree.routes) {
    const layoutFiles = route.layouts
      .map((id) => tree.byId[id]?.file)
      .filter((f): f is string => Boolean(f));
    const candidateFiles = [route.file, ...layoutFiles];
    const sample = staticPathByRouteId.get(route.id) ?? samplePathForRoute(route.segments);
    if (!seen.has(sample)) {
      seen.add(sample);
      targets.push({ path: sample, candidateFiles });
    }
  }

  if (targets.length === 0) {
    targets.push({ path: "/", candidateFiles: [] });
  }
  return targets;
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

async function waitRaf(page: CdpPage, frames = 2): Promise<void> {
  await page.evaluate(
    `(n) => new Promise((resolve) => {
      let left = n;
      const tick = () => {
        if (--left <= 0) resolve(true);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`,
    frames,
  );
}

async function waitForAuditReady(page: CdpPage, jsEnabled: boolean, extraSettleMs = 0): Promise<void> {
  if (!jsEnabled) return;
  await page.evaluate(`new Promise((resolve) => {
    const root = document.getElementById("welt-root");
    const hasModule = document.querySelector('script[type="module"]') !== null;
    const ready = () => {
      if (document.readyState !== "complete") return false;
      if (root && root.hasAttribute("data-welt-ssr") && hasModule && !root.hasAttribute("data-welt-hydrated")) {
        return false;
      }
      return true;
    };
    const finish = () => {
      const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
      if (document.fonts && document.fonts.ready) {
        Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]).then(done, done);
      } else {
        done();
      }
    };
    if (ready()) { finish(); return; }
    let settled = false;
    const obs = new MutationObserver(() => {
      if (!settled && ready()) { settled = true; obs.disconnect(); clearTimeout(t); finish(); }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    const t = setTimeout(() => { if (!settled) { settled = true; obs.disconnect(); finish(); } }, 2000);
  })`);
  if (extraSettleMs > 0) {
    await new Promise<void>((r) => setTimeout(r, extraSettleMs));
    await waitRaf(page, 2);
  }
}

interface DedupBucket {
  readonly code: string;
  readonly rule: VerifyRule;
  readonly severity: "error" | "warning";
  readonly route: string;
  readonly profiles: Set<VerifyProfileName>;
  readonly element: string;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
}

function addFinding(
  buckets: Map<string, DedupBucket>,
  absRoot: string,
  routeTarget: RouteTarget,
  profile: VerifyProfileName,
  raw: RawBrowserFinding,
): void {
  const spot = locateElementInSource(absRoot, routeTarget.candidateFiles, raw.hint, routeTarget.path);
  const code = VERIFY_RULE_CODES[raw.rule];
  // Deduplicate identical rule+route+element+file+line across profiles (keeping all affected profiles).
  const key = `${raw.rule}|${routeTarget.path}|${raw.element}|${spot.file}|${spot.line}`;
  const existing = buckets.get(key);
  if (existing) {
    existing.profiles.add(profile);
    return;
  }
  buckets.set(key, {
    code,
    rule: raw.rule,
    severity: raw.severity,
    route: routeTarget.path,
    profiles: new Set([profile]),
    element: raw.element,
    file: spot.file,
    line: spot.line,
    message: raw.message,
    fix: raw.fix,
  });
}

async function runDomAudit(
  page: CdpPage,
  opts: {
    readonly viewportWidth: number;
    readonly dark: boolean;
    readonly checkLayout: boolean;
    readonly checkA11y: boolean;
    readonly checkContrast: boolean;
    readonly checkBroken: boolean;
  },
): Promise<BrowserAuditOutput> {
  return page.evaluate<BrowserAuditOutput>(BROWSER_AUDIT_SCRIPT, opts);
}

async function verifySingleRoute(
  browser: CdpBrowser,
  baseUrl: string,
  absRoot: string,
  routeTarget: RouteTarget,
  profiles: ReadonlySet<VerifyProfileName>,
  buckets: Map<string, DedupBucket>,
  isDevServer: boolean,
): Promise<VerifyRouteSummary> {
  const targetUrl = `${baseUrl}${routeTarget.path}`;
  const checked: VerifyProfileName[] = [];
  let maxCls = 0;
  let jsOnTextLength = 0;

  const collectRuntimeErrors = (
    page: CdpPage,
    profile: VerifyProfileName,
    hasFaviconLink: boolean,
    docUrl: string,
  ): void => {
    for (const err of page.pageErrors) {
      addFinding(buckets, absRoot, routeTarget, profile, {
        rule: "error",
        severity: "error",
        element: err.url || "window",
        hint: { tag: "script", selector: err.url || "window" },
        message: `Uncaught page error: ${err.message}`,
        fix: "Fix the runtime exception before shipping this route.",
      });
    }

    const brokenUrls = new Set<string>();
    for (const req of page.networkRequests) {
      const reqPath = (() => {
        try {
          return new URL(req.url).pathname;
        } catch {
          return req.url;
        }
      })();
      if (reqPath === "/favicon.ico" && !hasFaviconLink) continue;

      if (typeof req.status === "number" && req.status >= 400) {
        brokenUrls.add(req.url);
        const isDoc = req.url === docUrl || req.resourceType === "Document";
        addFinding(buckets, absRoot, routeTarget, profile, {
          rule: "broken",
          severity: "error",
          element: isDoc ? `document ${routeTarget.path}` : reqPath,
          hint: { tag: isDoc ? "document" : "img", selector: reqPath, src: reqPath, href: reqPath },
          message: `HTTP ${req.status} loading ${reqPath}.`,
          fix: isDoc
            ? "Check the route loader, middleware, or path so this route returns HTTP 200."
            : "Verify the referenced asset or API endpoint exists and returns HTTP 2xx.",
        });
      } else if (req.failed && req.errorText && req.errorText !== "net::ERR_ABORTED") {
        brokenUrls.add(req.url);
        addFinding(buckets, absRoot, routeTarget, profile, {
          rule: "error",
          severity: "error",
          element: reqPath,
          hint: { tag: "document", selector: reqPath, src: reqPath },
          message: `Network request failed (${req.errorText}) for ${reqPath}.`,
          fix: "Ensure the resource URL is reachable or handle network errors gracefully.",
        });
      }
    }

    for (const msg of page.consoleMessages) {
      if (msg.type !== "error") continue;
      // Avoid duplicating Chromium's automatic "Failed to load resource: the server responded with a status of 404" when already reported as broken.
      if (
        brokenUrls.size > 0 &&
        /Failed to load resource: (the server responded with a status of|net::)/.test(msg.text)
      ) {
        continue;
      }
      addFinding(buckets, absRoot, routeTarget, profile, {
        rule: "error",
        severity: "error",
        element: "console",
        hint: { tag: "script", selector: "console" },
        message: `Console error: ${msg.text.slice(0, 220)}`,
        fix: "Resolve the error logged to the browser console on this route.",
      });
    }
  };

  // --- Phase A: interactive JS-on page reused across viewport, dark, 200% text, and RTL checks ---
  const interactiveProfiles: VerifyProfileName[] = [
    "desktop-light",
    "desktop-dark",
    "tablet-light",
    "phone-light",
    "phone-dark",
    "text-200",
    "rtl",
  ].filter((p): p is VerifyProfileName => profiles.has(p as VerifyProfileName));

  if (interactiveProfiles.length > 0) {
    const page = await browser.openPage({
      width: 1280,
      height: 800,
      colorScheme: "light",
      javaScriptEnabled: true,
    });
    try {
      await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: CLS_INIT_SCRIPT });
      await page.goto(targetUrl, { timeoutMs: 15_000 });
      await waitForAuditReady(page, true, 120);

      // desktop-light (full audit + CLS + runtime errors)
      if (profiles.has("desktop-light")) {
        checked.push("desktop-light");
        const audit = await runDomAudit(page, {
          viewportWidth: 1280,
          dark: false,
          checkLayout: true,
          checkA11y: true,
          checkContrast: true,
          checkBroken: true,
        });
        jsOnTextLength = audit.bodyTextLength;
        maxCls = Math.max(maxCls, audit.cls);
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "desktop-light", f);
        if (audit.cls > 0.1 || audit.maxShiftPx >= 40) {
          addFinding(buckets, absRoot, routeTarget, "desktop-light", {
            rule: "shift",
            severity: "error",
            element: audit.clsElement?.selector ?? "document",
            hint: audit.clsElement ?? { tag: "document", selector: "document" },
            message:
              audit.cls > 0.1
                ? `Layout shifted while loading (CLS ${audit.cls.toFixed(3)} > 0.100).`
                : `Content shifted by ${audit.maxShiftPx} px while loading (CLS ${audit.cls.toFixed(3)}).`,
            fix: "Reserve explicit width/height or aspect-ratio for media and async regions so content does not jump.",
          });
        }
        collectRuntimeErrors(page, "desktop-light", audit.hasFaviconLink, targetUrl);
      }

      // desktop-dark
      if (profiles.has("desktop-dark")) {
        checked.push("desktop-dark");
        await page.setColorScheme("dark");
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 1280,
          dark: true,
          checkLayout: false,
          checkA11y: false,
          checkContrast: true,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "desktop-dark", f);
        await page.setColorScheme("light");
      }

      // tablet-light
      if (profiles.has("tablet-light")) {
        checked.push("tablet-light");
        await page.setViewport({ width: 768, height: 1024, mobile: false });
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 768,
          dark: false,
          checkLayout: true,
          checkA11y: false,
          checkContrast: false,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "tablet-light", f);
      }

      // phone-light
      if (profiles.has("phone-light")) {
        checked.push("phone-light");
        await page.setViewport({ width: 390, height: 844, mobile: false });
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 390,
          dark: false,
          checkLayout: true,
          checkA11y: false,
          checkContrast: false,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "phone-light", f);
      }

      // phone-dark
      if (profiles.has("phone-dark")) {
        checked.push("phone-dark");
        await page.setViewport({ width: 390, height: 844, mobile: false });
        await page.setColorScheme("dark");
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 390,
          dark: true,
          checkLayout: false,
          checkA11y: false,
          checkContrast: true,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "phone-dark", f);
        await page.setColorScheme("light");
      }

      // 200% text scaling at desktop width
      if (profiles.has("text-200")) {
        checked.push("text-200");
        await page.setViewport({ width: 1280, height: 800, mobile: false });
        await page.evaluate(`(() => {
          document.documentElement.dataset.weltPrevFontSize = document.documentElement.style.fontSize;
          document.documentElement.style.fontSize = "200%";
        })()`);
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 1280,
          dark: false,
          checkLayout: true,
          checkA11y: false,
          checkContrast: false,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "text-200", f);
        await page.evaluate(`(() => {
          document.documentElement.style.fontSize = document.documentElement.dataset.weltPrevFontSize || "";
          delete document.documentElement.dataset.weltPrevFontSize;
        })()`);
      }

      // Right-to-left (RTL)
      if (profiles.has("rtl")) {
        checked.push("rtl");
        await page.setViewport({ width: 1280, height: 800, mobile: false });
        await page.evaluate(`(() => {
          document.documentElement.dataset.weltPrevDir = document.documentElement.getAttribute("dir") || "";
          document.documentElement.setAttribute("dir", "rtl");
        })()`);
        await waitRaf(page, 2);
        const audit = await runDomAudit(page, {
          viewportWidth: 1280,
          dark: false,
          checkLayout: true,
          checkA11y: false,
          checkContrast: false,
          checkBroken: false,
        });
        for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "rtl", f);
        await page.evaluate(`(() => {
          const prev = document.documentElement.dataset.weltPrevDir;
          if (prev) document.documentElement.setAttribute("dir", prev);
          else document.documentElement.removeAttribute("dir");
          delete document.documentElement.dataset.weltPrevDir;
        })()`);
      }
    } finally {
      await page.close();
    }
  }

  // --- Phase B: Slow network (separate clean context with throttling + CLS measurement) ---
  if (profiles.has("slow-network")) {
    checked.push("slow-network");
    const slowPage = await browser.openPage({
      width: 1280,
      height: 800,
      colorScheme: "light",
      javaScriptEnabled: true,
    });
    try {
      await slowPage.cdp("Page.addScriptToEvaluateOnNewDocument", { source: CLS_INIT_SCRIPT });
      if (isDevServer) {
        // Vite dev serves unminified React (~1.2 MB) across many ESM requests; throttle latency & bandwidth
        // enough to expose CLS/broken assets without timing out unbundled dev module waterfalls.
        await slowPage.cdp("Network.emulateNetworkConditions", {
          offline: false,
          latency: 250,
          downloadThroughput: 250_000,
          uploadThroughput: 125_000,
        });
      } else {
        await slowPage.setNetworkThrottling("slow-3g");
      }
      await slowPage.goto(targetUrl, { timeoutMs: 45_000 });
      await waitForAuditReady(slowPage, true, 120);
      const audit = await runDomAudit(slowPage, {
        viewportWidth: 1280,
        dark: false,
        checkLayout: false,
        checkA11y: false,
        checkContrast: false,
        checkBroken: true,
      });
      maxCls = Math.max(maxCls, audit.cls);
      for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "slow-network", f);
      if (audit.cls > 0.1 || audit.maxShiftPx >= 40) {
        addFinding(buckets, absRoot, routeTarget, "slow-network", {
          rule: "shift",
          severity: "error",
          element: audit.clsElement?.selector ?? "document",
          hint: audit.clsElement ?? { tag: "document", selector: "document" },
          message:
            audit.cls > 0.1
              ? `Layout shifted on slow network (CLS ${audit.cls.toFixed(3)} > 0.100).`
              : `Content shifted by ${audit.maxShiftPx} px on slow network (CLS ${audit.cls.toFixed(3)}).`,
          fix: "Reserve explicit width/height or aspect-ratio for images and async content so the layout stays stable while loading.",
        });
      }
      collectRuntimeErrors(slowPage, "slow-network", audit.hasFaviconLink, targetUrl);
    } finally {
      await slowPage.close();
    }
  }

  // --- Phase C: JavaScript off ---
  if (profiles.has("js-off")) {
    checked.push("js-off");
    const noJsPage = await browser.openPage({
      width: 1280,
      height: 800,
      colorScheme: "light",
      javaScriptEnabled: false,
    });
    try {
      await noJsPage.goto(targetUrl, { timeoutMs: 15_000 });
      // Runtime.evaluate still works in CDP even when page script execution is disabled!
      const audit = await runDomAudit(noJsPage, {
        viewportWidth: 1280,
        dark: false,
        checkLayout: true,
        checkA11y: true,
        checkContrast: false,
        checkBroken: true,
      });
      for (const f of audit.findings) addFinding(buckets, absRoot, routeTarget, "js-off", f);
      if (audit.bodyTextLength === 0 && jsOnTextLength > 0) {
        addFinding(buckets, absRoot, routeTarget, "js-off", {
          rule: "broken",
          severity: "error",
          element: "body",
          hint: { tag: "body", selector: "body" },
          message: "Page renders blank when JavaScript is disabled.",
          fix: "Server-render initial content (+server or +static) instead of relying solely on client-side rendering.",
        });
      }
      collectRuntimeErrors(noJsPage, "js-off", audit.hasFaviconLink, targetUrl);
    } finally {
      await noJsPage.close();
    }
  }

  let routeFindings = 0;
  for (const b of buckets.values()) {
    if (b.route === routeTarget.path) routeFindings++;
  }

  return {
    route: routeTarget.path,
    file: routeTarget.candidateFiles[0] ?? routeTarget.path,
    profilesChecked: checked,
    findingCount: routeFindings,
    cls: maxCls,
  };
}

/**
 * Runs `welt verify`: opens every route across phone/tablet/desktop widths, light & dark,
 * 200% text, RTL, slow network, and JavaScript off, returning actionable findings with file & line.
 */
export async function verifyProject(options: VerifyOptions = {}): Promise<VerifyResult> {
  const t0 = performance.now();
  const absRoot = resolve(options.root ?? process.cwd());
  const profiles = new Set<VerifyProfileName>(options.profiles ?? ALL_VERIFY_PROFILES);

  let baseUrl = options.url?.replace(/\/+$/, "");
  let prodServer: RunningProdServer | null = null;
  let devServer: RunningDevServer | null = null;
  let ephemeralServer: { readonly url: string; close(): Promise<void> } | null = null;

  const routeTargets = await discoverRoutesToVerify(absRoot, options);

  if (!baseUrl) {
    if (options.handler) {
      ephemeralServer = await startHandlerServer(options.handler);
      baseUrl = ephemeralServer.url;
    } else if (existsSync(join(absRoot, "dist", "manifest.json"))) {
      const cfg = await loadWeltConfig(absRoot);
      prodServer = await startBuiltServer(cfg, { host: "127.0.0.1", port: 0 });
      baseUrl = prodServer.url;
    } else {
      const cfg = await loadWeltConfig(absRoot);
      devServer = await startDevServer(cfg, { host: "127.0.0.1", port: 0 });
      baseUrl = devServer.url;
    }
  }

  const browser = await launchCdpBrowser();
  const buckets = new Map<string, DedupBucket>();
  const routeSummaries: VerifyRouteSummary[] = [];

  try {
    for (const rt of routeTargets) {
      const summary = await verifySingleRoute(
        browser,
        baseUrl,
        absRoot,
        rt,
        profiles,
        buckets,
        devServer !== null,
      );
      routeSummaries.push(summary);
    }
  } finally {
    await browser.close().catch(() => {});
    if (prodServer) await prodServer.close().catch(() => {});
    if (devServer) await devServer.close().catch(() => {});
    if (ephemeralServer) await ephemeralServer.close().catch(() => {});
  }

  const findings: VerifyFinding[] = [...buckets.values()].map((b) => ({
    code: b.code,
    rule: b.rule,
    severity: b.severity,
    route: b.route,
    profiles: [...b.profiles],
    element: b.element,
    file: b.file,
    line: b.line,
    message: b.message,
    fix: b.fix,
  }));

  return {
    ok: findings.filter((f) => f.severity === "error").length === 0,
    root: absRoot,
    url: baseUrl,
    routes: routeSummaries,
    findings,
    durationMs: Math.round(performance.now() - t0),
  };
}
