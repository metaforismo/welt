import {
  Children,
  Fragment,
  Component,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
  type ReactElement,
  type Key,
} from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { createMatcher } from "../router/core/matcher.js";
import type { RouteNode, RouteTree } from "../router/core/types.js";
import { createPhoneRouter } from "./phone-router.js";
import {
  RouterProvider,
  SheetOutlet,
  Stack as NativeStack,
  Tabs as NativeTabs,
  useRouter,
  type RouteEntry,
  type RouterStore,
} from "./navigation.js";

import { Toolbar, type ToolbarItem } from "./elements.js";
export { useRouter };

interface PageModule {
  default: ComponentType<{ error?: unknown }>;
  meta?: readonly { title?: string }[] | ((context: { data: unknown }) => readonly { title?: string }[]);
}
interface AppProps {
  tree: RouteTree;
  modules: Record<string, () => Promise<PageModule>>;
  address: string;
  loadData?: (route: RouteNode, params: RouteEntry["params"], search: RouteEntry["search"]) => unknown;
  onRouter?: (router: RouterStore) => void;
}
type Tab = { id: string; label: string; href: string; icon?: string; badge?: string };
type Frame = { before?: ReactNode; after?: ReactNode; items?: Tab[] };
const OutletContext = createContext<(frame: Frame) => ReactNode>(() => null);
const Data = createContext<unknown>(undefined);
const Location = createContext<RouteEntry | null>(null);
type Report = (source: string, title?: string, priority?: number) => void;
const Heading = createContext<Report>(() => {});
const FirstHeading = createContext<string | undefined>(undefined);
const Busy = createContext(false);

export function useParams() {
  return useContext(Location)?.params ?? {};
}
export function useSearch() {
  return useContext(Location)?.search ?? {};
}
export function usePathname() {
  return useContext(Location)?.pathname ?? "/";
}
export function useLoaderData<T>() {
  return useContext(Data) as T;
}
export function useActionData() {
  return undefined;
}
export function useNavigation() {
  return { state: useContext(Busy) ? "loading" : "idle" };
}
export function Form(props: React.ComponentProps<"form">) {
  return <form {...props} />;
}
export function Link({ href, sheet, ...props }: React.ComponentProps<"a"> & { sheet?: boolean }) {
  const router = useRouter();
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented && href?.startsWith("/")) {
          event.preventDefault();
          router.navigate(href, sheet ? { presentation: "sheet" } : undefined);
        }
      }}
    />
  );
}
export function Slot(frame: Frame) {
  return useContext(OutletContext)(frame);
}
export const Outlet = Slot;
export const Tabs = Slot;
export const Stack = Slot;

function text(value: ReactNode): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (isValidElement<{ children?: ReactNode }>(value)) return text(value.props.children);
  return typeof value === "number" || typeof value === "string" ? String(value) : "";
}

function PageTitle({ children, priority }: { children?: ReactNode; priority: number }) {
  const report = useContext(Heading);
  const title = text(children);
  const heading = useContext(FirstHeading);
  const id = useId();
  useLayoutEffect(() => {
    report(id, title, priority);
  }, [report, title, priority, id]);
  useLayoutEffect(() => () => report(id), [report, id]);
  if (priority === 1 && heading && heading !== id) return <h1>{children}</h1>;
  return null;
}

// Keep native navigation at the host root while preserving siblings of the layout outlet.
export function phoneElement(type: React.ElementType, props: { children?: ReactNode }, key?: Key) {
  if (type === "title" || type === "h1")
    return (
      <PageTitle key={key} priority={type === "title" ? 2 : 1}>
        {props.children}
      </PageTitle>
    );
  if (typeof type === "string") {
    const children = Array.isArray(props.children) ? props.children : [props.children];
    const index = children.findIndex((child) => isValidElement(child) && child.type === Slot);
    if (index >= 0) {
      const slot = children[index] as ReactElement<Frame>;
      return cloneElement(slot, {
        before: (
          <>
            {Children.toArray(children.slice(0, index))}
            {slot.props.before}
          </>
        ),
        after: (
          <>
            {slot.props.after}
            {Children.toArray(children.slice(index + 1))}
          </>
        ),
      });
    }
  }
  return (Array.isArray(props.children) ? jsxs : jsx)(type, props, key);
}

class Boundary extends Component<{ children: ReactNode; fallback?: PageModule }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    const ErrorPage = this.props.fallback?.default;
    return ErrorPage ? <ErrorPage error={this.state.error} /> : <p>{this.state.error.message}</p>;
  }
}

