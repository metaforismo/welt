import {
  Children,
  Component,
  cloneElement,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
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
type Tab = { id: string; label: string; href: string; icon?: string };
type Frame = { before?: ReactNode; after?: ReactNode; items?: Tab[] };
const OutletContext = createContext<(frame: Frame) => ReactNode>(() => null);
const Data = createContext<unknown>(undefined);
const Location = createContext<RouteEntry | null>(null);
const Heading = createContext<(title: string, priority: number) => void>(() => {});
const FirstHeading = createContext<{ first?: string; claim: (id: string) => void } | null>(null);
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
    if (priority === 1) heading?.claim(id);
    report(title, priority);
  }, [report, title, priority, heading, id]);
  if (priority === 1 && (!heading || (heading.first && heading.first !== id))) return <h1>{children}</h1>;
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
  report?: (title: string, priority: number) => void;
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
        if (title) report?.(title, 3);
        setResult({ page, data });
      })
      .catch((error) => {
        if (live) setResult({ error });
      });
    return () => {
      live = false;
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
  const [first, setFirst] = useState<string>();
  const heading = useMemo(() => ({ first, claim: (id: string) => setFirst((value) => value ?? id) }), [first]);
  const report = useCallback(
    (title: string, priority: number) => update(entry.key, title, priority),
    [entry.key, update],
  );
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

function Navigation({
  app,
  frame,
  layout,
  initial,
  bind,
}: {
  app: AppProps;
  frame: Frame;
  layout?: string;
  initial: RouterStore;
  bind: (router: RouterStore) => void;
}) {
  const tabs = frame.items;
  const tabConfig = JSON.stringify(tabs);
  const router = useMemo(
    () =>
      !tabs
        ? initial
        : createPhoneRouter(app.tree, app.address, {
            tabs: tabs?.map((item) => ({
              id: item.id,
              title: item.label,
              initialUrl: item.href,
              icon: item.icon,
            })),
          }),
    [app.tree, app.address, tabConfig, initial],
  );
  const state = useSyncExternalStore(router.subscribe, router.getState);
  const matcher = useMemo(() => createMatcher(app.tree.routes, app.tree), [app.tree]);
  const [titles, setTitles] = useState<Record<string, { title: string; priority: number }>>({});
  const update = useCallback((key: string, title: string, priority: number) => {
    setTitles((old) => (old[key] && old[key].priority >= priority ? old : { ...old, [key]: { title, priority } }));
  }, []);
  useLayoutEffect(() => {
    bind(router);
    app.onRouter?.(router);
  }, [bind, router, app.onRouter]);
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    const tab = state.tabs[state.activeTab];
    if (tab && !visited.has(tab.id)) setVisited(new Set([...visited, tab.id]));
  }, [state, visited]);
  const named = (entry: RouteEntry) => ({ ...entry, title: titles[entry.key]?.title ?? entry.title });
  function render(entry: RouteEntry) {
    const match = matcher.match(entry.pathname);
    const route = match?.route ?? app.tree.notFounds["+not-found"];
    let child: ReactNode = <Screen app={app} entry={entry} route={route} update={update} />;
    for (const nested of [...(match?.layouts ?? [])].reverse()) {
      if (nested.id === layout) continue;
      const outlet = child;
      child = (
        <OutletContext.Provider value={() => outlet}>
          <RouteView app={app} route={nested} entry={entry} />
        </OutletContext.Provider>
      );
    }
    return (
      <>
        {frame.before}
        {child}
        {frame.after}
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
  const [router, bind] = useState(initial);
  const state = useSyncExternalStore(router.subscribe, router.getState);
  const root = app.tree.layouts._layout;
  const entry = initial.getState().stack[0]!;
  const active = state.sheets.at(-1) ?? (state.tabs[state.activeTab]?.stack ?? state.stack).at(-1)!;
  const navigation = (frame: Frame) => (
    <Navigation initial={initial} bind={bind} app={app} frame={frame} layout={root?.id} />
  );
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
