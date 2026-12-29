import type { RenderMode, RouteConfigNode } from "./types.js";

export interface RouteHelperOptions {
  readonly mode?: Exclude<RenderMode, "api">;
}

export function index(file: string, options?: RouteHelperOptions): RouteConfigNode {
  return {
    kind: "page",
    path: "",
    file,
    isIndex: true,
    ...(options?.mode ? { mode: options.mode } : {}),
  };
}

export function route(
  path: string,
  file: string,
  options?: RouteHelperOptions,
): RouteConfigNode {
  return {
    kind: "page",
    path,
    file,
    isIndex: false,
    ...(options?.mode ? { mode: options.mode } : {}),
  };
}

export function sheet(
  path: string,
  file: string,
  options?: RouteHelperOptions,
): RouteConfigNode {
  return {
    kind: "sheet",
    path,
    file,
    isIndex: false,
    ...(options?.mode ? { mode: options.mode } : {}),
  };
}

export function api(path: string, file: string): RouteConfigNode {
  return {
    kind: "api",
    path,
    file,
    mode: "api",
    isIndex: false,
  };
}

export function layout(
  file: string,
  children: readonly RouteConfigNode[],
  options?: RouteHelperOptions & { readonly path?: string },
): RouteConfigNode {
  return {
    kind: "layout",
    file,
    path: options?.path ?? "",
    children,
    ...(options?.mode ? { mode: options.mode } : {}),
  };
}

export function group(
  name: string,
  children: readonly RouteConfigNode[],
  options?: RouteHelperOptions,
): RouteConfigNode {
  return {
    kind: "group",
    name,
    path: "",
    children,
    ...(options?.mode ? { mode: options.mode } : {}),
  };
}

export function middleware(
  file: string,
  children: readonly RouteConfigNode[],
): RouteConfigNode {
  return {
    kind: "middleware",
    file,
    path: "",
    children,
  };
}

export function notFound(file: string): RouteConfigNode {
  return { kind: "not-found", file };
}

export function errorBoundary(file: string): RouteConfigNode {
  return { kind: "error", file };
}

export function loading(file: string): RouteConfigNode {
  return { kind: "loading", file };
}

export function defineRoutes(
  entries: readonly RouteConfigNode[],
): readonly RouteConfigNode[] {
  return entries;
}
