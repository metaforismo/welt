import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactNode } from "react";
import type { ReconcilerFactory } from "../native/reconciler-types.js";
import {
  createSimulatorSession,
  type SimulatorDeviceSpec,
  type SimulatorHardwareState,
  type SimulatorPainter,
  type SimulatorScreenDescription,
  type SimulatorSession,
} from "../native/simulator.js";
import { createRouterStore, type RouterStore } from "../router/core/store.js";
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

export interface PhoneTestOptions {
  /** Root React element or render function receiving the current path and RouterStore. */
  readonly render: ReactNode | ((path: string, router: RouterStore) => ReactNode);
  readonly initialPath?: string;
  readonly router?: RouterStore;
  readonly wasmPath?: string;
  readonly wasmBytes?: Uint8Array;
  readonly reconcilerFactory?: ReconcilerFactory;
  readonly painter?: SimulatorPainter;
  readonly device?: Partial<SimulatorDeviceSpec>;
  readonly hardware?: Partial<SimulatorHardwareState>;
  readonly initialTimeMs?: number;
  readonly defaultTimeoutMs?: number;
}

const hereDir = dirname(fileURLToPath(import.meta.url));
let cachedWasmBytes: Uint8Array | null = null;
let cachedReconciler: ReconcilerFactory | null = null;

/**
 * Locates `crates/layout/dist/welt_layout.wasm` without requiring manual path config.
 */
export function resolveLayoutWasmPath(explicit?: string): string {
  if (explicit && existsSync(explicit)) return resolve(explicit);
  if (process.env.WELT_LAYOUT_WASM && existsSync(process.env.WELT_LAYOUT_WASM)) {
    return resolve(process.env.WELT_LAYOUT_WASM);
  }

  const starts = [process.cwd(), hereDir];
  for (const start of starts) {
    let cur = resolve(start);
    for (let depth = 0; depth < 8; depth++) {
      const candidates = [
        join(cur, "crates", "layout", "dist", "welt_layout.wasm"),
        join(cur, "dist", "welt_layout.wasm"),
      ];
      for (const c of candidates) {
        if (existsSync(c)) return c;
      }
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }

  throw new Error(
    "[WELT_ERR_TEST_WASM] Could not locate welt_layout.wasm. Run `npm run build:layout` or set WELT_LAYOUT_WASM.",
  );
}

async function loadReconcilerFactory(explicit?: ReconcilerFactory): Promise<ReconcilerFactory> {
  if (explicit) return explicit;
  if (cachedReconciler) return cachedReconciler;
  try {
    const reconcilerSpec: string = "react-reconciler";
    const mod = (await import(reconcilerSpec)) as { default?: unknown };
    const fn = (mod.default ?? mod) as ReconcilerFactory;
    if (typeof fn !== "function") {
      throw new Error("react-reconciler did not export a callable factory.");
    }
    cachedReconciler = fn;
    return fn;
  } catch (err) {
    throw new Error(
      `[WELT_ERR_TEST_RECONCILER] Could not load react-reconciler (${err instanceof Error ? err.message : String(err)}). Install react-reconciler or run npm install.`,
    );
  }
}

function loadWasmBytes(explicit?: Uint8Array, wasmPath?: string): Uint8Array {
  if (explicit) return explicit;
  if (!wasmPath && cachedWasmBytes) return cachedWasmBytes;
  const resolved = resolveLayoutWasmPath(wasmPath);
  const bytes = new Uint8Array(readFileSync(resolved));
  if (!wasmPath) cachedWasmBytes = bytes;
  return bytes;
}

function toSnapshot(desc: SimulatorScreenDescription, currentPath: string): TestScreenSnapshot {
  const elements: ScreenElementSummary[] = desc.elements.map((e) => ({
    role: e.role || e.kind.toLowerCase(),
    label: e.label,
    ...(e.value !== null && e.value !== "" ? { value: e.value } : {}),
    ...(e.testID ? { testId: e.testID } : {}),
    rect: e.frame,
  }));
  const textSnippet = desc.elements
    .map((e) => [e.label, e.value].filter(Boolean).join(" "))
    .filter(Boolean)
    .join(" ")
    .slice(0, 500);
  return {
    target: "phone",
    url: currentPath,
    title: desc.title ?? "",
    elements,
    textSnippet,
  };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolveTick) => setImmediate(resolveTick));
}

