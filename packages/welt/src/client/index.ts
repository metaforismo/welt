import React from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import type { RouteTree } from "../router/core/types.js";
import {
  WeltApp,
  type RouteModule,
  type RouteModuleLoader,
  type WeltClientPayload,
} from "../runtime/app.js";

export interface MountWeltClientOptions {
  readonly tree: RouteTree;
  readonly modules: Readonly<Record<string, RouteModule>>;
  readonly lazyModules?: Readonly<Record<string, RouteModuleLoader>>;
  readonly zeroJsRouteIds?: readonly string[];
  readonly containerId?: string;
  readonly devMode?: boolean;
}

export async function mountWeltClient(options: MountWeltClientOptions): Promise<void> {
  const container = document.getElementById(options.containerId ?? "welt-root");
  if (!container) return;

  const payload: WeltClientPayload = window.__WELT_DATA__ ?? {
    buildId: "client",
    pathname: window.location.pathname,
    search: window.location.search,
    routeId: null,
    loaderData: {},
  };

  const preloaded: Record<string, RouteModule> = { ...options.modules };
  if (options.lazyModules) {
    const needed = new Set<string>();
    if (payload.routeId) {
      needed.add(payload.routeId);
      const node = options.tree.byId[payload.routeId];
      if (node) {
        for (const l of node.layouts) needed.add(l);
        if (node.errorBoundary) needed.add(node.errorBoundary);
        if (node.notFoundBoundary) needed.add(node.notFoundBoundary);
        if (node.loadingBoundary) needed.add(node.loadingBoundary);
      }
    } else {
      for (const id of Object.keys(options.tree.notFounds)) needed.add(id);
      for (const id of Object.keys(options.tree.layouts)) needed.add(id);
    }

    await Promise.all(
      [...needed].map(async (id) => {
        if (!preloaded[id] && options.lazyModules?.[id]) {
          preloaded[id] = await options.lazyModules[id]!();
        }
      }),
    );
  }

  const element = React.createElement(WeltApp, {
    tree: options.tree,
    modules: preloaded,
    lazyModules: options.lazyModules,
    zeroJsRouteIds: options.zeroJsRouteIds,
    initialPayload: payload,
    isServer: false,
    devMode: options.devMode ?? false,
  });

  if (container.hasAttribute("data-welt-ssr") && container.childNodes.length > 0) {
    hydrateRoot(container, element);
  } else {
    createRoot(container).render(element);
  }
  container.setAttribute("data-welt-hydrated", "1");
}

export { WeltApp, type RouteModule, type RouteModuleLoader, type WeltClientPayload };
