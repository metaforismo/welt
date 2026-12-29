import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from "react";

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
  readonly barItems?: string;
  readonly onChange?: (event: { id: string }) => void;
}

export interface TabRouteState {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly badge?: string | null;
  readonly stack: readonly RouteEntry[];
}

export interface RouterState {
  readonly kind: "stack" | "tabs";
  readonly stack: readonly RouteEntry[];
  readonly tabs: readonly TabRouteState[];
  readonly activeTab: number;
  readonly sheets: readonly RouteEntry[];
}

export type NativeNavEvent =
  | {
      readonly type: "navPop";
      readonly tabId?: string;
      readonly count: number;
      readonly targetKey?: string;
      readonly topKey?: string;
    }
  | { readonly type: "tabSelect"; readonly index: number }
  | { readonly type: "sheetDismiss"; readonly key: string };

export interface NavigateOptions {
  readonly params?: Record<string, string>;
  readonly search?: Record<string, string>;
  readonly title?: string;
  readonly presentation?: PresentationKind;
  readonly headerShown?: boolean;
  readonly largeTitle?: boolean;
}

export interface RouterStore {
  getState(): RouterState;
  subscribe(listener: (state: RouterState) => void): () => void;
  navigate(to: string, opts?: NavigateOptions): void;
  replace(to: string, opts?: NavigateOptions): void;
  back(): void;
  selectTab(index: number): void;
  setRootMode(next: RouterState): void;
  openSheet(entry: Omit<RouteEntry, "key"> & { key?: string }): void;
  dismissSheet(key?: string): void;
  syncFromNative(event: NativeNavEvent): void;
}

let keyCounter = 1;
function makeKey(pathname: string): string {
  return `${pathname}#${keyCounter++}`;
}

export function createMemoryRouterStore(initial: RouterState): RouterStore {
  let state: RouterState = initial;
  const listeners = new Set<(s: RouterState) => void>();

  const emit = (next: RouterState): void => {
    state = next;
    for (const fn of listeners) fn(state);
  };

  const makeEntry = (to: string, opts?: NavigateOptions): RouteEntry => ({
    key: makeKey(to),
    pathname: to,
    params: opts?.params ?? {},
    search: opts?.search ?? {},
    title: opts?.title,
    presentation: opts?.presentation ?? "push",
    headerShown: opts?.headerShown ?? true,
    largeTitle: opts?.largeTitle ?? false,
  });

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setRootMode(next) {
      emit(next);
    },
    navigate(to, opts) {
      if (opts?.presentation === "sheet") {
        this.openSheet({
          pathname: to,
          params: opts.params ?? {},
          search: opts.search ?? {},
          title: opts.title,
          presentation: "sheet",
        });
        return;
      }
      const entry = makeEntry(to, opts);
      if (state.kind === "tabs") {
        const tabs = state.tabs.map((t, idx) =>
          idx === state.activeTab ? { ...t, stack: [...t.stack, entry] } : t,
        );
        emit({ ...state, tabs });
      } else {
        emit({ ...state, stack: [...state.stack, entry] });
      }
    },
    replace(to, opts) {
      const entry = makeEntry(to, opts);
      if (state.kind === "tabs") {
        const tabs = state.tabs.map((t, idx) => {
          if (idx !== state.activeTab) return t;
          const base = t.stack.length > 0 ? t.stack.slice(0, -1) : [];
          return { ...t, stack: [...base, entry] };
        });
        emit({ ...state, tabs });
      } else {
        const base = state.stack.length > 0 ? state.stack.slice(0, -1) : [];
        emit({ ...state, stack: [...base, entry] });
      }
    },
    back() {
      if (state.sheets.length > 0) {
        emit({ ...state, sheets: state.sheets.slice(0, -1) });
        return;
      }
      if (state.kind === "tabs") {
        const tabs = state.tabs.map((t, idx) =>
          idx === state.activeTab && t.stack.length > 1 ? { ...t, stack: t.stack.slice(0, -1) } : t,
        );
        emit({ ...state, tabs });
      } else if (state.stack.length > 1) {
        emit({ ...state, stack: state.stack.slice(0, -1) });
      }
    },
    selectTab(index) {
      if (state.kind !== "tabs") return;
      const clamped = Math.max(0, Math.min(state.tabs.length - 1, index));
      if (clamped !== state.activeTab) {
        emit({ ...state, activeTab: clamped });
      }
    },
    openSheet(entry) {
      const full: RouteEntry = { ...entry, key: entry.key ?? makeKey(entry.pathname), presentation: "sheet" };
      emit({ ...state, sheets: [...state.sheets, full] });
    },
    dismissSheet(key) {
      if (state.sheets.length === 0) return;
      const next = key ? state.sheets.filter((s) => s.key !== key) : state.sheets.slice(0, -1);
      emit({ ...state, sheets: next });
    },
    syncFromNative(event) {
      switch (event.type) {
        case "navPop": {
          const keepCount = Math.max(1, event.count);
          if (state.kind === "tabs") {
            const tabs = state.tabs.map((t, idx) => {
              const target = event.tabId ? t.id === event.tabId : idx === state.activeTab;
              if (!target) return t;
              return t.stack.length > keepCount ? { ...t, stack: t.stack.slice(0, keepCount) } : t;
            });
            emit({ ...state, tabs });
          } else if (state.stack.length > keepCount) {
            emit({ ...state, stack: state.stack.slice(0, keepCount) });
          }
          break;
        }
        case "tabSelect": {
          const clamped = Math.max(0, Math.min(state.tabs.length - 1, event.index));
          if (state.kind === "tabs" && clamped !== state.activeTab) {
            emit({ ...state, activeTab: clamped });
          }
          break;
        }
        case "sheetDismiss": {
          emit({ ...state, sheets: state.sheets.filter((s) => s.key !== event.key) });
          break;
        }
      }
    },
  };
}

