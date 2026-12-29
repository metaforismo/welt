import { matchRoute } from "./matcher.js";
import { isForbiddenKey, safeRecord, sanitizeParams, splitUrl } from "./safety.js";
import type { RouteTree } from "./types.js";

export interface LocationState {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

export interface ScrollPosition {
  readonly x: number;
  readonly y: number;
}

export interface HistoryEntry {
  readonly key: string;
  readonly routeId: string | null;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly scroll?: ScrollPosition;
}

export interface StackState {
  readonly id: string;
  readonly entries: readonly HistoryEntry[];
  readonly index: number;
}

export interface TabsState {
  readonly id: string;
  readonly activeTab: string;
  readonly order: readonly string[];
  readonly stacks: Readonly<Record<string, StackState>>;
}

export interface SheetEntry {
  readonly entry: HistoryEntry;
  readonly background: LocationState;
  readonly presentation: "sheet" | "modal";
}

export interface NavigationState {
  readonly version: 1;
  readonly mode: "stack" | "tabs";
  readonly stack: StackState;
  readonly tabs?: TabsState;
  readonly sheets: readonly SheetEntry[];
  readonly nextKey: number;
}

export type ScreenVisibility = "focused" | "visible" | "hidden";

export type NavigationAction =
  | {
      readonly type: "PUSH";
      readonly to: string;
      readonly routeId?: string | null;
      readonly params?: Readonly<Record<string, string | undefined>>;
    }
  | {
      readonly type: "REPLACE";
      readonly to: string;
      readonly routeId?: string | null;
      readonly params?: Readonly<Record<string, string | undefined>>;
    }
  | { readonly type: "POP"; readonly count?: number }
  | { readonly type: "POP_TO_TOP" }
  | { readonly type: "SWITCH_TAB"; readonly tab: string; readonly popToTopIfActive?: boolean }
  | {
      readonly type: "OPEN_SHEET";
      readonly to: string;
      readonly presentation?: "sheet" | "modal";
    }
  | { readonly type: "DISMISS_SHEET"; readonly count?: number }
  | { readonly type: "SET_SCROLL"; readonly key: string; readonly x: number; readonly y: number }
  | { readonly type: "SET_PARAMS"; readonly params: Readonly<Record<string, string | undefined>> }
  | { readonly type: "DEEP_LINK"; readonly to: string; readonly tab?: string }
  | { readonly type: "RESET"; readonly to: string };

export interface CreateNavigationOptions {
  readonly initialUrl?: string;
  readonly tree?: RouteTree;
  readonly tabs?: readonly { readonly id: string; readonly initialUrl: string }[];
  readonly initialTab?: string;
}

function makeEntry(
  keyNum: number,
  rawUrl: string,
  tree?: RouteTree,
  explicitRouteId?: string | null,
  explicitParams?: Readonly<Record<string, string | undefined>>,
): { readonly entry: HistoryEntry; readonly isSheet: boolean } {
  const { pathname, search, hash } = splitUrl(rawUrl);
  const match = tree ? matchRoute(tree, pathname) : null;
  const routeId = explicitRouteId !== undefined ? explicitRouteId : (match?.route.id ?? null);
  const params = sanitizeParams(explicitParams ?? match?.params ?? {});
  return {
    entry: {
      key: `k${keyNum}`,
      routeId,
      pathname,
      search,
      hash,
      params,
    },
    isSheet: Boolean(match?.route.isSheet),
  };
}

export function createNavigationState(options: CreateNavigationOptions = {}): NavigationState {
  let nextKey = 1;
  if (options.tabs && options.tabs.length > 0) {
    const stacks = safeRecord<StackState>();
    const order: string[] = [];
    for (const tab of options.tabs) {
      if (isForbiddenKey(tab.id)) continue;
      order.push(tab.id);
      const { entry } = makeEntry(nextKey++, tab.initialUrl, options.tree);
      stacks[tab.id] = { id: tab.id, entries: [entry], index: 0 };
    }
    const activeTab =
      options.initialTab && stacks[options.initialTab] ? options.initialTab : order[0]!;
    const activeStack = stacks[activeTab]!;
    const initial: NavigationState = {
      version: 1,
      mode: "tabs",
      stack: activeStack,
      tabs: { id: "root-tabs", activeTab, order, stacks },
      sheets: [],
      nextKey,
    };
    if (options.initialUrl && options.initialUrl !== activeStack.entries[0]?.pathname) {
      return transitionNavigation(initial, { type: "DEEP_LINK", to: options.initialUrl }, options.tree);
    }
    return initial;
  }

  const initialUrl = options.initialUrl ?? "/";
  const { entry, isSheet } = makeEntry(nextKey++, initialUrl, options.tree);
  if (isSheet) {
    const bg = makeEntry(nextKey++, "/", options.tree).entry;
    return {
      version: 1,
      mode: "stack",
      stack: { id: "root-stack", entries: [bg], index: 0 },
      sheets: [
        {
          entry,
          background: { pathname: bg.pathname, search: bg.search, hash: bg.hash },
          presentation: "sheet",
        },
      ],
      nextKey,
    };
  }
  return {
    version: 1,
    mode: "stack",
    stack: { id: "root-stack", entries: [entry], index: 0 },
    sheets: [],
    nextKey,
  };
}

export function getActiveStack(state: NavigationState): StackState {
  if (state.mode === "tabs" && state.tabs) {
    return state.tabs.stacks[state.tabs.activeTab] ?? state.stack;
  }
  return state.stack;
}

export function getActiveEntry(state: NavigationState): HistoryEntry {
  const stack = getActiveStack(state);
  return stack.entries[stack.index] ?? stack.entries[0]!;
}

export function getEffectiveEntry(state: NavigationState): HistoryEntry {
  if (state.sheets.length > 0) {
    return state.sheets[state.sheets.length - 1]!.entry;
  }
  return getActiveEntry(state);
}

export function getEffectiveLocation(state: NavigationState): LocationState {
  const e = getEffectiveEntry(state);
  return { pathname: e.pathname, search: e.search, hash: e.hash };
}

export function canGoBack(state: NavigationState): boolean {
  if (state.sheets.length > 0) return true;
  return getActiveStack(state).index > 0;
}

export function getScreenVisibility(
  state: NavigationState,
  entryKey: string,
): ScreenVisibility {
  const topSheet = state.sheets[state.sheets.length - 1];
  if (topSheet) {
    if (topSheet.entry.key === entryKey) return "focused";
    if (getActiveEntry(state).key === entryKey) return "visible";
    return "hidden";
  }
  return getActiveEntry(state).key === entryKey ? "focused" : "hidden";
}

function updateActiveStack(state: NavigationState, nextStack: StackState): NavigationState {
  if (state.mode === "tabs" && state.tabs) {
    const nextStacks = safeRecord<StackState>();
    for (const id of state.tabs.order) {
      nextStacks[id] = id === state.tabs.activeTab ? nextStack : state.tabs.stacks[id]!;
    }
    return {
      ...state,
      stack: nextStack,
      tabs: { ...state.tabs, stacks: nextStacks },
    };
  }
  return { ...state, stack: nextStack };
}

function findTabForUrl(tabs: TabsState, pathname: string): string | null {
  let bestTab: string | null = null;
  let bestLen = -1;
  for (const id of tabs.order) {
    const rootEntry = tabs.stacks[id]?.entries[0];
    if (!rootEntry) continue;
    const base = rootEntry.pathname;
    if (
      pathname === base ||
      (base !== "/" && pathname.startsWith(base + "/")) ||
      (base === "/" && bestLen < 0)
    ) {
      if (base.length > bestLen) {
        bestLen = base.length;
        bestTab = id;
      }
    }
  }
  return bestTab;
}

export function transitionNavigation(
  state: NavigationState,
  action: NavigationAction,
  tree?: RouteTree,
): NavigationState {
  switch (action.type) {
    case "PUSH": {
      const { entry, isSheet } = makeEntry(
        state.nextKey,
        action.to,
        tree,
        action.routeId,
        action.params,
      );
      if (isSheet) {
        const bg = getEffectiveLocation(state);
        return {
          ...state,
          sheets: [...state.sheets, { entry, background: bg, presentation: "sheet" }],
          nextKey: state.nextKey + 1,
        };
      }
      const stack = getActiveStack(state);
      const truncated = stack.entries.slice(0, stack.index + 1);
      const nextStack: StackState = {
        ...stack,
        entries: [...truncated, entry],
        index: truncated.length,
      };
      return {
        ...updateActiveStack(state, nextStack),
        sheets: [],
        nextKey: state.nextKey + 1,
      };
    }

    case "REPLACE": {
      const { entry, isSheet } = makeEntry(
        state.nextKey,
        action.to,
        tree,
        action.routeId,
        action.params,
      );
      if (isSheet && state.sheets.length > 0) {
        const prev = state.sheets[state.sheets.length - 1]!;
        return {
          ...state,
          sheets: [...state.sheets.slice(0, -1), { ...prev, entry }],
          nextKey: state.nextKey + 1,
        };
      }
      const stack = getActiveStack(state);
      const nextEntries = [...stack.entries];
      nextEntries[stack.index] = entry;
      return {
        ...updateActiveStack(state, { ...stack, entries: nextEntries }),
        sheets: isSheet ? state.sheets : [],
        nextKey: state.nextKey + 1,
      };
    }

    case "POP": {
      const count = Math.max(1, action.count ?? 1);
      if (state.sheets.length > 0) {
        const dropSheets = Math.min(count, state.sheets.length);
        const remaining = count - dropSheets;
        const afterSheets: NavigationState = {
          ...state,
          sheets: state.sheets.slice(0, state.sheets.length - dropSheets),
        };
        if (remaining === 0) return afterSheets;
        return transitionNavigation(afterSheets, { type: "POP", count: remaining }, tree);
      }
      const stack = getActiveStack(state);
      if (stack.index <= 0) return state;
      const nextIndex = Math.max(0, stack.index - count);
      const nextStack: StackState = {
        ...stack,
        entries: stack.entries.slice(0, nextIndex + 1),
        index: nextIndex,
      };
      return updateActiveStack(state, nextStack);
    }

    case "POP_TO_TOP": {
      const stack = getActiveStack(state);
      const nextStack: StackState = {
        ...stack,
        entries: [stack.entries[0]!],
        index: 0,
      };
      return {
        ...updateActiveStack(state, nextStack),
        sheets: [],
      };
    }

    case "SWITCH_TAB": {
      if (state.mode !== "tabs" || !state.tabs) return state;
      if (isForbiddenKey(action.tab)) return state;
      const targetStack = state.tabs.stacks[action.tab];
      if (!targetStack) return state;
      if (action.tab === state.tabs.activeTab) {
        if (action.popToTopIfActive) {
          return transitionNavigation(state, { type: "POP_TO_TOP" }, tree);
        }
        return state.sheets.length > 0 ? { ...state, sheets: [] } : state;
      }
      return {
        ...state,
        stack: targetStack,
        tabs: { ...state.tabs, activeTab: action.tab },
        sheets: [],
      };
    }

    case "OPEN_SHEET": {
      const { entry } = makeEntry(state.nextKey, action.to, tree);
      const bg = getEffectiveLocation(state);
      return {
        ...state,
        sheets: [
          ...state.sheets,
          { entry, background: bg, presentation: action.presentation ?? "sheet" },
        ],
        nextKey: state.nextKey + 1,
      };
    }

    case "DISMISS_SHEET": {
      if (state.sheets.length === 0) return state;
      const count = Math.max(1, action.count ?? 1);
      return {
        ...state,
        sheets: state.sheets.slice(0, Math.max(0, state.sheets.length - count)),
      };
    }

    case "SET_SCROLL": {
      const patchStack = (stack: StackState): StackState => {
        const idx = stack.entries.findIndex((e) => e.key === action.key);
        if (idx < 0) return stack;
        const entries = [...stack.entries];
        entries[idx] = { ...entries[idx]!, scroll: { x: action.x, y: action.y } };
        return { ...stack, entries };
      };
      if (state.mode === "tabs" && state.tabs) {
        const nextStacks = safeRecord<StackState>();
        for (const id of state.tabs.order) {
          nextStacks[id] = patchStack(state.tabs.stacks[id]!);
        }
        return {
          ...state,
          stack: nextStacks[state.tabs.activeTab]!,
          tabs: { ...state.tabs, stacks: nextStacks },
        };
      }
      return { ...state, stack: patchStack(state.stack) };
    }

    case "SET_PARAMS": {
      const clean = sanitizeParams(action.params);
      if (state.sheets.length > 0) {
        const top = state.sheets[state.sheets.length - 1]!;
        const merged = sanitizeParams({ ...top.entry.params, ...clean });
        return {
          ...state,
          sheets: [
            ...state.sheets.slice(0, -1),
            { ...top, entry: { ...top.entry, params: merged } },
          ],
        };
      }
      const stack = getActiveStack(state);
      const cur = stack.entries[stack.index]!;
      const entries = [...stack.entries];
      entries[stack.index] = {
        ...cur,
        params: sanitizeParams({ ...cur.params, ...clean }),
      };
      return updateActiveStack(state, { ...stack, entries });
    }

    case "DEEP_LINK": {
      const { pathname } = splitUrl(action.to);
      const { entry, isSheet } = makeEntry(state.nextKey, action.to, tree);
      if (isSheet) {
        const bg = getEffectiveLocation(state);
        return {
          ...state,
          sheets: [{ entry, background: bg, presentation: "sheet" }],
          nextKey: state.nextKey + 1,
        };
      }
      if (state.mode === "tabs" && state.tabs) {
        const tabId = action.tab ?? findTabForUrl(state.tabs, pathname) ?? state.tabs.activeTab;
        const switched = transitionNavigation(state, { type: "SWITCH_TAB", tab: tabId }, tree);
        const tabStack = getActiveStack(switched);
        const rootEntry = tabStack.entries[0]!;
        if (rootEntry.pathname === entry.pathname && rootEntry.search === entry.search) {
          return updateActiveStack(switched, {
            ...tabStack,
            entries: [entry],
            index: 0,
          });
        }
        return {
          ...updateActiveStack(switched, {
            ...tabStack,
            entries: [rootEntry, entry],
            index: 1,
          }),
          sheets: [],
          nextKey: state.nextKey + 1,
        };
      }
      const cur = getActiveStack(state);
      if (cur.entries[cur.index]?.pathname === entry.pathname && cur.entries[cur.index]?.search === entry.search) {
        return { ...state, sheets: [] };
      }
      return transitionNavigation(state, { type: "PUSH", to: action.to }, tree);
    }

    case "RESET": {
      const { entry } = makeEntry(state.nextKey, action.to, tree);
      const stack = getActiveStack(state);
      return {
        ...updateActiveStack(state, { ...stack, entries: [entry], index: 0 }),
        sheets: [],
        nextKey: state.nextKey + 1,
      };
    }
  }
}

export function serializeNavigationState(state: NavigationState): string {
  return JSON.stringify(state);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseHistoryEntry(raw: unknown): HistoryEntry | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.key !== "string" || typeof raw.pathname !== "string") return null;
  const search = typeof raw.search === "string" ? raw.search : "";
  const hash = typeof raw.hash === "string" ? raw.hash : "";
  const routeId = typeof raw.routeId === "string" ? raw.routeId : null;
  const params = isPlainObject(raw.params)
    ? sanitizeParams(raw.params as Record<string, string | undefined>)
    : safeRecord<string | undefined>();
  const scroll =
    isPlainObject(raw.scroll) &&
    typeof raw.scroll.x === "number" &&
    typeof raw.scroll.y === "number"
      ? { x: raw.scroll.x, y: raw.scroll.y }
      : undefined;
  return {
    key: raw.key,
    routeId,
    pathname: raw.pathname,
    search,
    hash,
    params,
    ...(scroll ? { scroll } : {}),
  };
}

