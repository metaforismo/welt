import { matchRoute } from "./matcher.js";
import {
  isForbiddenKey,
  normalizePathname,
  parseSafeSearchParams,
  safeRecord,
  splitUrl,
} from "./safety.js";
import type { RouteTree } from "./types.js";

export type PresentationKind = "push" | "sheet" | "fullScreen" | "replace";

export interface RouteEntry {
  readonly key: string;
  readonly pathname: string;
  readonly params: Record<string, string>;
  readonly search: Record<string, string>;
  readonly title?: string;
  readonly presentation?: PresentationKind;
  readonly headerShown?: boolean;
  readonly largeTitle?: boolean;
  readonly backTitle?: string;
}

export interface TabRouteState {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly badge?: string | null;
  readonly stack: RouteEntry[];
}

export interface RouterState {
  readonly kind: "stack" | "tabs";
  readonly stack: RouteEntry[];
  readonly tabs: TabRouteState[];
  readonly activeTab: number;
  readonly sheets: RouteEntry[];
}

export type NativeNavEvent =
  | { readonly type: "navPop"; readonly tabId?: string; readonly count: number; readonly targetKey?: string }
  | { readonly type: "tabSelect"; readonly index: number }
  | { readonly type: "sheetDismiss"; readonly key: string };

export interface NavigateOptions {
  readonly params?: Record<string, string>;
  readonly search?: Record<string, string>;
  readonly title?: string;
  readonly presentation?: PresentationKind;
  readonly headerShown?: boolean;
  readonly largeTitle?: boolean;
  readonly backTitle?: string;
}

export interface RouterStore {
  getState(): RouterState;
  subscribe(listener: (state: RouterState) => void): () => void;
  navigate(to: string, opts?: NavigateOptions): void;
  replace(to: string, opts?: Omit<NavigateOptions, "presentation">): void;
  back(): void;
  selectTab(index: number): void;
  openSheet(entry: Omit<RouteEntry, "key"> & { readonly key?: string }): void;
  dismissSheet(key?: string): void;
  syncFromNative(event: NativeNavEvent): void;
}

function sanitizeStringRecord(input?: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out = safeRecord<string>();
  if (!input) return out;
  for (const key of Object.keys(input)) {
    if (isForbiddenKey(key)) continue;
    const val = input[key];
    if (val !== undefined) out[key] = String(val);
  }
  return out;
}

function flattenSearch(search: string, extra?: Record<string, string>): Record<string, string> {
  const parsed = parseSafeSearchParams(search);
  const out = safeRecord<string>();
  for (const key of Object.keys(parsed)) {
    const val = parsed[key];
    if (typeof val === "string") out[key] = val;
    else if (Array.isArray(val) && val.length > 0) out[key] = val[val.length - 1]!;
  }
  if (extra) {
    for (const key of Object.keys(extra)) {
      if (isForbiddenKey(key)) continue;
      out[key] = extra[key]!;
    }
  }
  return out;
}

export function buildRouteEntry(
  key: string,
  to: string,
  opts?: NavigateOptions,
  tree?: RouteTree,
): { readonly entry: RouteEntry; readonly isSheet: boolean } {
  const { pathname, search } = splitUrl(to);
  const match = tree ? matchRoute(tree, pathname) : null;
  const params = sanitizeStringRecord({ ...(match?.params ?? {}), ...(opts?.params ?? {}) });
  const searchMap = flattenSearch(search, opts?.search);
  const isSheet = opts?.presentation === "sheet" || opts?.presentation === "fullScreen" || Boolean(match?.route.isSheet);
  const entry: RouteEntry = {
    key,
    pathname: normalizePathname(pathname) ?? "/",
    params,
    search: searchMap,
    ...(opts?.title !== undefined ? { title: opts.title } : {}),
    ...(opts?.presentation !== undefined
      ? { presentation: opts.presentation }
      : isSheet
        ? { presentation: "sheet" }
        : {}),
    ...(opts?.headerShown !== undefined ? { headerShown: opts.headerShown } : {}),
    ...(opts?.largeTitle !== undefined ? { largeTitle: opts.largeTitle } : {}),
    ...(opts?.backTitle !== undefined ? { backTitle: opts.backTitle } : {}),
  };
  return { entry, isSheet };
}

export function applyNativeNavEvent(state: RouterState, event: NativeNavEvent): RouterState {
  switch (event.type) {
    case "tabSelect": {
      if (state.kind !== "tabs") return state;
      if (!Number.isInteger(event.index) || event.index < 0 || event.index >= state.tabs.length) {
        return state;
      }
      return { ...state, activeTab: event.index, sheets: [] };
    }
    case "sheetDismiss": {
      if (state.sheets.length === 0) return state;
      const idx = state.sheets.findIndex((s) => s.key === event.key);
      if (idx < 0) return { ...state, sheets: state.sheets.slice(0, -1) };
      return { ...state, sheets: state.sheets.slice(0, idx) };
    }
    case "navPop": {
      const popCount = Math.max(1, event.count);
      const popStack = (stack: RouteEntry[]): RouteEntry[] => {
        if (stack.length <= 1) return stack;
        if (event.targetKey) {
          const idx = stack.findIndex((e) => e.key === event.targetKey);
          if (idx >= 0) return stack.slice(0, idx + 1);
        }
        return stack.slice(0, Math.max(1, stack.length - popCount));
      };
      if (state.kind === "tabs") {
        const targetIndex = event.tabId
          ? state.tabs.findIndex((t) => t.id === event.tabId)
          : state.activeTab;
        if (targetIndex < 0 || targetIndex >= state.tabs.length) return state;
        const tabs = state.tabs.map((tab, i) =>
          i === targetIndex ? { ...tab, stack: popStack(tab.stack) } : tab,
        );
        return { ...state, tabs };
      }
      return { ...state, stack: popStack(state.stack) };
    }
  }
}

