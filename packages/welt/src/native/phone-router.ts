import { createMatcher, matchSegments } from "../router/core/matcher.js";
import { splitUrl, splitPathname } from "../router/core/safety.js";
import { buildRouteEntry, type CreateRouterStoreOptions } from "../router/core/store.js";
import type { RouteTree, RouteNode } from "../router/core/types.js";
import { createMemoryRouterStore, type NavigateOptions, type RouteEntry, type RouterStore } from "./navigation.js";

export interface AddressOptions {
  scheme?: string;
  domains?: readonly string[];
  webOnly?: readonly string[];
  onExternal?: (url: string) => void;
}
export type PhoneRouterOptions = Pick<CreateRouterStoreOptions, "tabs" | "initialTab"> & AddressOptions;

export function openAddress(url: unknown, { scheme, domains }: AddressOptions) {
  try {
    if (typeof url === "string" && url.length <= 2048 && !/[\s\\\0]/.test(url)) {
      const match = /^([a-z][\w+.-]*):\/\/([^/?#:@]*)([/?#].*|$)$/i.exec(url);
      if (match) {
        const [, protocol, host, tail] = match;
        const custom = protocol === scheme && !/^(https?|javascript|data|file)$/i.test(protocol!);
        const path = custom
          ? "/" + host + tail
          : protocol === "https" && host && domains?.includes(host)
            ? tail
            : "";
        const address = custom && !host ? tail : path;
        if (address && local(address)) {
          const decoded = decodeURIComponent(address);
          if (local(decoded) && !decoded.split(/[/?#]/).includes("..")) return address;
        }
      }
    }
  } catch {}
  if (process.env.NODE_ENV !== "production") console.warn("Invalid app address");
  return null;
}

type PhoneTab = { id: string; label: string; href: string; icon?: string; badge?: string };

function local(address: string) {
  return (
    typeof address === "string" &&
    address.startsWith("/") &&
    !address.startsWith("//") &&
    !/[\\\r\n\0]/.test(address)
  );
}

export function createPhoneRouter(
  tree: RouteTree & { webSegments?: RouteNode["segments"][] },
  address: string,
  options: PhoneRouterOptions = {},
): RouterStore & { prepare(url: string, opts?: NavigateOptions): RouteEntry; onOpen(url: string): void; setTabs(items: readonly PhoneTab[]): void } {
  const matcher = createMatcher(tree.routes, tree);
  let sequence = 0;
  function entry(url: string, opts?: NavigateOptions) {
    const { pathname } = splitUrl(url);
    const match = matcher.match(pathname);
    const { entry } = buildRouteEntry("phone-" + ++sequence, url, {
      ...opts,
      params: Object.fromEntries(
        Object.entries({ ...match?.params, ...opts?.params }).filter(
          (pair): pair is [string, string] => pair[1] !== undefined,
        ),
      ),
      title: opts?.title ?? (match ? undefined : url),
      presentation: opts?.presentation ?? (match?.route.isSheet ? "sheet" : "push"),
    });
    return { ...entry, routeId: match?.route.id };
  }

  let tabs = options.tabs?.map((tab) => ({ ...tab, stack: [entry(tab.initialUrl)] })) ?? [];
  function tabFor(path: string) {
    let index = -1;
    let length = -1;
    for (const [i, tab] of tabs.entries()) {
      const root = tab.stack[0]!.pathname;
      if ((path === root || path.startsWith(root + "/")) && root.length > length) {
        index = i;
        length = root.length;
      }
    }
    return index;
  }

  function external(path: string) {
    const domain = options.domains?.[0];
    const { pathname } = splitUrl(path);
    const parts = domain && splitPathname(pathname);
    if (
      !parts ||
      !(
        tree.webSegments?.some((segments) => matchSegments(segments, parts)) ??
        options.webOnly?.includes(pathname)
      )
    )
      return false;
    options.onExternal?.("https://" + domain + path);
    return true;
  }
  function start(path: string) {
    const target = entry(path);
    const sheet = target.presentation === "sheet";
    const activeTab = Math.max(
      0,
      tabFor(target.pathname) < 0 ? Math.min(options.initialTab ?? 0, tabs.length - 1) : tabFor(target.pathname),
    );
    const stack: RouteEntry[] = tabs[activeTab]?.stack.slice(0, 1) ?? [];
    const parts = target.pathname.split("/");
    for (let i = 2; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join("/");
      const route = matcher.match(prefix)?.route;
      if (route && !route.isSheet && prefix !== stack.at(-1)?.pathname) stack.push(entry(prefix));
    }
    if (!sheet) {
      if (target.pathname === stack.at(-1)?.pathname) stack.pop();
      stack.push(target);
    } else if (!stack.length) stack.push(entry("/"));

    return {
      target,
      sheet,
      state: {
        kind: tabs.length ? ("tabs" as const) : ("stack" as const),
        stack: tabs.length ? [] : stack,
        tabs: tabs.map((tab, i) => (i === activeTab ? { ...tab, stack } : tab)),
        activeTab,
        sheets: sheet ? [target] : [],
      },
    };
  }
  const path = local(address) ? address : openAddress(address, options);
  const { target, sheet, state } = start(path && !external(path) ? path : "/");
  const router = createMemoryRouterStore(state);

  function visit(to: string, opts?: NavigateOptions & { prepared?: RouteEntry; preload?: (entry: RouteEntry) => void }, replace = false) {
    if (!local(to) || external(to)) return;
    const next = opts?.prepared ?? entry(to, opts);
    if (next.presentation === "sheet" || next.presentation === "fullScreen") {
      opts?.preload?.(next);
      router.openSheet(next);
      return;
    }
    const state = router.getState();
    const index = tabFor(next.pathname);
    const activeTab = index < 0 ? state.activeTab : index;
    const previous = state.tabs[activeTab]?.stack ?? state.stack;
    const same = (e: RouteEntry) =>
      e.pathname === next.pathname && JSON.stringify(e.search) === JSON.stringify(next.search);
    if (!replace && !state.sheets.length && activeTab === state.activeTab && same(previous.at(-1)!)) return;
    const stack =
      !replace && index >= 0 && same(previous[0]!)
        ? previous.slice(0, 1)
        : replace || next.presentation === "replace"
          ? [...previous.slice(0, -1), next]
          : [...previous, next];
    if (stack.at(-1) === next) opts?.preload?.(next);
    router.setRootMode(
      state.kind === "tabs"
        ? {
            ...state,
            sheets: [],
            activeTab,
            tabs: state.tabs.map((tab, i) => (i === activeTab ? { ...tab, stack } : tab)),
          }
        : { ...state, sheets: [], stack },
    );
  }

  return {
    ...router,
    prepare: entry,
    onOpen(url) {
      const path = openAddress(url, options);
      if (path && !external(path)) router.setRootMode(start(path).state);
    },
    setTabs(items) {
      const state = router.getState();
      if (!items.length) return;
      const selected = state.tabs[state.activeTab]?.id;
      tabs = items.map(({ id, label, href, icon, badge }) => ({
        id,
        title: label,
        initialUrl: href,
        icon,
        badge,
        stack: [entry(href)],
      }));
      const activeTab = Math.max(0, selected ? tabs.findIndex((t) => t.id === selected) : tabFor(target.pathname));
      const next = tabs.map((tab, i) => {
        const old = state.tabs.find((t) => t.id === tab.id);
        const stack = old?.stack ?? (!selected && i === activeTab && !sheet ? state.stack : tab.stack);
        if (!selected && i === activeTab && stack[0]?.pathname !== tab.initialUrl)
          return { ...tab, stack: [...tab.stack, ...stack] };
        return { ...tab, stack };
      });
      router.setRootMode({ ...state, kind: "tabs", tabs: next, activeTab, stack: [] });
    },
    navigate: (to, opts) => visit(to, opts),
    replace: (to, opts) => visit(to, opts, true),
    openSheet(item) {
      if (local(item.pathname)) router.openSheet(entry(item.pathname, { ...item, presentation: "sheet" }));
    },
  };
}