function parseStackState(raw: unknown): StackState | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== "string" || !Array.isArray(raw.entries) || raw.entries.length === 0) {
    return null;
  }
  const entries: HistoryEntry[] = [];
  for (const item of raw.entries) {
    const parsed = parseHistoryEntry(item);
    if (!parsed) return null;
    entries.push(parsed);
  }
  const index =
    typeof raw.index === "number" && Number.isInteger(raw.index)
      ? Math.max(0, Math.min(raw.index, entries.length - 1))
      : entries.length - 1;
  return { id: raw.id, entries, index };
}

export function deserializeNavigationState(json: string): NavigationState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isPlainObject(raw) || raw.version !== 1) return null;
  if (raw.mode !== "stack" && raw.mode !== "tabs") return null;
  const stack = parseStackState(raw.stack);
  if (!stack) return null;

  let tabs: TabsState | undefined;
  if (raw.mode === "tabs") {
    if (!isPlainObject(raw.tabs) || !Array.isArray(raw.tabs.order) || !isPlainObject(raw.tabs.stacks)) {
      return null;
    }
    const order: string[] = [];
    const stacks = safeRecord<StackState>();
    for (const id of raw.tabs.order) {
      if (typeof id !== "string" || isForbiddenKey(id)) return null;
      const st = parseStackState(raw.tabs.stacks[id]);
      if (!st) return null;
      order.push(id);
      stacks[id] = st;
    }
    if (order.length === 0) return null;
    const activeTab =
      typeof raw.tabs.activeTab === "string" && stacks[raw.tabs.activeTab]
        ? raw.tabs.activeTab
        : order[0]!;
    tabs = {
      id: typeof raw.tabs.id === "string" ? raw.tabs.id : "root-tabs",
      activeTab,
      order,
      stacks,
    };
  }

  const sheets: SheetEntry[] = [];
  if (Array.isArray(raw.sheets)) {
    for (const s of raw.sheets) {
      if (!isPlainObject(s)) return null;
      const entry = parseHistoryEntry(s.entry);
      if (!entry || !isPlainObject(s.background) || typeof s.background.pathname !== "string") {
        return null;
      }
      sheets.push({
        entry,
        background: {
          pathname: s.background.pathname,
          search: typeof s.background.search === "string" ? s.background.search : "",
          hash: typeof s.background.hash === "string" ? s.background.hash : "",
        },
        presentation: s.presentation === "modal" ? "modal" : "sheet",
      });
    }
  }

  const nextKey =
    typeof raw.nextKey === "number" && Number.isInteger(raw.nextKey) && raw.nextKey > 0
      ? raw.nextKey
      : 100;

  return {
    version: 1,
    mode: raw.mode,
    stack: tabs ? tabs.stacks[tabs.activeTab]! : stack,
    ...(tabs ? { tabs } : {}),
    sheets,
    nextKey,
  };
}
