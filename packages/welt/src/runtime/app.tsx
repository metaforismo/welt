import React, {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createMatcher } from "../router/core/matcher.js";
import {
  createNavigationState,
  getEffectiveLocation,
  transitionNavigation,
  type NavigationState,
} from "../router/core/navigation.js";
import { splitUrl } from "../router/core/safety.js";
import type { RouteMatch, RouteTree } from "../router/core/types.js";
import { RouteErrorBoundary, SheetDialog } from "./components.js";
import {
  ActionDataContext,
  LoaderDataContext,
  NonceContext,
  OutletContext,
  RouterContext,
  ScreenVisibilityContext,
  type MatchedEntry,
  type NavigateOptions,
  type NavigationSnapshot,
  type PendingSubmission,
  type RouterController,
} from "./context.js";
import {
  createClientDeferredRegistry,
  hydrateDeferredValues,
  type ClientDeferredRegistry,
} from "./deferred.js";
import { applyMetaToDocument, resolveMetaList, type MetaExport } from "./meta.js";

export interface RouteModule {
  /** Allow the phone to keep shareable answers for offline use. */
  readonly phoneCache?: boolean;
  /** Minimum phone data version for this page or layout. */
  readonly phoneData?: number;
  readonly default?: ComponentType<Record<string, unknown>>;
  readonly meta?: MetaExport;
  readonly client?: boolean;
  readonly revalidate?: number;
  readonly tags?: readonly string[];
  readonly sitemap?:
    | false
    | {
        readonly priority?: number;
        readonly changefreq?: string;
        readonly lastmod?: string;
      };
  readonly generateStaticParams?: () =>
    | Promise<ReadonlyArray<Record<string, string>>>
    | ReadonlyArray<Record<string, string>>;
  readonly loader?: (ctx: unknown) => Promise<unknown> | unknown;
  readonly action?: (ctx: unknown) => Promise<unknown> | unknown;
  readonly paramsSchema?: unknown;
  readonly searchSchema?: unknown;
}

export type RouteModuleLoader = () => Promise<RouteModule>;

export interface WeltClientPayload {
  readonly buildId: string;
  readonly pathname: string;
  readonly search: string;
  readonly routeId: string | null;
  readonly loaderData: Readonly<Record<string, unknown>>;
  readonly actionData?: unknown;
  readonly error?: { readonly status: number; readonly message: string };
}

export interface WeltAppProps {
  readonly tree: RouteTree;
  readonly modules: Readonly<Record<string, RouteModule>>;
  readonly lazyModules?: Readonly<Record<string, RouteModuleLoader>>;
  readonly zeroJsRouteIds?: readonly string[];
  readonly initialPayload: WeltClientPayload;
  readonly isServer?: boolean;
  readonly devMode?: boolean;
  readonly nonce?: string;
}

interface ActiveRenderState {
  readonly nav: NavigationState;
  readonly loaderData: Readonly<Record<string, unknown>>;
  readonly actionData: unknown;
  readonly loadedModules: Readonly<Record<string, RouteModule>>;
  readonly backgroundSnapshot?: {
    readonly pathname: string;
    readonly search: string;
    readonly loaderData: Readonly<Record<string, unknown>>;
  };
  readonly error?: { readonly status: number; readonly message: string };
  readonly isNavigating: boolean;
  readonly pendingLocation?: { readonly pathname: string; readonly search: string; readonly hash: string };
  readonly pendingSubmission: PendingSubmission | null;
}

interface SavedFormEntry {
  readonly key: string;
  readonly kind: "value" | "checked";
  readonly value: string | boolean;
}

declare global {
  interface Window {
    __WELT_DATA__?: WeltClientPayload;
    __WELT_DEFER__?: (id: string, ok: boolean, payload: unknown) => void;
    __WELT_DEFER_QUEUE__?: Array<readonly [string, boolean, unknown]>;
  }
}

function mintHistoryKey(): string {
  return `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function captureFormSnapshot(): readonly SavedFormEntry[] {
  if (typeof document === "undefined") return [];
  const entries: SavedFormEntry[] = [];
  const controls = document.querySelectorAll("input, textarea, select");
  let anonIdx = 0;
  for (const el of controls) {
    if (el instanceof HTMLInputElement) {
      const t = (el.type || "text").toLowerCase();
      // Never persist sensitive passwords, hidden tokens, or file inputs in history state.
      if (t === "password" || t === "file" || t === "hidden" || t === "submit" || t === "button") {
        continue;
      }
      if (el.getAttribute("autocomplete") === "off") continue;
      const key = el.id ? `#${el.id}` : el.name ? `name:${el.name}:${t === "radio" ? el.value : anonIdx++}` : `idx:${anonIdx++}`;
      if (t === "checkbox" || t === "radio") {
        entries.push({ key, kind: "checked", value: el.checked });
      } else {
        entries.push({ key, kind: "value", value: el.value });
      }
    } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.getAttribute("autocomplete") === "off") continue;
      const key = el.id ? `#${el.id}` : el.name ? `name:${el.name}:${anonIdx++}` : `idx:${anonIdx++}`;
      entries.push({ key, kind: "value", value: el.value });
    }
  }
  return entries;
}

