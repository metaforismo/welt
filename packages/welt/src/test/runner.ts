import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
  type FSWatcher,
} from "node:fs";
import { cpus } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { transformWithOxc } from "vite";
import { loadWeltConfig } from "../config.js";
import { startBuiltServer, type RunningProdServer } from "../deploy/node.js";
import { readLiveDevDoor } from "../drive/dev-door.js";
import { startDevServer, type RunningDevServer } from "../vite/dev.js";
import { launchCdpBrowser, type CdpBrowser } from "./cdp.js";
import { WeltTestFailure, type WeltTestFailureDetails } from "./errors.js";
import { createPhoneTest, type PhoneTestOptions } from "./phone-driver.js";
import type { TestTarget, UnifiedTestContext } from "./types.js";
import { createWebTest, type WebTestOptions } from "./web-driver.js";

export interface RegisteredWeltTest {
  readonly name: string;
  readonly targets?: readonly TestTarget[];
  readonly timeoutMs?: number;
  readonly fn: (ctx: UnifiedTestContext) => Promise<void> | void;
  readonly file?: string;
}

export interface WeltTestCaseResult {
  readonly name: string;
  readonly file: string;
  readonly target: TestTarget | "node";
  readonly status: "passed" | "failed" | "skipped";
  readonly durationMs: number;
  readonly error?: {
    readonly code: string;
    readonly message: string;
    readonly file?: string | null;
    readonly line?: number | null;
    readonly closestMatch?: string | null;
    readonly route?: string;
  };
}

export interface WeltTestRunResult {
  readonly ok: boolean;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly durationMs: number;
  readonly tests: readonly WeltTestCaseResult[];
}

export interface RunWeltTestsOptions {
  readonly root: string;
  readonly files?: readonly string[];
  readonly target?: TestTarget | "all";
  readonly url?: string;
  readonly workers?: number;
  readonly filter?: string;
  readonly watch?: boolean;
  readonly json?: boolean;
  readonly junit?: string | boolean;
  readonly onWatchRun?: (result: WeltTestRunResult) => void;
}

// Global registry used when `welt test` imports declarative test files.
interface ActiveSuiteState {
  tests: RegisteredWeltTest[];
  currentFile: string;
  phoneOptions: PhoneTestOptions | null;
  webOptions: Partial<WebTestOptions> | null;
}

const SUITE_KEY = "__WELT_ACTIVE_TEST_SUITE__";

function getActiveSuite(): ActiveSuiteState {
  const g = globalThis as Record<string, unknown>;
  if (!g[SUITE_KEY]) {
    g[SUITE_KEY] = {
      tests: [],
      currentFile: "",
      phoneOptions: null,
      webOptions: null,
    } satisfies ActiveSuiteState;
  }
  return g[SUITE_KEY] as ActiveSuiteState;
}

export function resetRegisteredTests(): void {
  const s = getActiveSuite();
  s.tests = [];
  s.phoneOptions = null;
  s.webOptions = null;
}

export function configurePhoneTest(opts: PhoneTestOptions): void {
  getActiveSuite().phoneOptions = opts;
}

export function configureWebTest(opts: Partial<WebTestOptions>): void {
  getActiveSuite().webOptions = opts;
}

export interface TestFnOptions {
  readonly targets?: readonly TestTarget[];
  readonly timeoutMs?: number;
}

/**
 * Registers a unified Welt test runnable on web (CDP) and/or phone (simulator).
 */
export function weltTest(
  name: string,
  fnOrOpts: ((ctx: UnifiedTestContext) => Promise<void> | void) | TestFnOptions,
  maybeFn?: (ctx: UnifiedTestContext) => Promise<void> | void,
): void {
  const suite = getActiveSuite();
  const opts = typeof fnOrOpts === "function" ? {} : fnOrOpts;
  const fn = typeof fnOrOpts === "function" ? fnOrOpts : maybeFn;
  if (typeof fn !== "function") {
    throw new Error(`weltTest("${name}") requires a test function.`);
  }
  suite.tests.push({
    name,
    targets: opts.targets,
    timeoutMs: opts.timeoutMs,
    fn,
    file: suite.currentFile,
  });
}

const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|mts|mjs|js)$/;