export interface CreateRouterStoreOptions {
  readonly initialState?: RouterState;
  readonly initialUrl?: string;
  readonly tabs?: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly initialUrl: string;
    readonly icon?: string;
  }>;
  readonly initialTab?: number;
  readonly tree?: RouteTree;
}

export function createRouterStore(options: CreateRouterStoreOptions = {}): RouterStore {
  let seq = 1;
  const nextKey = (): string => `r${seq++}`;
  const tree = options.tree;

  let state: RouterState;
  if (options.initialState) {
    state = options.initialState;
  } else if (options.tabs && options.tabs.length > 0) {
    const tabs: TabRouteState[] = options.tabs.map((t) => ({
      id: t.id,
      title: t.title,
      ...(t.icon !== undefined ? { icon: t.icon } : {}),
      stack: [buildRouteEntry(nextKey(), t.initialUrl, { title: t.title }, tree).entry],
    }));
    const activeTab = Math.max(0, Math.min(options.initialTab ?? 0, tabs.length - 1));
    state = { kind: "tabs", stack: [], tabs, activeTab, sheets: [] };
  } else {
    const { entry, isSheet } = buildRouteEntry(nextKey(), options.initialUrl ?? "/", undefined, tree);
    if (isSheet) {
      const root = buildRouteEntry(nextKey(), "/", undefined, tree).entry;
      state = { kind: "stack", stack: [root], tabs: [], activeTab: 0, sheets: [entry] };
    } else {
      state = { kind: "stack", stack: [entry], tabs: [], activeTab: 0, sheets: [] };
    }
  }

  const listeners = new Set<(s: RouterState) => void>();
  const commit = (next: RouterState): void => {
    if (next === state) return;
    state = next;
    for (const fn of listeners) fn(state);
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    navigate(to, opts) {
      if (opts?.presentation === "replace") {
        this.replace(to, opts);
        return;
      }
      const { entry, isSheet } = buildRouteEntry(nextKey(), to, opts, tree);
      if (isSheet) {
        commit({ ...state, sheets: [...state.sheets, entry] });
        return;
      }
      if (state.kind === "tabs") {
        const tabs = state.tabs.map((tab, i) =>
          i === state.activeTab ? { ...tab, stack: [...tab.stack, entry] } : tab,
        );
        commit({ ...state, tabs, sheets: [] });
        return;
      }
      commit({ ...state, stack: [...state.stack, entry], sheets: [] });
    },
    replace(to, opts) {
      const { entry } = buildRouteEntry(nextKey(), to, { ...opts, presentation: "replace" }, tree);
      if (state.sheets.length > 0) {
        commit({ ...state, sheets: [...state.sheets.slice(0, -1), entry] });
        return;
      }
      if (state.kind === "tabs") {
        const tabs = state.tabs.map((tab, i) => {
          if (i !== state.activeTab) return tab;
          const next = tab.stack.length > 0 ? [...tab.stack.slice(0, -1), entry] : [entry];
          return { ...tab, stack: next };
        });
        commit({ ...state, tabs });
        return;
      }
      const next = state.stack.length > 0 ? [...state.stack.slice(0, -1), entry] : [entry];
      commit({ ...state, stack: next });
    },
    back() {
      if (state.sheets.length > 0) {
        commit({ ...state, sheets: state.sheets.slice(0, -1) });
        return;
      }
      commit(applyNativeNavEvent(state, { type: "navPop", count: 1 }));
    },
    selectTab(index) {
      commit(applyNativeNavEvent(state, { type: "tabSelect", index }));
    },
    openSheet(entry) {
      const full: RouteEntry = {
        ...entry,
        key: entry.key ?? nextKey(),
        params: sanitizeStringRecord(entry.params),
        search: sanitizeStringRecord(entry.search),
        presentation: entry.presentation ?? "sheet",
      };
      commit({ ...state, sheets: [...state.sheets, full] });
    },
    dismissSheet(key) {
      if (state.sheets.length === 0) return;
      if (key) {
        commit(applyNativeNavEvent(state, { type: "sheetDismiss", key }));
      } else {
        commit({ ...state, sheets: state.sheets.slice(0, -1) });
      }
    },
    syncFromNative(event) {
      commit(applyNativeNavEvent(state, event));
    },
  };
}
