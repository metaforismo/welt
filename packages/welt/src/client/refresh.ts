/**
 * Minimal clean-room React Fast Refresh runtime for Vite 8's built-in Oxc JSX refresh transform.
 * Uses React 19's renderer hook (`scheduleRefresh` / `setRefreshHandler`) on
 * `__REACT_DEVTOOLS_GLOBAL_HOOK__` with zero third-party runtime dependencies.
 * Never included in production builds.
 */

interface Family {
  current: unknown;
}

interface SignatureInfo {
  readonly key: string;
  readonly forceReset: boolean;
  readonly getCustomHooks?: () => readonly unknown[];
  fullKey?: string;
}

interface ReactRefreshRenderer {
  scheduleRefresh?: (
    root: unknown,
    update: { readonly updatedFamilies: Set<Family>; readonly staleFamilies: Set<Family> },
  ) => void;
  setRefreshHandler?: (handler: (type: unknown) => Family | undefined) => void;
}

interface DevToolsHook {
  supportsFiber?: boolean;
  inject: (renderer: ReactRefreshRenderer) => number;
  onCommitFiberRoot?: (rendererID: number, root: unknown, ...rest: unknown[]) => void;
  onCommitFiberUnmount?: (rendererID: number, fiber: unknown) => void;
  onPostCommitFiberRoot?: (rendererID: number, root: unknown) => void;
  renderers?: Map<number, ReactRefreshRenderer>;
  __weltInstalled?: boolean;
}

interface RefreshRuntimeState {
  readonly familiesByID: Map<string, Family>;
  readonly familiesByType: WeakMap<object, Family>;
  readonly signaturesByType: WeakMap<object, SignatureInfo>;
  readonly mountedRenderers: Map<number, ReactRefreshRenderer>;
  readonly mountedRoots: Map<number, Set<unknown>>;
  pendingUpdates: Array<readonly [Family, unknown]>;
  scheduled: boolean;
}

const STATE_KEY = "__WELT_REFRESH_STATE__";

function getState(): RefreshRuntimeState {
  const g = globalThis as unknown as Record<string, RefreshRuntimeState | undefined>;
  let st = g[STATE_KEY];
  if (!st) {
    st = {
      familiesByID: new Map<string, Family>(),
      familiesByType: new WeakMap<object, Family>(),
      signaturesByType: new WeakMap<object, SignatureInfo>(),
      mountedRenderers: new Map<number, ReactRefreshRenderer>(),
      mountedRoots: new Map<number, Set<unknown>>(),
      pendingUpdates: [],
      scheduled: false,
    };
    g[STATE_KEY] = st;
  }
  return st;
}

const state = getState();
const {
  familiesByID,
  familiesByType,
  signaturesByType,
  mountedRenderers,
  mountedRoots,
} = state;

function isRegistrable(type: unknown): type is object {
  return (typeof type === "function" || (typeof type === "object" && type !== null));
}

function resolveFamily(type: unknown): Family | undefined {
  if (!isRegistrable(type)) return undefined;
  return familiesByType.get(type);
}

function computeFullKey(sig: SignatureInfo | undefined): string {
  if (!sig) return "";
  if (sig.fullKey !== undefined) return sig.fullKey;
  let fullKey = sig.key;
  if (sig.getCustomHooks) {
    try {
      const hooks = sig.getCustomHooks();
      for (const h of hooks) {
        if (isRegistrable(h)) {
          const nested = signaturesByType.get(h);
          if (nested) fullKey += "\n" + computeFullKey(nested);
        }
      }
    } catch {
      fullKey += "\n<error>";
    }
  }
  sig.fullKey = fullKey;
  return fullKey;
}