export function discoverTestFiles(root: string, inputs: readonly string[]): string[] {
  const absRoot = resolve(root);
  const targets = inputs.length > 0 ? inputs : ["test"];
  const found: string[] = [];

  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (TEST_FILE_RE.test(entry.name)) found.push(full);
    }
  };

  for (const t of targets) {
    const abs = resolve(absRoot, t);
    if (!existsSync(abs)) continue;
    const st = statSync(abs);
    if (st.isFile()) found.push(abs);
    else if (st.isDirectory()) walk(abs);
  }

  return [...new Set(found)].sort();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Formats a WeltTestRunResult as a JUnit XML report.
 */
export function formatJunitXml(result: WeltTestRunResult): string {
  const totalSec = (result.durationMs / 1000).toFixed(3);
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuites name="welt" tests="${result.tests.length}" failures="${result.failed}" skipped="${result.skipped}" time="${totalSec}">`,
    `  <testsuite name="welt" tests="${result.tests.length}" failures="${result.failed}" skipped="${result.skipped}" time="${totalSec}">`,
  ];

  for (const tc of result.tests) {
    const sec = (tc.durationMs / 1000).toFixed(3);
    const cls = escapeXml(`${tc.file}#${tc.target}`);
    const name = escapeXml(tc.name);
    if (tc.status === "passed") {
      lines.push(`    <testcase classname="${cls}" name="${name}" time="${sec}" />`);
    } else if (tc.status === "skipped") {
      lines.push(`    <testcase classname="${cls}" name="${name}" time="${sec}"><skipped /></testcase>`);
    } else {
      const code = escapeXml(tc.error?.code ?? "WELT_ERR_TEST_FAILED");
      const msg = escapeXml((tc.error?.message ?? "Test failed").split("\n")[0] ?? "Test failed");
      const body = escapeXml(tc.error?.message ?? "Test failed");
      lines.push(
        `    <testcase classname="${cls}" name="${name}" time="${sec}"><failure type="${code}" message="${msg}">${body}</failure></testcase>`,
      );
    }
  }

  lines.push(`  </testsuite>`, `</testsuites>`);
  return lines.join("\n") + "\n";
}

function isDeclarativeWeltTestFile(source: string): boolean {
  if (/from\s+["']node:test["']/.test(source)) return false;
  const importsWeltTest =
    /from\s+["'](?:welt\/test|[^"']*\/test\/index\.[cm]?js)["']/.test(source);
  if (!importsWeltTest) return false;
  return (
    /\bweltTest\s*\(/.test(source) ||
    /\bimport\s+\{[^}]*\btest\b[^}]*\}\s+from\s+["']/.test(source)
  );
}

async function prepareImportableFile(absFile: string, cacheDir: string): Promise<string> {
  if (!/\.(ts|tsx|mts)$/.test(absFile)) {
    return absFile;
  }
  const src = readFileSync(absFile, "utf8");
  const hash = createHash("sha1").update(absFile).update(src).digest("hex").slice(0, 12);
  const lang = absFile.endsWith(".tsx") ? "tsx" : "ts";
  const transformed = await transformWithOxc(src, absFile, {
    lang,
    jsx: { runtime: "automatic", development: false },
  });
  mkdirSync(cacheDir, { recursive: true });
  const outFile = join(cacheDir, `${hash}.mjs`);
  writeFileSync(outFile, transformed.code, "utf8");
  return outFile;
}

function runNodeTestFile(
  absFile: string,
  relFile: string,
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<WeltTestCaseResult[]> {
  return new Promise((resolveDone) => {
    const start = performance.now();
    const child = spawn(process.execPath, ["--test", absFile], {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.once("exit", (code) => {
      const durationMs = Math.round(performance.now() - start);
      const ok = code === 0;
      if (ok) {
        resolveDone([
          {
            name: relFile,
            file: relFile,
            target: "node",
            status: "passed",
            durationMs,
          },
        ]);
      } else {
        resolveDone([
          {
            name: relFile,
            file: relFile,
            target: "node",
            status: "failed",
            durationMs,
            error: {
              code: "WELT_ERR_TEST_FAILED",
              message: (stderr || stdout || `Exited with status ${code}`).trim().slice(0, 2000),
            },
          },
        ]);
      }
    });
  });
}

async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIdx = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));

  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= items.length) return;
        results[idx] = await worker(items[idx]!);
      }
    }),
  );
  return results;
}

interface SharedRuntime {
  browser: CdpBrowser | null;
  server: RunningProdServer | RunningDevServer | null;
  baseUrl: string | null;
}