const RouterContext = createContext<RouterStore | null>(null);

export function RouterProvider(props: { store: RouterStore; children: ReactNode }) {
  return createElement(RouterContext.Provider, { value: props.store }, props.children);
}

export function useRouter(): RouterStore {
  const store = useContext(RouterContext);
  if (!store) throw new Error("useRouter must be used inside RouterProvider");
  return store;
}

export function useRouterState(): RouterState {
  const store = useRouter();
  const [state, setState] = useState<RouterState>(() => store.getState());
  useEffect(() => {
    setState(store.getState());
    return store.subscribe(setState);
  }, [store]);
  return state;
}

/**
 * Native `UINavigationController` bound bidirectionally to a stack of `RouteEntry`s.
 */
export function Stack(props: {
  entries: readonly RouteEntry[];
  tabId?: string;
  animated?: boolean;
  renderScreen: (entry: RouteEntry, index: number) => ReactNode;
}) {
  const router = useRouter();
  return createElement(
    "welt-navstack",
    {
      animated: props.animated ?? true,
      onNavPop: (e: { count?: number; topKey?: string }) => {
        router.syncFromNative({
          type: "navPop",
          tabId: props.tabId,
          count: e.count ?? Math.max(1, props.entries.length - 1),
          topKey: e.topKey,
        });
      },
    },
    props.entries.map((entry, idx) =>
      createElement(
        "welt-navscreen",
        {
          key: entry.key,
          screenKey: entry.key,
          barItems: entry.barItems,
          onChange: entry.onChange,
          title: entry.title ?? "",
          headerShown: entry.headerShown ?? true,
          largeTitle: entry.largeTitle ?? false,
          backTitle: entry.backTitle ?? "Back",
        },
        props.renderScreen(entry, idx),
      ),
    ),
  );
}

/**
 * Native `UITabBarController` bound bidirectionally to `RouterState.tabs`.
 */
export function Tabs(props: {
  tabs: readonly TabRouteState[];
  activeTab: number;
  renderScreen: (entry: RouteEntry, tab: TabRouteState) => ReactNode;
}) {
  const router = useRouter();
  return createElement(
    "welt-tabbar",
    {
      activeTab: props.activeTab,
      onTabSelect: (e: { index?: number }) => {
        if (typeof e.index === "number") {
          router.syncFromNative({ type: "tabSelect", index: e.index });
        }
      },
    },
    props.tabs.map((tab) =>
      createElement(
        "welt-tabitem",
        {
          key: tab.id,
          tabId: tab.id,
          title: tab.title,
          icon: tab.icon ?? "",
          badge: tab.badge ?? "",
          testID: `tab-${tab.id}`,
        },
        createElement(Stack, {
          entries: tab.stack,
          tabId: tab.id,
          renderScreen: (entry) => props.renderScreen(entry, tab),
        }),
      ),
    ),
  );
}

/**
 * Native `UISheetPresentationController` modal bound bidirectionally to `RouterState.sheets`.
 */
export function SheetOutlet(props: {
  sheets: readonly RouteEntry[];
  renderSheet: (entry: RouteEntry) => ReactNode;
}) {
  const router = useRouter();
  return createElement(
    "welt-view",
    { style: { display: "none" } },
    props.sheets.map((entry) =>
      createElement(
        "welt-sheet",
        {
          key: entry.key,
          sheetKey: entry.key,
          open: true,
          detents: ["medium", "large"],
          grabber: true,
          onDismiss: () => {
            router.syncFromNative({ type: "sheetDismiss", key: entry.key });
          },
        },
        props.renderSheet(entry),
      ),
    ),
  );
}