function restoreFormSnapshot(entries: readonly SavedFormEntry[]): void {
  if (typeof document === "undefined" || entries.length === 0) return;
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const controls = document.querySelectorAll("input, textarea, select");
  let anonIdx = 0;
  for (const el of controls) {
    let key: string | null = null;
    if (el instanceof HTMLInputElement) {
      const t = (el.type || "text").toLowerCase();
      if (t === "password" || t === "file" || t === "hidden" || t === "submit" || t === "button") {
        continue;
      }
      if (el.getAttribute("autocomplete") === "off") continue;
      key = el.id ? `#${el.id}` : el.name ? `name:${el.name}:${t === "radio" ? el.value : anonIdx++}` : `idx:${anonIdx++}`;
    } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.getAttribute("autocomplete") === "off") continue;
      key = el.id ? `#${el.id}` : el.name ? `name:${el.name}:${anonIdx++}` : `idx:${anonIdx++}`;
    }
    if (!key) continue;
    const saved = byKey.get(key);
    if (!saved) continue;

    if (saved.kind === "checked" && el instanceof HTMLInputElement && typeof saved.value === "boolean") {
      if (el.checked !== saved.value) {
        el.checked = saved.value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else if (
      saved.kind === "value" &&
      typeof saved.value === "string" &&
      (el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement)
    ) {
      if (el.value !== saved.value) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
        if (setter) setter.call(el, saved.value);
        else el.value = saved.value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }
}

export function WeltApp({
  tree,
  modules,
  lazyModules,
  zeroJsRouteIds,
  initialPayload,
  isServer = false,
  devMode = false,
  nonce,
}: WeltAppProps): ReactNode {
  const matcher = useMemo(() => createMatcher(tree.routes, tree), [tree]);
  const zeroJsSet = useMemo(() => new Set(zeroJsRouteIds ?? []), [zeroJsRouteIds]);
  const deferredRef = useRef<ClientDeferredRegistry | null>(null);

  // Initialize and synchronously drain any SSR deferred chunks BEFORE first render so React 19 `use()` hydrates without flicker.
  if (!deferredRef.current && !isServer) {
    const reg = createClientDeferredRegistry();
    deferredRef.current = reg;
    if (typeof window !== "undefined") {
      const applyChunk = (id: string, ok: boolean, payload: unknown): void => {
        if (ok) reg.resolve(id, payload);
        else reg.reject(id, typeof payload === "string" ? payload : "Deferred loader error.");
      };
      if (Array.isArray(window.__WELT_DEFER_QUEUE__)) {
        for (const [id, ok, payload] of window.__WELT_DEFER_QUEUE__) {
          applyChunk(id, ok, payload);
        }
        window.__WELT_DEFER_QUEUE__ = [];
      }
      window.__WELT_DEFER__ = applyChunk;
    }
  }

  const initialLoaderData = useMemo(() => {
    if (isServer || !deferredRef.current) return initialPayload.loaderData;
    const hydrated: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(initialPayload.loaderData)) {
      hydrated[k] = hydrateDeferredValues(v, deferredRef.current);
    }
    return hydrated;
  }, [initialPayload.loaderData, isServer]);

  const [renderState, setRenderState] = useState<ActiveRenderState>(() => ({
    nav: createNavigationState({
      initialUrl: initialPayload.pathname + initialPayload.search,
      tree,
    }),
    loaderData: initialLoaderData,
    actionData: initialPayload.actionData,
    loadedModules: { ...modules },
    error: initialPayload.error,
    isNavigating: false,
    pendingSubmission: null,
  }));

  const stateRef = useRef(renderState);
  stateRef.current = renderState;
  const prefetchedRef = useRef<Map<string, Promise<void>>>(new Map());
  const abortRef = useRef<AbortController | null>(null);
  const navSeqRef = useRef(0);
  const buildIdRef = useRef(initialPayload.buildId);

  // Per-history-entry scroll & form state restoration maps.
  const historyKeyRef = useRef<string>("");
  const scrollByKeyRef = useRef<Map<string, { readonly x: number; readonly y: number }>>(new Map());
  const formsByKeyRef = useRef<Map<string, readonly SavedFormEntry[]>>(new Map());

  // Tag initial history entry with a stable weltKey and opt into manual scroll restoration.
  useEffect(() => {
    if (isServer || typeof window === "undefined") return;
    try {
      if ("scrollRestoration" in window.history) {
        window.history.scrollRestoration = "manual";
      }
    } catch {
      // Ignore in restricted environments.
    }
    const existing = (window.history.state as { weltKey?: unknown } | null)?.weltKey;
    const key = typeof existing === "string" && existing ? existing : mintHistoryKey();
    historyKeyRef.current = key;
    if (!existing) {
      window.history.replaceState(
        { ...(typeof window.history.state === "object" && window.history.state ? window.history.state : {}), welt: true, weltKey: key },
        "",
        window.location.pathname + window.location.search + window.location.hash,
      );
    }
  }, [isServer]);

  const snapshotCurrentHistoryEntry = useCallback((): void => {
    if (isServer || typeof window === "undefined") return;
    const key = historyKeyRef.current;
    if (!key) return;
    scrollByKeyRef.current.set(key, { x: window.scrollX, y: window.scrollY });
    formsByKeyRef.current.set(key, captureFormSnapshot());
  }, [isServer]);

  const ensureModulesForMatch = useCallback(
    async (match: RouteMatch | null): Promise<Record<string, RouteModule>> => {
      const next: Record<string, RouteModule> = { ...stateRef.current.loadedModules };
      if (!lazyModules) return next;

      const ids = new Set<string>();
      if (match) {
        ids.add(match.route.id);
        for (const l of match.layouts) ids.add(l.id);
        if (match.route.errorBoundary) ids.add(match.route.errorBoundary);
        if (match.route.notFoundBoundary) ids.add(match.route.notFoundBoundary);
        if (match.route.loadingBoundary) ids.add(match.route.loadingBoundary);
      } else {
        for (const id of Object.keys(tree.notFounds)) ids.add(id);
        for (const id of Object.keys(tree.layouts)) ids.add(id);
      }

      const pending: Array<Promise<void>> = [];
      for (const id of ids) {
        if (!next[id] && lazyModules[id]) {
          pending.push(
            lazyModules[id]!().then((mod) => {
              next[id] = mod;
            }),
          );
        }
      }
      if (pending.length > 0) await Promise.all(pending);
      return next;
    },
    [lazyModules, tree.layouts, tree.notFounds],
  );

  const fetchRouteData = useCallback(
    async (
      targetUrl: string,
      signal?: AbortSignal,
    ): Promise<
      | { readonly kind: "redirect"; readonly to: string }
      | { readonly kind: "reload" }
      | { readonly kind: "data"; readonly data: Record<string, unknown>; readonly error?: { status: number; message: string } }
    > => {
      const sep = targetUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${targetUrl}${sep}_welt_data=1`, {
        headers: { "x-welt-data": "1", accept: "application/x-ndjson, application/json" },
        signal,
      });

      // Skew protection: if server deployed a newer build, trigger full navigation on next move.
      const serverBuildId = res.headers.get("x-welt-build-id");
      if (
        serverBuildId &&
        buildIdRef.current &&
        serverBuildId !== buildIdRef.current &&
        serverBuildId !== "dev"
      ) {
        return { kind: "reload" };
      }

      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("application/x-ndjson") && !res.body) {
        const fullText = await res.text();
        let initial: Record<string, unknown> = {};
        let errObj: { status: number; message: string } | undefined;
        for (const line of fullText.split("\n")) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as Record<string, unknown>;
          if (msg.type === "redirect" && typeof msg.to === "string") {
            return { kind: "redirect", to: msg.to };
          }
          if (msg.type === "initial") {
            const rawData = (msg.loaderData ?? {}) as Record<string, unknown>;
            initial = deferredRef.current
              ? Object.fromEntries(
                  Object.entries(rawData).map(([k, v]) => [k, hydrateDeferredValues(v, deferredRef.current!)]),
                )
              : rawData;
            if (msg.error && typeof msg.error === "object") {
              errObj = msg.error as { status: number; message: string };
            }
          } else if (msg.type === "defer" && typeof msg.id === "string" && deferredRef.current) {
            if (msg.ok) deferredRef.current.resolve(msg.id, msg.value);
            else deferredRef.current.reject(msg.id, String(msg.error ?? "Deferred error."));
          }
        }
        return { kind: "data", data: initial, error: errObj };
      }

      if (ct.includes("application/x-ndjson") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        let initial: Record<string, unknown> = {};
        let resolvedInitial = false;
        let redirectTarget: string | null = null;
        let errObj: { status: number; message: string } | undefined;

        const processLine = (line: string): void => {
          if (!line.trim()) return;
          const msg = JSON.parse(line) as Record<string, unknown>;
          if (msg.type === "redirect" && typeof msg.to === "string") {
            redirectTarget = msg.to;
          } else if (msg.type === "initial") {
            const rawData = (msg.loaderData ?? {}) as Record<string, unknown>;
            if (deferredRef.current) {
              for (const [k, v] of Object.entries(rawData)) {
                initial[k] = hydrateDeferredValues(v, deferredRef.current);
              }
            } else {
              initial = rawData;
            }
            if (msg.error && typeof msg.error === "object") {
              errObj = msg.error as { status: number; message: string };
            }
            resolvedInitial = true;
          } else if (msg.type === "defer" && typeof msg.id === "string" && deferredRef.current) {
            if (msg.ok) deferredRef.current.resolve(msg.id, msg.value);
            else deferredRef.current.reject(msg.id, String(msg.error ?? "Deferred error."));
          }
        };

        while (!resolvedInitial) {
          if (signal?.aborted) {
            void reader.cancel();
            return { kind: "data", data: {} };
          }
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf("\n");
          while (nl >= 0) {
            processLine(buf.slice(0, nl));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf("\n");
          }
        }

        if (redirectTarget) {
          void reader.cancel();
          return { kind: "redirect", to: redirectTarget };
        }

        // Continue reading deferred chunks in the background while navigation stays active.
        void (async () => {
          try {
            while (!signal?.aborted) {
              const { done, value } = await reader.read();
              if (done || signal?.aborted) break;
              buf += decoder.decode(value, { stream: true });
              let nl = buf.indexOf("\n");
              while (nl >= 0) {
                processLine(buf.slice(0, nl));
                buf = buf.slice(nl + 1);
                nl = buf.indexOf("\n");
              }
            }
            if (!signal?.aborted && buf.trim()) processLine(buf);
          } catch {
            // Cancelled navigation; ignore.
          }
        })();

        return { kind: "data", data: initial, error: errObj };
      }

      if (ct.includes("application/json")) {
        const body = (await res.json()) as Record<string, unknown>;
        if (typeof body.__weltRedirect === "string") {
          return { kind: "redirect", to: body.__weltRedirect };
        }
        return {
          kind: "data",
          data: (body.loaderData ?? {}) as Record<string, unknown>,
          error: body.error as { status: number; message: string } | undefined,
        };
      }

      return { kind: "data", data: {} };
    },
    [],
  );

  const performNavigation = useCallback(
    async (
      to: string,
      options: NavigateOptions & { readonly fromPopState?: boolean; readonly incomingKey?: string } = {},
    ): Promise<void> => {
      if (isServer) return;
      const { pathname, search, hash } = splitUrl(to);
      const nextUrl = pathname + search + hash;
      const match = matcher.match(pathname);

      // Zero-JS routes (`client = false`) are omitted from client bundles: navigate with a full document load.
      if (
        match &&
        (zeroJsSet.has(match.route.id) ||
          (lazyModules &&
            !lazyModules[match.route.id] &&
            !stateRef.current.loadedModules[match.route.id]))
      ) {
        if (typeof window !== "undefined") {
          window.location.assign(nextUrl);
        }
        return;
      }

      // Save current scroll and form state BEFORE switching routes.
      snapshotCurrentHistoryEntry();

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++navSeqRef.current;

      const currentLoc = getEffectiveLocation(stateRef.current.nav);
      const isNextSheet = Boolean(options.sheet || match?.route.isSheet);

      const prevEntry = stateRef.current.nav.stack.entries[stateRef.current.nav.stack.index];
      let navWithScroll = stateRef.current.nav;
      if (prevEntry && typeof window !== "undefined") {
        navWithScroll = transitionNavigation(
          navWithScroll,
          { type: "SET_SCROLL", key: prevEntry.key, x: window.scrollX, y: window.scrollY },
          tree,
        );
      }

      setRenderState((prev) => ({
        ...prev,
        isNavigating: true,
        pendingLocation: { pathname, search, hash },
      }));

      try {
        let loadedModules: Record<string, RouteModule>;
        let fetched: Awaited<ReturnType<typeof fetchRouteData>>;
        try {
          [loadedModules, fetched] = await Promise.all([
            ensureModulesForMatch(match),
            match && match.route.mode === "client"
              ? Promise.resolve({
                  kind: "data" as const,
                  data: {} as Record<string, unknown>,
                  error: undefined as { status: number; message: string } | undefined,
                })
              : fetchRouteData(pathname + search, controller.signal),
          ]);
        } catch (chunkOrNetErr) {
          if (controller.signal.aborted || seq !== navSeqRef.current) return;
          // Skew fallback: if a lazy JS chunk disappeared after a new deploy, do a clean full navigation.
          if (
            chunkOrNetErr instanceof TypeError &&
            /fetch|import|module|chunk/i.test(chunkOrNetErr.message) &&
            typeof window !== "undefined"
          ) {
            window.location.assign(nextUrl);
            return;
          }
          throw chunkOrNetErr;
        }

        if (controller.signal.aborted || seq !== navSeqRef.current) return;

        if (fetched.kind === "reload") {
          window.location.assign(nextUrl);
          return;
        }
        if (fetched.kind === "redirect") {
          await performNavigation(fetched.to, { replace: true });
          return;
        }

        const nextNav = isNextSheet
          ? transitionNavigation(navWithScroll, { type: "OPEN_SHEET", to: nextUrl }, tree)
          : transitionNavigation(
              navWithScroll,
              { type: options.replace ? "REPLACE" : "PUSH", to: nextUrl },
              tree,
            );

        const bgSnap = isNextSheet
          ? stateRef.current.backgroundSnapshot ?? {
              pathname: currentLoc.pathname,
              search: currentLoc.search,
              loaderData: stateRef.current.loaderData,
            }
          : undefined;

        let targetHistoryKey = options.incomingKey ?? "";
        if (!options.fromPopState && typeof window !== "undefined") {
          targetHistoryKey = options.replace
            ? historyKeyRef.current || mintHistoryKey()
            : mintHistoryKey();
          const hState = { welt: true, weltKey: targetHistoryKey };
          if (options.replace) window.history.replaceState(hState, "", nextUrl);
          else window.history.pushState(hState, "", nextUrl);
        } else if (!targetHistoryKey) {
          targetHistoryKey = mintHistoryKey();
        }
        historyKeyRef.current = targetHistoryKey;

        const commitUpdate = (): void => {
          if (seq !== navSeqRef.current) return;
          setRenderState({
            nav: nextNav,
            loaderData: fetched.data,
            actionData: undefined,
            loadedModules,
            backgroundSnapshot: bgSnap,
            error: fetched.error,
            isNavigating: false,
            pendingLocation: undefined,
            pendingSubmission: null,
          });
        };

        const docWithVT = document as Document & {
          startViewTransition?: (cb: () => void) => unknown;
        };
        if (options.viewTransition && typeof docWithVT.startViewTransition === "function") {
          docWithVT.startViewTransition(commitUpdate);
        } else {
          commitUpdate();
        }

        // Scroll, form state, and focus management on client navigation.
        if (!isNextSheet && typeof window !== "undefined") {
          const restoreKey = targetHistoryKey;
          const isPop = Boolean(options.fromPopState);
          requestAnimationFrame(() => {
            if (seq !== navSeqRef.current) return;
            if (isPop) {
              const savedForms = formsByKeyRef.current.get(restoreKey);
              if (savedForms) restoreFormSnapshot(savedForms);
              const savedScroll = scrollByKeyRef.current.get(restoreKey);
              if (savedScroll) {
                window.scrollTo(savedScroll.x, savedScroll.y);
              }
            } else if (hash) {
              const target = document.getElementById(hash.slice(1));
              if (target) target.scrollIntoView();
              else window.scrollTo(0, 0);
            } else {
              window.scrollTo(0, 0);
            }

            if (!isPop) {
              const heading = document.querySelector("h1, main");
              if (heading instanceof HTMLElement) {
                if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
                heading.focus({ preventScroll: true });
              }
            }
          });
        }
      } catch (err) {
        if (controller.signal.aborted || seq !== navSeqRef.current) return;
        setRenderState((prev) => ({
          ...prev,
          isNavigating: false,
          pendingLocation: undefined,
          error: {
            status: 500,
            message: devMode && err instanceof Error ? err.message : "Navigation failed.",
          },
        }));
      }
    },
    [
      devMode,
      ensureModulesForMatch,
      fetchRouteData,
      isServer,
      lazyModules,
      matcher,
      snapshotCurrentHistoryEntry,
      tree,
      zeroJsSet,
    ],
  );

  // Sync browser back/forward button while restoring scroll and form state!
  useEffect(() => {
    if (isServer) return;
    const onPopState = (event: PopStateEvent): void => {
      const target = window.location.pathname + window.location.search + window.location.hash;
      const incoming = (event.state as { weltKey?: unknown } | null)?.weltKey;
      const incomingKey = typeof incoming === "string" ? incoming : undefined;
      void performNavigation(target, { replace: true, fromPopState: true, incomingKey });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isServer, performNavigation]);

  const submitAction = useCallback(
    async (actionUrl: string, formData: FormData, method: string): Promise<void> => {
      if (isServer) return;
      const submissionSeq = ++navSeqRef.current;
      setRenderState((prev) => ({
        ...prev,
        pendingSubmission: { action: actionUrl, method, formData },
      }));

      try {
        const res = await fetch(actionUrl, {
          method: method === "GET" ? "GET" : "POST",
          body: formData,
          headers: {
            "x-welt-action": "1",
            accept: "application/json",
          },
        });

        const serverBuildId = res.headers.get("x-welt-build-id");
        const ct = res.headers.get("content-type") ?? "";
        const body = ct.includes("application/json")
          ? ((await res.json()) as Record<string, unknown>)
          : null;

        if (
          serverBuildId &&
          buildIdRef.current &&
          serverBuildId !== buildIdRef.current &&
          serverBuildId !== "dev"
        ) {
          if (body && typeof body.__weltRedirect === "string") {
            window.location.assign(body.__weltRedirect);
          } else {
            window.location.reload();
          }
          return;
        }

        if (submissionSeq !== navSeqRef.current) return;

        if (body && typeof body.__weltRedirect === "string") {
          setRenderState((prev) => ({ ...prev, pendingSubmission: null }));
          await performNavigation(body.__weltRedirect, { replace: false });
          return;
        }

        if (!res.ok || (body && body.error)) {
          const errObj =
            body?.error && typeof body.error === "object"
              ? (body.error as { status: number; message: string })
              : {
                  status: res.status || 500,
                  message:
                    typeof body?.error === "string"
                      ? body.error
                      : `Request failed with status ${res.status}.`,
                };
          setRenderState((prev) => ({
            ...prev,
            pendingSubmission: null,
            error: errObj,
          }));
          return;
        }

        const loc = getEffectiveLocation(stateRef.current.nav);
        const refreshed = await fetchRouteData(loc.pathname + loc.search);
        if (submissionSeq !== navSeqRef.current) return;

        if (refreshed.kind === "reload") {
          window.location.reload();
          return;
        }
        if (refreshed.kind === "redirect") {
          setRenderState((prev) => ({ ...prev, pendingSubmission: null }));
          await performNavigation(refreshed.to, { replace: true });
          return;
        }
        setRenderState((prev) => ({
          ...prev,
          actionData: body?.actionData,
          loaderData: Object.keys(refreshed.data).length > 0 ? refreshed.data : prev.loaderData,
          error: undefined,
          pendingSubmission: null,
        }));
      } catch (err) {
        if (submissionSeq !== navSeqRef.current) return;
        setRenderState((prev) => ({
          ...prev,
          pendingSubmission: null,
          error: {
            status: 500,
            message: devMode && err instanceof Error ? err.message : "Form submission failed.",
          },
        }));
      }
    },
    [devMode, fetchRouteData, isServer, performNavigation],
  );

  const dismiss = useCallback((): void => {
    if (stateRef.current.nav.sheets.length > 0) {
      const sheet = stateRef.current.nav.sheets[stateRef.current.nav.sheets.length - 1]!;
      const bg = sheet.background;
      const bgUrl = bg.pathname + bg.search + bg.hash;
      const snap = stateRef.current.backgroundSnapshot;
      setRenderState((prev) => ({
        ...prev,
        nav: transitionNavigation(prev.nav, { type: "DISMISS_SHEET" }, tree),
        loaderData: snap ? snap.loaderData : prev.loaderData,
        backgroundSnapshot: undefined,
      }));
      if (typeof window !== "undefined") {
        window.history.replaceState({ welt: true, weltKey: historyKeyRef.current }, "", bgUrl);
      }
    } else if (typeof window !== "undefined") {
      window.history.back();
    }
  }, [tree]);

  const back = useCallback((): void => {
    if (stateRef.current.nav.sheets.length > 0) {
      dismiss();
      return;
    }
    if (typeof window !== "undefined") {
      window.history.back();
    }
  }, [dismiss]);

  const prefetch = useCallback(
    (to: string): void => {
      if (isServer) return;
      const { pathname } = splitUrl(to);
      if (prefetchedRef.current.has(pathname)) return;
      const match = matcher.match(pathname);
      if (!match || zeroJsSet.has(match.route.id)) return;
      const p = ensureModulesForMatch(match).then(() => undefined).catch(() => undefined);
      prefetchedRef.current.set(pathname, p);
    },
    [ensureModulesForMatch, isServer, matcher, zeroJsSet],
  );

  const revalidate = useCallback(async (): Promise<void> => {
    if (isServer) return;
    const loc = getEffectiveLocation(stateRef.current.nav);
    const fetched = await fetchRouteData(loc.pathname + loc.search);
    if (fetched.kind === "reload") {
      window.location.reload();
      return;
    }
    if (fetched.kind === "data") {
      setRenderState((prev) => ({
        ...prev,
        loaderData: fetched.data,
        error: fetched.error,
      }));
    }
  }, [fetchRouteData, isServer]);

  const effectiveLoc = getEffectiveLocation(renderState.nav);
  const currentMatch = useMemo(
    () => matcher.match(effectiveLoc.pathname),
    [matcher, effectiveLoc.pathname],
  );

  const matches: readonly MatchedEntry[] = useMemo(() => {
    if (!currentMatch) return [];
    const list: MatchedEntry[] = currentMatch.layouts.map((l) => ({
      id: l.id,
      pattern: l.fullPattern,
      params: currentMatch.params,
      data: renderState.loaderData[l.id],
    }));
    list.push({
      id: currentMatch.route.id,
      pattern: currentMatch.route.fullPattern,
      params: currentMatch.params,
      data: renderState.loaderData[currentMatch.route.id],
    });
    return list;
  }, [currentMatch, renderState.loaderData]);

  // Apply route metadata & <html lang/data-*> on client navigation.
  useEffect(() => {
    if (isServer || !currentMatch) return;
    const metaExports: Array<MetaExport | undefined> = [
      ...currentMatch.layouts.map((l) => renderState.loadedModules[l.id]?.meta),
      renderState.loadedModules[currentMatch.route.id]?.meta,
    ];
    const perModuleData: unknown[] = [
      ...currentMatch.layouts.map((l) => renderState.loaderData[l.id]),
      renderState.loaderData[currentMatch.route.id],
    ];
    const resolved = resolveMetaList(
      metaExports,
      {
        data: renderState.loaderData[currentMatch.route.id],
        params: currentMatch.params,
        location: { pathname: effectiveLoc.pathname, search: effectiveLoc.search },
      },
      perModuleData,
    );
    if (resolved.length > 0) applyMetaToDocument(resolved);
  }, [
    currentMatch,
    effectiveLoc.pathname,
    effectiveLoc.search,
    isServer,
    renderState.loadedModules,
    renderState.loaderData,
  ]);

  const navigation: NavigationSnapshot = useMemo(() => {
    if (renderState.pendingSubmission) {
      return {
        state: "submitting",
        formAction: renderState.pendingSubmission.action,
        formMethod: renderState.pendingSubmission.method,
        formData: renderState.pendingSubmission.formData,
      };
    }
    if (renderState.isNavigating) {
      return {
        state: "loading",
        location: renderState.pendingLocation,
      };
    }
    return { state: "idle" };
  }, [renderState.isNavigating, renderState.pendingLocation, renderState.pendingSubmission]);

  const controller: RouterController = useMemo(
    () => ({
      location: effectiveLoc,
      state: renderState.nav,
      route: currentMatch?.route ?? null,
      params: currentMatch?.params ?? {},
      matches,
      isNavigating: renderState.isNavigating,
      isSubmitting: renderState.pendingSubmission !== null,
      pendingSubmission: renderState.pendingSubmission,
      navigation,
      buildId: buildIdRef.current,
      navigate: performNavigation,
      push: (to, opts) => performNavigation(to, { ...opts, replace: false }),
      replace: (to, opts) => performNavigation(to, { ...opts, replace: true }),
      back,
      dismiss,
      switchTab: (tabId) => {
        setRenderState((prev) => ({
          ...prev,
          nav: transitionNavigation(prev.nav, { type: "SWITCH_TAB", tab: tabId }, tree),
        }));
      },
      prefetch,
      submitAction,
      revalidate,
    }),
    [
      back,
      currentMatch,
      dismiss,
      effectiveLoc,
      matches,
      navigation,
      performNavigation,
      prefetch,
      renderState.isNavigating,
      renderState.nav,
      renderState.pendingSubmission,
      revalidate,
      submitAction,
      tree,
    ],
  );

  const resetServerError = useCallback((): void => {
    setRenderState((prev) => ({ ...prev, error: undefined }));
    void revalidate();
  }, [revalidate]);

  const renderTreeFor = (
    pathname: string,
    loaderMap: Readonly<Record<string, unknown>>,
    actionData: unknown,
    errorOverride?: { readonly status: number; readonly message: string },
  ): ReactNode => {
    const match = matcher.match(pathname);
    const mods = renderState.loadedModules;

    if (errorOverride && errorOverride.status !== 404) {
      const errId =
        match?.route.errorBoundary ??
        Object.keys(tree.errors).sort((a, b) => a.length - b.length)[0];
      const ErrComp = errId ? mods[errId]?.default : undefined;
      const errNode = ErrComp ? (
        <ErrComp error={errorOverride} status={errorOverride.status} reset={resetServerError} />
      ) : (
        <DefaultErrorView status={errorOverride.status} message={errorOverride.message} />
      );
      return wrapWithLayouts(match, mods, loaderMap, errNode);
    }

    if (!match || errorOverride?.status === 404) {
      const nfId =
        match?.route.notFoundBoundary ??
        Object.keys(tree.notFounds).sort((a, b) => a.length - b.length)[0];
      const NotFoundComp = nfId ? mods[nfId]?.default : undefined;
      const nfNode = NotFoundComp ? <NotFoundComp /> : <DefaultNotFoundView />;
      const rootLayoutId = Object.keys(tree.layouts).sort((a, b) => a.length - b.length)[0];
      if (!match && rootLayoutId && mods[rootLayoutId]?.default) {
        const RootLayout = mods[rootLayoutId]!.default!;
        return (
          <LoaderDataContext.Provider value={loaderMap[rootLayoutId]}>
            <OutletContext.Provider value={nfNode}>
              <RootLayout />
            </OutletContext.Provider>
          </LoaderDataContext.Provider>
        );
      }
      return wrapWithLayouts(match, mods, loaderMap, nfNode);
    }

    const PageComp = mods[match.route.id]?.default;
    const LoadingComp = match.route.loadingBoundary
      ? mods[match.route.loadingBoundary]?.default
      : undefined;
    const ErrComp = match.route.errorBoundary
      ? mods[match.route.errorBoundary]?.default
      : undefined;

    let leaf: ReactNode = PageComp ? <PageComp /> : null;
    leaf = (
      <Suspense fallback={LoadingComp ? <LoadingComp /> : null}>
        <LoaderDataContext.Provider value={loaderMap[match.route.id]}>
          <ActionDataContext.Provider value={actionData}>{leaf}</ActionDataContext.Provider>
        </LoaderDataContext.Provider>
      </Suspense>
    );

    leaf = (
      <RouteErrorBoundary
        resetKey={pathname}
        fallback={(err, reset) => {
          const message =
            devMode && err instanceof Error ? err.message : "An unexpected error occurred.";
          return ErrComp ? (
            <ErrComp error={{ status: 500, message }} reset={reset} />
          ) : (
            <DefaultErrorView status={500} message={message} />
          );
        }}
      >
        {leaf}
      </RouteErrorBoundary>
    );

    return wrapWithLayouts(match, mods, loaderMap, leaf);
  };

  const hasSheet = renderState.nav.sheets.length > 0;
  let content: ReactNode;
  if (hasSheet) {
    const topSheet = renderState.nav.sheets[renderState.nav.sheets.length - 1]!;
    const bgPath = renderState.backgroundSnapshot?.pathname ?? topSheet.background.pathname;
    const bgLoader = renderState.backgroundSnapshot?.loaderData ?? {};
    const sheetMatch = matcher.match(topSheet.entry.pathname);
    const SheetComp = sheetMatch ? renderState.loadedModules[sheetMatch.route.id]?.default : undefined;
    content = (
      <>
        <ScreenVisibilityContext.Provider value="visible">
          {renderTreeFor(bgPath, bgLoader, undefined)}
        </ScreenVisibilityContext.Provider>
        <ScreenVisibilityContext.Provider value="focused">
          <SheetDialog onDismiss={dismiss}>
            <LoaderDataContext.Provider
              value={sheetMatch ? renderState.loaderData[sheetMatch.route.id] : undefined}
            >
              <ActionDataContext.Provider value={renderState.actionData}>
                {SheetComp ? <SheetComp /> : <DefaultNotFoundView />}
              </ActionDataContext.Provider>
            </LoaderDataContext.Provider>
          </SheetDialog>
        </ScreenVisibilityContext.Provider>
      </>
    );
  } else {
    content = renderTreeFor(
      effectiveLoc.pathname,
      renderState.loaderData,
      renderState.actionData,
      renderState.error,
    );
  }

  return (
    <NonceContext.Provider value={nonce}>
      <RouterContext.Provider value={controller}>{content}</RouterContext.Provider>
    </NonceContext.Provider>
  );
}

function wrapWithLayouts(
  match: RouteMatch | null,
  mods: Readonly<Record<string, RouteModule>>,
  loaderMap: Readonly<Record<string, unknown>>,
  inner: ReactNode,
): ReactNode {
  if (!match) return inner;
  let node = inner;
  for (let i = match.layouts.length - 1; i >= 0; i--) {
    const layout = match.layouts[i]!;
    const LayoutComp = mods[layout.id]?.default;
    if (!LayoutComp) continue;
    const child = node;
    node = (
      <LoaderDataContext.Provider value={loaderMap[layout.id]}>
        <OutletContext.Provider value={child}>
          <LayoutComp />
        </OutletContext.Provider>
      </LoaderDataContext.Provider>
    );
  }
  return node;
}

function DefaultErrorView({
  status,
  message,
}: {
  readonly status: number;
  readonly message: string;
}): ReactNode {
  return (
    <main role="alert" data-welt-error="true">
      <h1>Error {status}</h1>
      <p>{message}</p>
    </main>
  );
}

function DefaultNotFoundView(): ReactNode {
  return (
    <main data-welt-not-found="true">
      <h1>Not found</h1>
      <p>The requested page does not exist.</p>
    </main>
  );
}