async function waitCondition(
  check: () => boolean,
  timeoutMs: number,
): Promise<boolean> {
  if (check()) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await flushMicrotasks();
    if (check()) return true;
  }
  return false;
}

export async function createPhoneTest(options: PhoneTestOptions): Promise<UnifiedTestContext> {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 2_000;
  const initialPath = options.initialPath ?? "/";
  const router =
    options.router ??
    createRouterStore({
      initialUrl: initialPath,
    });

  const reconcilerFactory = await loadReconcilerFactory(options.reconcilerFactory);
  const wasmBytes = loadWasmBytes(options.wasmBytes, options.wasmPath);

  const renderForPath = (path: string): ReactNode =>
    typeof options.render === "function" ? options.render(path, router) : options.render;

  let currentPath = initialPath;
  const session: SimulatorSession = await createSimulatorSession(renderForPath(currentPath), {
    wasmBytes,
    reconcilerFactory,
    painter: options.painter,
    device: options.device,
    hardware: options.hardware,
  });

  const unsubscribeRouter = router.subscribe((state) => {
    const activeStack =
      state.kind === "tabs"
        ? state.tabs[state.activeTab]?.stack ?? state.stack
        : state.stack;
    const top =
      state.sheets.length > 0
        ? state.sheets[state.sheets.length - 1]
        : activeStack[activeStack.length - 1];
    if (top && top.pathname !== currentPath) {
      currentPath = top.pathname;
      if (typeof options.render === "function") {
        session.update(renderForPath(currentPath));
      }
    }
  });

  // Controllable clock
  const realDateNow = Date.now;
  let clockInstalled = options.initialTimeMs !== undefined;
  let clockMs = options.initialTimeMs ?? realDateNow();
  if (clockInstalled) {
    Date.now = () => clockMs;
  }
  const clock: UnifiedClock = {
    now: () => (clockInstalled ? clockMs : realDateNow()),
    set(epochMs: number) {
      clockMs = epochMs;
      if (!clockInstalled) {
        clockInstalled = true;
        Date.now = () => clockMs;
      }
    },
    advance(deltaMs: number) {
      clock.set(clock.now() + deltaMs);
    },
    restore() {
      clockInstalled = false;
      Date.now = realDateNow;
    },
  };

  // Controllable network
  const realFetch = globalThis.fetch;
  const rules: UnifiedNetworkIntercept[] = [];
  const recorded: UnifiedRecordedRequest[] = [];
  let offlineMode = false;
  let fetchPatched = false;

  const ensureFetchPatched = (): void => {
    if (fetchPatched) return;
    fetchPatched = true;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const req = input instanceof Request ? input : new Request(input, init);
      if (offlineMode) {
        recorded.push({ url: req.url, method: req.method, failed: true });
        throw new TypeError("Network request failed (offline).");
      }
      for (let i = rules.length - 1; i >= 0; i--) {
        const rule = rules[i]!;
        const matched =
          typeof rule.matcher === "string"
            ? req.url.includes(rule.matcher)
            : rule.matcher instanceof RegExp
              ? rule.matcher.test(req.url)
              : rule.matcher(req.url, init);
        if (matched) {
          const res = await rule.responder(req);
          recorded.push({ url: req.url, method: req.method, status: res.status });
          return res;
        }
      }
      const res = await realFetch(input, init);
      recorded.push({ url: req.url, method: req.method, status: res.status });
      return res;
    }) as typeof fetch;
  };

  const network: UnifiedNetwork = {
    intercept(matcher, responder) {
      ensureFetchPatched();
      rules.push({ matcher, responder });
    },
    offline(enabled: boolean) {
      ensureFetchPatched();
      offlineMode = enabled;
    },
    clear() {
      rules.length = 0;
      recorded.length = 0;
    },
    get requests() {
      return recorded;
    },
    restore() {
      offlineMode = false;
      rules.length = 0;
      if (fetchPatched) {
        globalThis.fetch = realFetch;
        fetchPatched = false;
      }
    },
  };

  // Controllable permissions
  const perms = new Map<string, PermissionState>();
  const permissions: UnifiedPermissions = {
    grant(name: string) {
      perms.set(name.toLowerCase(), "granted");
    },
    deny(name: string) {
      perms.set(name.toLowerCase(), "denied");
    },
    reset(name?: string) {
      if (name) perms.delete(name.toLowerCase());
      else perms.clear();
    },
    status(name: string): PermissionState {
      return perms.get(name.toLowerCase()) ?? "prompt";
    },
  };

  const screen: UnifiedScreen = {
    async open(path: string, _opts: OpenOptions = {}) {
      currentPath = path;
      router.navigate(path);
      if (typeof options.render === "function") {
        session.update(renderForPath(path));
      }
      await flushMicrotasks();
    },

    async tap(target, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

      if (typeof target !== "string") {
        const res = session.tap(target);
        if (!res.ok) {
          throw new WeltTestFailure(
            "WELT_ERR_TEST_NOT_FOUND",
            `No interactive element at (${target.x}, ${target.y}).`,
            "tap",
            `${target.x},${target.y}`,
            toSnapshot(session.describe(), currentPath),
            callerStack,
          );
        }
        await flushMicrotasks();
        return;
      }

      const ok = await waitCondition(() => {
        const res = session.tap(target);
        if (res.ok) return true;
        // Case-insensitive match fallback against describe() elements.
        const desc = session.describe();
        const low = target.trim().toLowerCase();
        const match = desc.elements.find(
          (e) =>
            e.interactive &&
            (e.testID.toLowerCase() === low || e.label.toLowerCase() === low),
        );
        if (match) {
          const retry = session.tap(match.testID || match.label);
          if (retry.ok) return true;
        }
        return false;
      }, timeoutMs);

      if (!ok) {
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not find "${target}" to tap.`,
          "tap",
          target,
          toSnapshot(session.describe(), currentPath),
          callerStack,
        );
      }
      await flushMicrotasks();
    },

    async type(field: string, value: string, opts: TypeOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

      const ok = await waitCondition(() => {
        const res = session.type(value, field);
        if (res.ok) return true;
        const desc = session.describe();
        const low = field.trim().toLowerCase();
        const match = desc.elements.find(
          (e) =>
            (e.kind === "TextField" || e.kind === "TextArea") &&
            (e.testID.toLowerCase() === low || e.label.toLowerCase() === low),
        );
        if (match) {
          return session.type(value, match.testID || match.label).ok;
        }
        return false;
      }, timeoutMs);

      if (!ok) {
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not find input "${field}" to type into.`,
          "type",
          field,
          toSnapshot(session.describe(), currentPath),
          callerStack,
        );
      }
      await flushMicrotasks();
    },

    async choose(fieldOrOption: string, option?: string, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;

      const target = option ?? fieldOrOption;
      const ok = await waitCondition(() => {
        const desc = session.describe();
        const lowField = fieldOrOption.trim().toLowerCase();
        const lowTarget = target.trim().toLowerCase();

        // Try matching a Switch/Picker by fieldOrOption first, or option label directly.
        const control =
          desc.elements.find(
            (e) =>
              e.testID === fieldOrOption ||
              e.label === fieldOrOption ||
              e.testID.toLowerCase() === lowField ||
              e.label.toLowerCase() === lowField,
          ) ??
          desc.elements.find(
            (e) =>
              e.label.toLowerCase() === lowTarget ||
              e.testID.toLowerCase() === lowTarget ||
              e.label.toLowerCase().includes(lowTarget),
          );

        if (!control) return false;
        if (control.kind === "Switch" || control.kind === "Button" || control.kind === "Pressable") {
          return session.tap(control.testID || control.label).ok;
        }
        // For Picker / DatePicker / other selectable controls, tap target option or control.
        if (option !== undefined) {
          const directOpt = session.tap(option);
          if (directOpt.ok) return true;
        }
        return session.tap(control.testID || control.label).ok;
      }, timeoutMs);

      if (!ok) {
        const targetDesc = option !== undefined ? `${fieldOrOption} -> ${option}` : fieldOrOption;
        throw new WeltTestFailure(
          "WELT_ERR_TEST_NOT_FOUND",
          `Could not choose "${targetDesc}".`,
          "choose",
          target,
          toSnapshot(session.describe(), currentPath),
          callerStack,
        );
      }
      await flushMicrotasks();
    },

    async see(expected, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const isRegex = expected instanceof RegExp;

      const ok = await waitCondition(() => {
        const desc = session.describe();
        const hay = [
          desc.title ?? "",
          ...desc.elements.flatMap((e) => [e.label, e.value ?? ""]),
        ].join(" ");
        return isRegex ? expected.test(hay) : hay.includes(expected);
      }, timeoutMs);

      if (!ok) {
        throw new WeltTestFailure(
          "WELT_ERR_TEST_ASSERT",
          `Expected to see ${isRegex ? String(expected) : JSON.stringify(expected)}.`,
          "see",
          isRegex ? expected.source : expected,
          toSnapshot(session.describe(), currentPath),
          callerStack,
        );
      }
    },

    async gone(unexpected, opts: WaitOptions = {}) {
      const callerStack = new Error().stack;
      const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
      const isRegex = unexpected instanceof RegExp;

      const ok = await waitCondition(() => {
        const desc = session.describe();
        const hay = [
          desc.title ?? "",
          ...desc.elements.flatMap((e) => [e.label, e.value ?? ""]),
        ].join(" ");
        return isRegex ? !expectedMatch(unexpected, hay) : !hay.includes(unexpected);
      }, timeoutMs);

      if (!ok) {
        throw new WeltTestFailure(
          "WELT_ERR_TEST_ASSERT",
          `Expected ${isRegex ? String(unexpected) : JSON.stringify(unexpected)} to be gone.`,
          "gone",
          isRegex ? unexpected.source : unexpected,
          toSnapshot(session.describe(), currentPath),
          callerStack,
        );
      }
    },

    async back() {
      const stateBefore = router.getState();
      const stackBefore =
        stateBefore.kind === "tabs"
          ? stateBefore.tabs[stateBefore.activeTab]?.stack ?? stateBefore.stack
          : stateBefore.stack;
      if (stateBefore.sheets.length > 0 || stackBefore.length > 1) {
        router.back();
        await flushMicrotasks();
        return;
      }
      const desc = session.describe();
      const backBtn = desc.elements.find(
        (e) =>
          e.interactive &&
          (e.label.toLowerCase() === "back" || e.testID.toLowerCase().endsWith("back")),
      );
      if (backBtn) {
        session.tap(backBtn.testID || backBtn.label);
        await flushMicrotasks();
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
      session.scroll(opts.y ?? 0, { target: opts.target, deltaX: opts.x ?? 0 });
      await flushMicrotasks();
    },

    async picture(opts: PictureOptions = {}) {
      return session.picture(opts.scale ?? 1);
    },

    async describe() {
      return toSnapshot(session.describe(), currentPath);
    },

    async url() {
      return currentPath;
    },

    async title() {
      return session.describe().title ?? "";
    },
  };

  return {
    target: "phone",
    screen,
    clock,
    network,
    permissions,
    async close() {
      unsubscribeRouter();
      clock.restore();
      network.restore();
      session.destroy();
    },
  };
}

function expectedMatch(re: RegExp, hay: string): boolean {
  return re.test(hay);
}