function RouteView({
  app,
  route,
  entry,
  report,
}: {
  app: AppProps;
  route: RouteNode;
  entry: RouteEntry;
  report?: Report;
}) {
  const [result, setResult] = useState<{ page?: PageModule; data?: unknown; error?: Error }>({});
  const [loading, setLoading] = useState<PageModule>();
  const [fallback, setFallback] = useState<PageModule>();
  useEffect(() => {
    let live = true;
    const load = app.modules[route.id]!;
    if (route.loadingBoundary)
      app.modules[route.loadingBoundary]?.().then((m) => {
        if (live) setLoading(m);
      });
    if (route.errorBoundary)
      app.modules[route.errorBoundary]?.().then((m) => {
        if (live) setFallback(m);
      });
    Promise.all([load(), Promise.resolve().then(() => app.loadData?.(route, entry.params, entry.search))])
      .then(([page, data]) => {
        if (!live) return;
        const meta = typeof page.meta === "function" ? page.meta({ data }) : page.meta;
        const title = meta?.find((tag) => tag.title)?.title;
        if (title) report?.("meta", title, 3);
        setResult({ page, data });
      })
      .catch((error) => {
        if (live) setResult({ error });
      });
    return () => {
      live = false;
      report?.("meta");
    };
  }, [route, app.modules, app.loadData, entry.key, report]);
  const Page = result.page?.default ?? loading?.default;
  const ErrorPage = fallback?.default;
  if (result.error) return ErrorPage ? <ErrorPage error={result.error} /> : <p>{result.error.message}</p>;
  return (
    <Boundary fallback={fallback}>
      <Data.Provider value={result.data}>
        <Busy.Provider value={!result.page}>{Page ? <Page /> : null}</Busy.Provider>
      </Data.Provider>
    </Boundary>
  );
}

function Screen({
  app,
  entry,
  route,
  update,
}: {
  app: AppProps;
  entry: RouteEntry;
  route?: RouteNode;
  update: (key: string, title: string, priority: number) => void;
}) {
  const [sources, setSources] = useState(new Map<string, { title: string; priority: number }>());
  const report = useCallback<Report>((id, title, priority = 0) => {
    setSources((previous) => {
      const next = new Map(previous);
      if (title === undefined) next.delete(id);
      else next.set(id, { title, priority });
      return next;
    });
  }, []);
  const heading = [...sources].find(([, s]) => s.priority === 1)?.[0];
  const winner = [...sources.values()].sort((a, b) => b.priority - a.priority)[0];
  useLayoutEffect(() => {
    update(entry.key, winner?.title ?? entry.title ?? "", 0);
  }, [winner, entry.key, entry.title, update]);
  return (
    <Location.Provider value={entry}>
      <Heading.Provider value={report}>
        <FirstHeading.Provider value={heading}>
          {route ? <RouteView app={app} entry={entry} route={route} report={report} /> : <p>{entry.pathname}</p>}
        </FirstHeading.Provider>
      </Heading.Provider>
    </Location.Provider>
  );
}

export function Icon(_props: { name: string }) {
  return null;
}

function layoutBars(frame: Frame, router: RouterStore, layout?: RouteNode, tabs = !!frame.items) {
  const top: (ToolbarItem & { items?: ToolbarItem[]; side: string })[] = [];
  const bottom: ToolbarItem[] = [];
  const actions = new Map<string, () => void>();
  const onChange = ({ id }: { id: string }) => actions.get(id)?.();
  function contents(children: ReactNode, items?: ToolbarItem[]): ReactNode {
    return Children.map(children, (child) => {
      if (
        !isValidElement<
          React.ComponentProps<"a"> & { disabled?: boolean; sheet?: boolean; "data-phone"?: string }
        >(child)
      )
        return items ? null : child;
      const { type, props } = child;
      if (props["data-phone"] === "hidden") return null;
      if (props["data-phone"] === "content") return child;
      if (type === Fragment) return contents(props.children, items);
      if (type === "header" || type === "nav") return contents(props.children, top);
      if (type === "footer" && !tabs) return contents(props.children, bottom);
      if (!items) return child;
      if (type === Link || type === "a" || type === "button") {
        const id = layout?.id + ":s" + (actions.size + 1);
        let icon: string | undefined;
        Children.forEach(props.children, (c) => {
          if (isValidElement<{ name: string }>(c) && c.type === Icon) icon = c.props.name;
        });
        items.push({
          id,
          title: text(props.children) || props["aria-label"],
          icon,
          disabled: !!props.disabled,
          ...(items === top && { side: "trailing" }),
        });
        actions.set(id, () => {
          if (props.disabled) return;
          const event = {
            defaultPrevented: false,
            preventDefault() {
              this.defaultPrevented = true;
            },
            stopPropagation() {},
          };
          props.onClick?.(event as React.MouseEvent<HTMLAnchorElement>);
          if (!event.defaultPrevented && props.href)
            router.navigate(props.href, props.sheet ? { presentation: "sheet" } : undefined);
        });
        return null;
      }
      if (type === "img") return null;
      return props.children ? contents(props.children, items) : child;
    });
  }
  if ((layout as { native?: boolean })?.native) return { ...frame, top, onChange };
  const before = contents(frame.before),
    after = contents(frame.after);
  return {
    before,
    after: (
      <>
        {after}
        {bottom.length > 0 && <Toolbar items={bottom} onAction={onChange} />}
      </>
    ),
    top,
    onChange,
  };
}

