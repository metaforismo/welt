import { useEffect, useState, type ComponentType, type ReactNode } from "react";

type RefreshRenderFn = (props: Record<string, unknown>) => ReactNode;

interface RefreshEntry {
  impl: RefreshRenderFn;
  listeners: Set<() => void>;
}

const registry = new Map<string, RefreshEntry>();

/**
 * Wraps a React function component in a stable proxy identity so hot module updates over the
 * local dev socket invoke the new render body on the SAME fiber without losing `useState`,
 * `useReducer`, or `useRef` state.
 */
export function registerRefreshComponent<P extends object>(
  id: string,
  Component: ComponentType<P>,
): ComponentType<P> {
  const cast = Component as unknown as RefreshRenderFn;
  const existing = registry.get(id);
  if (existing) {
    existing.impl = cast;
    for (const notify of existing.listeners) {
      notify();
    }
    return makeProxy<P>(id, existing);
  }
  const entry: RefreshEntry = { impl: cast, listeners: new Set() };
  registry.set(id, entry);
  return makeProxy<P>(id, entry);
}

function makeProxy<P extends object>(id: string, entry: RefreshEntry): ComponentType<P> {
  const RefreshProxy = (props: P): ReactNode => {
    const [, setTick] = useState(0);
    useEffect(() => {
      const listener = (): void => setTick((t) => t + 1);
      entry.listeners.add(listener);
      return () => {
        entry.listeners.delete(listener);
      };
    }, []);
    return entry.impl(props as unknown as Record<string, unknown>);
  };
  RefreshProxy.displayName = `RefreshProxy(${id})`;
  return RefreshProxy;
}

/**
 * Updates a previously registered component by ID (called when the dev socket delivers a
 * `fast_refresh` payload), preserving mounted hook state.
 */
export function updateRefreshComponent<P extends object>(id: string, nextImpl: ComponentType<P>): boolean {
  const entry = registry.get(id);
  if (!entry) return false;
  entry.impl = nextImpl as unknown as RefreshRenderFn;
  for (const notify of entry.listeners) {
    notify();
  }
  return true;
}

export function getRegisteredRefreshIds(): string[] {
  return Array.from(registry.keys());
}

/**
 * Installs the global `__weltApplyHotUpdate` hook invoked by the iOS host's `WeltDevClient`
 * whenever the Mac dev server sends a fast-refresh module update over the local socket.
 */
export function installFastRefreshRuntime(): void {
  const g = globalThis as Record<string, unknown>;
  g["__weltRefresh"] = {
    register: registerRefreshComponent,
    update: updateRefreshComponent,
  };
  g["__weltApplyHotUpdate"] = (moduleId: string, code: string, _hash: string): boolean => {
    try {
      const runner = new Function("exports", "__weltRefresh", code) as (
        exp: Record<string, unknown>,
        refresh: { register: typeof registerRefreshComponent; update: typeof updateRefreshComponent },
      ) => void;
      const moduleExports: Record<string, unknown> = {};
      runner(moduleExports, { register: registerRefreshComponent, update: updateRefreshComponent });
      let updated = false;
      for (const [exportName, val] of Object.entries(moduleExports)) {
        if (typeof val === "function") {
          const fullId = `${moduleId}#${exportName}`;
          if (updateRefreshComponent(fullId, val as ComponentType<Record<string, unknown>>)) {
            updated = true;
          } else if (updateRefreshComponent(exportName, val as ComponentType<Record<string, unknown>>)) {
            updated = true;
          }
        }
      }
      return updated;
    } catch (err) {
      const report = g["__weltReportError"] as
        | ((msg: string, file: string, line: number, col: number, stack: string) => void)
        | undefined;
      const e = err instanceof Error ? err : new Error(String(err));
      report?.(e.message, moduleId, 0, 0, e.stack ?? "");
      return false;
    }
  };
}