async function ensureSharedRuntime(
  root: string,
  needsBrowser: boolean,
  explicitUrl: string | undefined,
  runtime: SharedRuntime,
): Promise<void> {
  if (explicitUrl && !runtime.baseUrl) {
    runtime.baseUrl = explicitUrl;
  } else if (!runtime.baseUrl) {
    const liveDev = readLiveDevDoor(root);
    if (liveDev) {
      runtime.baseUrl = liveDev.url;
    } else if (existsSync(join(root, "dist", "manifest.json"))) {
      const cfg = await loadWeltConfig(root);
      runtime.server = await startBuiltServer(cfg, { host: "127.0.0.1", port: 0 });
      runtime.baseUrl = runtime.server.url;
    } else if (existsSync(join(root, "app")) || existsSync(join(root, "routes.ts"))) {
      const cfg = await loadWeltConfig(root);
      runtime.server = await startDevServer(cfg, { host: "127.0.0.1", port: 0 });
      runtime.baseUrl = runtime.server.url;
    }
  }

  if (needsBrowser && !runtime.browser) {
    runtime.browser = await launchCdpBrowser();
  }
}

async function executeOnce(
  options: RunWeltTestsOptions,
  runtime: SharedRuntime,
): Promise<WeltTestRunResult> {
  const t0 = performance.now();
  const absRoot = resolve(options.root);
  const files = discoverTestFiles(absRoot, options.files ?? []);
  const cacheDir = join(absRoot, ".welt", "test-cache");
  const requestedTarget = options.target ?? "web";
  const concurrency = Math.max(1, options.workers ?? Math.min(4, cpus().length || 2));

  const declarativeFiles: string[] = [];
  const nodeTestFiles: string[] = [];

  for (const f of files) {
    const src = readFileSync(f, "utf8");
    if (isDeclarativeWeltTestFile(src)) declarativeFiles.push(f);
    else nodeTestFiles.push(f);
  }

  const wantsWeb = requestedTarget === "web" || requestedTarget === "all";
  const needsBrowser =
    (declarativeFiles.length > 0 && wantsWeb) ||
    nodeTestFiles.some((f) => /createWebTest|createWeltTest/.test(readFileSync(f, "utf8")));

  await ensureSharedRuntime(absRoot, needsBrowser, options.url, runtime);

  const allResults: WeltTestCaseResult[] = [];
  const runNonce = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. Run declarative Welt unified tests (sharing ONE browser, fresh BrowserContext per test).
  if (declarativeFiles.length > 0) {
    const loadedSuites: Array<{
      readonly relFile: string;
      readonly tests: readonly RegisteredWeltTest[];
      readonly phoneOptions: PhoneTestOptions | null;
      readonly webOptions: Partial<WebTestOptions> | null;
    }> = [];

    for (const absFile of declarativeFiles) {
      const relFile = relative(absRoot, absFile).replace(/\\/g, "/");
      resetRegisteredTests();
      const active = getActiveSuite();
      active.currentFile = relFile;
      const importable = await prepareImportableFile(absFile, cacheDir);
      await import(`${pathToFileURL(importable).href}?r=${runNonce}`);
      loadedSuites.push({
        relFile,
        tests: [...active.tests],
        phoneOptions: active.phoneOptions,
        webOptions: active.webOptions,
      });
    }

    interface PlannedJob {
      readonly relFile: string;
      readonly testCase: RegisteredWeltTest;
      readonly target: TestTarget;
      readonly phoneOptions: PhoneTestOptions | null;
      readonly webOptions: Partial<WebTestOptions> | null;
    }

    const jobs: PlannedJob[] = [];
    for (const s of loadedSuites) {
      for (const tc of s.tests) {
        if (options.filter && !tc.name.toLowerCase().includes(options.filter.toLowerCase())) {
          allResults.push({
            name: tc.name,
            file: s.relFile,
            target: requestedTarget === "phone" ? "phone" : "web",
            status: "skipped",
            durationMs: 0,
          });
          continue;
        }
        const allowedTargets: readonly TestTarget[] =
          requestedTarget === "all"
            ? tc.targets ?? (s.phoneOptions ? ["web", "phone"] : ["web"])
            : [requestedTarget];
        for (const t of allowedTargets) {
          if (tc.targets && !tc.targets.includes(t)) continue;
          jobs.push({
            relFile: s.relFile,
            testCase: tc,
            target: t,
            phoneOptions: s.phoneOptions,
            webOptions: s.webOptions,
          });
        }
      }
    }

    const jobResults = await runPool(jobs, concurrency, async (job): Promise<WeltTestCaseResult> => {
      const started = performance.now();
      let ctx: UnifiedTestContext | null = null;
      try {
        if (job.target === "web") {
          const url = job.webOptions?.url ?? runtime.baseUrl ?? undefined;
          ctx = await createWebTest({
            ...job.webOptions,
            url,
            browser: runtime.browser ?? undefined,
            defaultTimeoutMs: job.testCase.timeoutMs ?? job.webOptions?.defaultTimeoutMs,
          });
        } else {
          if (!job.phoneOptions) {
            throw new Error(
              `[WELT_ERR_TEST_CONFIG] Phone target requested for "${job.testCase.name}", but configurePhoneTest({ render }) was not called in ${job.relFile}.`,
            );
          }
          ctx = await createPhoneTest({
            ...job.phoneOptions,
            defaultTimeoutMs: job.testCase.timeoutMs ?? job.phoneOptions.defaultTimeoutMs,
          });
        }

        await job.testCase.fn(ctx);
        return {
          name: job.testCase.name,
          file: job.relFile,
          target: job.target,
          status: "passed",
          durationMs: Math.round(performance.now() - started),
        };
      } catch (err) {
        const durationMs = Math.round(performance.now() - started);
        if (err instanceof WeltTestFailure) {
          const d: WeltTestFailureDetails = err.details;
          return {
            name: job.testCase.name,
            file: job.relFile,
            target: job.target,
            status: "failed",
            durationMs,
            error: {
              code: d.code,
              message: err.message,
              file: d.file,
              line: d.line,
              closestMatch: d.closestMatch,
              route: d.route,
            },
          };
        }
        return {
          name: job.testCase.name,
          file: job.relFile,
          target: job.target,
          status: "failed",
          durationMs,
          error: {
            code: "WELT_ERR_TEST_FAILED",
            message: err instanceof Error ? err.message : String(err),
          },
        };
      } finally {
        if (ctx) {
          await ctx.close().catch(() => {});
        }
      }
    });

    allResults.push(...jobResults);
  }

  // 2. Run standard `node:test` files in parallel, sharing our single browser via WELT_CDP_WS_URL.
  if (nodeTestFiles.length > 0) {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...(runtime.browser ? { WELT_CDP_WS_URL: runtime.browser.wsUrl } : {}),
      ...(runtime.baseUrl ? { WELT_TEST_URL: runtime.baseUrl } : {}),
    };

    const nested = await runPool(nodeTestFiles, concurrency, async (absFile) => {
      const relFile = relative(absRoot, absFile).replace(/\\/g, "/");
      const runnable = await prepareImportableFile(absFile, cacheDir);
      return runNodeTestFile(runnable, relFile, absRoot, childEnv);
    });
    for (const group of nested) allResults.push(...group);
  }

  if (existsSync(cacheDir)) {
    rmSync(cacheDir, { recursive: true, force: true });
  }

  const passed = allResults.filter((r) => r.status === "passed").length;
  const failed = allResults.filter((r) => r.status === "failed").length;
  const skipped = allResults.filter((r) => r.status === "skipped").length;
  const durationMs = Math.round(performance.now() - t0);

  return {
    ok: failed === 0,
    passed,
    failed,
    skipped,
    durationMs,
    tests: allResults,
  };
}