type Bars = ReturnType<typeof layoutBars>;
function Nested({
  bars,
  children,
  register,
}: {
  bars: Bars;
  children: ReactNode;
  register: (bars?: Bars) => void;
}) {
  const latest = useRef(bars);
  useLayoutEffect(() => {
    latest.current = bars;
  });
  useLayoutEffect(() => {
    register({ ...bars, onChange: (e) => latest.current.onChange(e) });
    return () => register();
  }, [JSON.stringify(bars.top)]);
  return (
    <>
      {bars.before}
      {children}
      {bars.after}
    </>
  );
}

function Navigation({
  app,
  frame,
  layout,
  initial,
}: {
  app: AppProps;
  frame: Frame;
  layout?: string;
  initial: ReturnType<typeof createPhoneRouter>;
}) {
  const router = initial;
  const config = JSON.stringify(frame.items);
  useLayoutEffect(() => {
    if (frame.items) router.setTabs(frame.items);
  }, [router, config]);
  const state = useSyncExternalStore(router.subscribe, router.getState);
  const matcher = useMemo(() => createMatcher(app.tree.routes, app.tree), [app.tree]);
  const [titles, setTitles] = useState<Record<string, { title: string; priority: number }>>({});
  const update = useCallback((key: string, title: string, priority: number) => {
    setTitles((old) => (old[key] && old[key].title === title ? old : { ...old, [key]: { title, priority } }));
  }, []);
  useLayoutEffect(() => {
    app.onRouter?.(router);
  }, [router, app.onRouter]);
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    const tab = state.tabs[state.activeTab];
    if (tab && !visited.has(tab.id)) setVisited(new Set([...visited, tab.id]));
  }, [state, visited]);
  const root = layoutBars(frame, router, app.tree.layouts._layout);
  const [nestedBars, setBars] = useState<Record<string, Bars | undefined>>({});
  function named(entry: RouteEntry) {
    const groups = [root];
    for (const node of matcher.match(entry.pathname)?.layouts ?? []) {
      const bars = nestedBars[entry.key + node.id];
      if (bars) groups.push(bars);
    }
    const top = groups.flatMap((g) => g.top);
    if (top.length > 3)
      top.push({ id: "more", title: "More", side: "trailing", disabled: false, items: top.splice(3) });
    return {
      ...entry,
      title: titles[entry.key]?.title ?? entry.title,
      barItems: top.length ? JSON.stringify(top) : undefined,
      onChange: (event: { id: string }) => groups.forEach((g) => g.onChange(event)),
    };
  }
  function render(entry: RouteEntry) {
    const match = matcher.match(entry.pathname);
    const route = match?.route ?? app.tree.notFounds["+not-found"];
    let child: ReactNode = <Screen app={app} entry={entry} route={route} update={update} />;
    for (const nested of [...(match?.layouts ?? [])].reverse()) {
      if (nested.id === layout) continue;
      const outlet = child;
      child = (
        <OutletContext.Provider
          value={(inner) => (
            <Nested
              bars={layoutBars(inner, router, nested, !!frame.items)}
              register={(bars) => setBars((old) => ({ ...old, [entry.key + nested.id]: bars }))}
            >
              {outlet}
            </Nested>
          )}
        >
          <RouteView app={app} route={nested} entry={entry} />
        </OutletContext.Provider>
      );
    }
    return (
      <>
        {root.before}
        {child}
        {root.after}
      </>
    );
  }
  return (
    <RouterProvider store={router}>
      {state.kind === "tabs" ? (
        <NativeTabs
          tabs={state.tabs.map((tab, i) => ({ ...tab, stack: tab.stack.map(named) }))}
          activeTab={state.activeTab}
          renderScreen={(entry, tab) =>
            tab.id === state.tabs[state.activeTab]?.id || visited.has(tab.id) ? render(entry) : null
          }
        />
      ) : (
        <NativeStack entries={state.stack.map(named)} renderScreen={render} />
      )}
      <SheetOutlet
        sheets={state.sheets}
        renderSheet={(entry) => (
          <Screen app={app} entry={entry} route={matcher.match(entry.pathname)?.route} update={update} />
        )}
      />
    </RouterProvider>
  );
}

export function PhoneApp(app: AppProps) {
  const initial = useMemo(() => createPhoneRouter(app.tree, app.address), [app.tree, app.address]);
  const router = initial;
  const state = useSyncExternalStore(router.subscribe, router.getState);
  const root = app.tree.layouts._layout;
  const entry = useMemo(() => initial.getState().stack[0]!, [initial]);
  const active = state.sheets.at(-1) ?? (state.tabs[state.activeTab]?.stack ?? state.stack).at(-1)!;
  const navigation = (frame: Frame) => <Navigation initial={initial} app={app} frame={frame} layout={root?.id} />;
  if (!root) return navigation({});
  return (
    <RouterProvider store={router}>
      <Location.Provider value={active}>
        <OutletContext.Provider value={navigation}>
          <RouteView app={app} route={root} entry={entry} />
        </OutletContext.Provider>
      </Location.Provider>
    </RouterProvider>
  );
}