export function injectIntoGlobalHook(globalObj: Record<string, unknown>): void {
  const existing = globalObj.__REACT_DEVTOOLS_GLOBAL_HOOK__ as DevToolsHook | undefined;
  if (existing?.__weltInstalled) return;

  let nextRendererId = 1;
  const renderers = existing?.renderers ?? new Map<number, ReactRefreshRenderer>();

  const registerRenderer = (id: number, renderer: ReactRefreshRenderer): void => {
    mountedRenderers.set(id, renderer);
    if (!mountedRoots.has(id)) mountedRoots.set(id, new Set());
    renderer.setRefreshHandler?.(resolveFamily);
  };

  if (existing) {
    for (const [id, r] of renderers.entries()) {
      registerRenderer(id, r);
    }
    const origInject = existing.inject?.bind(existing);
    const origCommit = existing.onCommitFiberRoot?.bind(existing);
    existing.inject = (renderer: ReactRefreshRenderer): number => {
      const id = origInject ? origInject(renderer) : nextRendererId++;
      registerRenderer(id, renderer);
      return id;
    };
    existing.onCommitFiberRoot = (rendererID: number, root: unknown, ...rest: unknown[]): void => {
      let set = mountedRoots.get(rendererID);
      if (!set) {
        set = new Set();
        mountedRoots.set(rendererID, set);
      }
      set.add(root);
      origCommit?.(rendererID, root, ...rest);
    };
    existing.__weltInstalled = true;
    return;
  }

  const hook: DevToolsHook = {
    supportsFiber: true,
    renderers,
    __weltInstalled: true,
    inject(renderer: ReactRefreshRenderer): number {
      const id = nextRendererId++;
      renderers.set(id, renderer);
      registerRenderer(id, renderer);
      return id;
    },
    onCommitFiberRoot(rendererID: number, root: unknown): void {
      let set = mountedRoots.get(rendererID);
      if (!set) {
        set = new Set();
        mountedRoots.set(rendererID, set);
      }
      set.add(root);
    },
    onCommitFiberUnmount(): void {
      // No-op required by React DevTools hook interface.
    },
    onPostCommitFiberRoot(): void {
      // No-op required by React DevTools hook interface.
    },
  };
  globalObj.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
}

export function register(type: unknown, id: string): void {
  if (!isRegistrable(type)) return;
  let family = familiesByID.get(id);
  if (!family) {
    family = { current: type };
    familiesByID.set(id, family);
    familiesByType.set(type, family);
    return;
  }
  if (family.current !== type) {
    familiesByType.set(type, family);
    state.pendingUpdates.push([family, type]);
  }
}

export function createSignatureFunctionForTransform(): <T>(
  type?: T,
  key?: string,
  forceReset?: boolean,
  getCustomHooks?: () => readonly unknown[],
) => T | undefined {
  let savedType: unknown;
  let hasCustomHooks = false;
  let didCollectHooks = false;

  return function signature<T>(
    type?: T,
    key?: string,
    forceReset?: boolean,
    getCustomHooks?: () => readonly unknown[],
  ): T | undefined {
    if (type !== undefined && key !== undefined) {
      savedType = type;
      hasCustomHooks = typeof getCustomHooks === "function";
      if (isRegistrable(type)) {
        signaturesByType.set(type, {
          key,
          forceReset: Boolean(forceReset),
          getCustomHooks,
        });
      }
      return type;
    }
    if (hasCustomHooks && !didCollectHooks && isRegistrable(savedType)) {
      didCollectHooks = true;
      computeFullKey(signaturesByType.get(savedType));
    }
    return undefined;
  };
}

export function performReactRefresh(): void {
  if (state.pendingUpdates.length === 0) return;
  const updates = state.pendingUpdates;
  state.pendingUpdates = [];

  const updatedFamilies = new Set<Family>();
  const staleFamilies = new Set<Family>();

  for (const [family, nextType] of updates) {
    const prevType = family.current;
    family.current = nextType;
    const prevSig = isRegistrable(prevType) ? signaturesByType.get(prevType) : undefined;
    const nextSig = isRegistrable(nextType) ? signaturesByType.get(nextType) : undefined;
    const prevKey = computeFullKey(prevSig);
    const nextKey = computeFullKey(nextSig);
    if (nextSig?.forceReset || prevKey !== nextKey) {
      staleFamilies.add(family);
    } else {
      updatedFamilies.add(family);
    }
  }

  for (const [id, renderer] of mountedRenderers.entries()) {
    const roots = mountedRoots.get(id);
    if (!roots || !renderer.scheduleRefresh) continue;
    for (const root of roots) {
      renderer.scheduleRefresh(root, { updatedFamilies, staleFamilies });
    }
  }
}

export function enqueueUpdate(): void {
  if (state.scheduled) return;
  state.scheduled = true;
  queueMicrotask(() => {
    state.scheduled = false;
    performReactRefresh();
  });
}

export const REFRESH_PREAMBLE = `
import * as __wr from "/@welt-refresh";
__wr.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
`;
