export type TargetKind = "client" | "server" | "shared" | "ios" | "android";

export type SupportStatus = "supported" | "unsupported";

export interface CapabilityEntry {
  readonly id: string;
  readonly symbol: string;
  readonly kind: "module" | "global" | "hook" | "export";
  readonly support: Readonly<Record<TargetKind, SupportStatus>>;
  readonly suggestion: string;
}

/**
 * Single source of truth for API availability across targets.
 * Both `welt check` and the test suite read this exact table.
 */
export const CAPABILITY_TABLE: readonly CapabilityEntry[] = [
  {
    id: "welt/server",
    symbol: "welt/server",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Move server helpers into a loader, action, +api route, or *.server.ts module.",
  },
  {
    id: "server-only",
    symbol: "server-only",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Import server-only modules only inside server routes, loaders, actions, or *.server.ts files.",
  },
  {
    id: "node:fs",
    symbol: "node:fs",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Use node:fs only on the server or in *.server.ts; use welt/device files on phone.",
  },
  {
    id: "node:child_process",
    symbol: "node:child_process",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Use node:child_process only in server-only code.",
  },
  {
    id: "node:http",
    symbol: "node:http",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Use standard fetch() in shared and client code.",
  },
  {
    id: "node:crypto",
    symbol: "node:crypto",
    kind: "module",
    support: { client: "unsupported", server: "supported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Use Web Crypto (crypto.subtle / crypto.randomUUID) in client and edge code.",
  },
  {
    id: "dom:window",
    symbol: "window",
    kind: "global",
    support: { client: "supported", server: "unsupported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Guard window access inside useEffect() or a *.client.ts module.",
  },
  {
    id: "dom:document",
    symbol: "document",
    kind: "global",
    support: { client: "supported", server: "unsupported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Guard document access inside useEffect() or use Welt metadata and router hooks.",
  },
  {
    id: "dom:localStorage",
    symbol: "localStorage",
    kind: "global",
    support: { client: "supported", server: "unsupported", shared: "unsupported", ios: "unsupported", android: "unsupported" },
    suggestion: "Access localStorage inside useEffect() on web, or use cookies/loaders for server state.",
  },
  {
    id: "react:useState",
    symbol: "useState",
    kind: "hook",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "Remove `export const client = false` on pages that use interactive React state.",
  },
  {
    id: "react:useEffect",
    symbol: "useEffect",
    kind: "hook",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "Remove `export const client = false` on pages that run client effects.",
  },
  {
    id: "react:useReducer",
    symbol: "useReducer",
    kind: "hook",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "Remove `export const client = false` on pages that manage client reducer state.",
  },
  {
    id: "react:useLayoutEffect",
    symbol: "useLayoutEffect",
    kind: "hook",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "Remove `export const client = false` on pages that use layout effects.",
  },
  {
    id: "web:fetch",
    symbol: "fetch",
    kind: "global",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "Standard fetch() is available on every target.",
  },
  {
    id: "welt:router",
    symbol: "welt/router/core",
    kind: "module",
    support: { client: "supported", server: "supported", shared: "supported", ios: "supported", android: "supported" },
    suggestion: "welt/router/core is pure JavaScript and works on every target.",
  },
  {
    id: "welt/device",
    symbol: "welt/device",
    kind: "module",
    support: { client: "supported", server: "unsupported", shared: "unsupported", ios: "supported", android: "supported" },
    suggestion: "Move welt/device imports into client components, useEffect(), or *.client.ts modules.",
  },
] as const;

export function getCapability(idOrSymbol: string): CapabilityEntry | undefined {
  return CAPABILITY_TABLE.find((c) => c.id === idOrSymbol || c.symbol === idOrSymbol);
}

export function isSupportedOnTarget(idOrSymbol: string, target: TargetKind): boolean {
  const entry = getCapability(idOrSymbol);
  if (!entry) return true;
  return entry.support[target] === "supported";
}