export async function runWeltTests(options: RunWeltTestsOptions): Promise<WeltTestRunResult> {
  const runtime: SharedRuntime = {
    browser: null,
    server: null,
    baseUrl: null,
  };

  try {
    const first = await executeOnce(options, runtime);
    if (!options.watch) {
      return first;
    }

    options.onWatchRun?.(first);

    const absRoot = resolve(options.root);
    const watchers: FSWatcher[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;

    const trigger = (): void => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (running) return;
        running = true;
        void executeOnce(options, runtime)
          .then((res) => options.onWatchRun?.(res))
          .finally(() => {
            running = false;
          });
      }, 100);
    };

    for (const dirName of ["app", "test", "src"]) {
      const dir = join(absRoot, dirName);
      if (existsSync(dir)) {
        try {
          watchers.push(watch(dir, { recursive: true }, trigger));
        } catch {
          // ignore unsupported recursive watch
        }
      }
    }

    await new Promise<void>((resolveStop) => {
      const stop = (): void => {
        if (timer) clearTimeout(timer);
        for (const w of watchers) w.close();
        resolveStop();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });

    return first;
  } finally {
    if (runtime.browser) {
      await runtime.browser.close().catch(() => {});
    }
    if (runtime.server) {
      await runtime.server.close().catch(() => {});
    }
  }
}
