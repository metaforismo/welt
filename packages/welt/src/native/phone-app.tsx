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
import { createPhoneRouter, type AddressOptions } from "./phone-router.js";
import {
  RouterProvider,
  SheetOutlet,
  Stack as NativeStack,
  Tabs as NativeTabs,
  useRouter,
  type RouteEntry,
  type RouterStore,
} from "./navigation.js";

import { encodeFields, type Fields } from "./html.js";
import { Toolbar, type ToolbarItem } from "./elements.js";
export { useRouter };

interface PageModule {
  phoneCache?: boolean;
  default: ComponentType<{ error?: unknown; retry?: () => void; address?: string }>;
  meta?: readonly { title?: string }[] | ((context: { data: unknown }) => readonly { title?: string }[]);
}
interface AppProps extends AddressOptions {
  tree: RouteTree;
  phone?: AddressOptions & { server?: string };
  loaderIds?: string[];
  dataModule?: () => Promise<typeof import("./phone-data.js")>;
  remote?: ReturnType<typeof remoteData>;
  modules: Record<string, () => Promise<PageModule>>;
  address: string;
  loadData?: (route: RouteNode, params: RouteEntry["params"], search: RouteEntry["search"]) => unknown;
  onRouter?: (router: ReturnType<typeof createPhoneRouter>) => void;
}
type Tab = { id: string; label: string; href: string; icon?: string; badge?: string };
type Frame = { before?: ReactNode; after?: ReactNode; items?: Tab[] };
const OutletContext = createContext<(frame: Frame) => ReactNode>(() => null);
const Data = createContext<unknown>(undefined);
const Location = createContext<RouteEntry | null>(null);
type Report = (source: string, title?: string, priority?: number) => void;
const Heading = createContext<Report>(() => {});
const FirstHeading = createContext<string | undefined>(undefined);
const Busy = createContext<RouteEntry | undefined>(undefined);
type Values = Record<string, unknown>;
function remoteData(app: AppProps, publish: (map: Values) => void) {
  let active: string;
  const saved = new Map<string, Values>();
  const records = new Map<
    string,
    { controller?: AbortController; promise: Promise<Values>; background: boolean }
  >();
  let data: ReturnType<typeof import("./phone-data.js").createPhoneData> | undefined;
  const client = async () => {
    const mod = await app.dataModule!();
    return (data ??= mod.createPhoneData({ server: app.phone!.server!, onExternal: app.onExternal }));
  };
  function drop(key: string) {
    records.get(key)?.controller?.abort();
    records.delete(key);
  }
  function load(route: RouteNode, entry: RouteEntry, background = false, fresh = false) {
    const id = (entry as RouteEntry & { routeId?: string }).routeId;
    const page = id && app.tree.byId[id];
    if (!page || !app.loaderIds?.some((k) => k === page.id || page.layouts.includes(k))) return;
    if (route.kind === "layout" && !app.loaderIds.includes(route.id)) return;
    const key = entry.key;
    let record = records.get(key);
    if (!record) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
      const update = (values: Values) => {
        if (records.get(key) === record) {
          saved.set(key, values);
          if (!background || active === key) publish(values);
        }
      };
      const promise = client().then((c) =>
        c.load(addressOf(entry), controller?.signal, update, app.modules[page.id], fresh, key, page.id),
      );
      record = { controller, promise, background };
      records.set(key, record);
      promise.then(update, () => {
        if (records.get(key) === record) drop(key);
      });
    }
    return record.promise.then((map) => map[route.id]);
  }
  function activate(key: string, keys: string[]) {
    active = key;
    for (const stored of saved.keys())
      if (!keys.includes(stored)) {
        drop(stored);
        data?.status.delete(stored);
        saved.delete(stored);
      }
    const previous = saved.get(key);
    if (previous) publish(previous);
    return () => {
      if (!records.get(key)?.background) drop(key);
    };
  }
  async function refresh(entries: readonly RouteEntry[], key?: string) {
    await Promise.all(
      entries.map(async (e) => {
        if (!saved.has(e.key)) return;
        const id = (e as RouteEntry & { routeId?: string }).routeId;
        if (!id) return;
        drop(e.key);
        await load(app.tree.byId[id]!, e, e.key !== key, true);
      }),
    );
  }
  return {
    cancel(key: string) {
      drop(key);
      saved.delete(key);
      data?.status.delete(key);
    },
    load,
    drop,
    client,
    activate,
    refresh,
    saved,
    get status() {
      return data?.status;
    },
  };
}
function request(app: AppProps, route: RouteNode, entry: RouteEntry) {
  return Promise.all([
    app.modules[route.id]!(),
    Promise.resolve().then(() =>
      route.kind === "not-found"
        ? undefined
        : app.loadData
          ? app.loadData(route, entry.params, entry.search)
          : app.remote?.load(route, entry),
    ),
  ]);
}
const Requests = createContext<{
  values: Values;
  active: string;
  pending: (f: (old?: RouteEntry) => RouteEntry | undefined) => void;
  chain: Map<string, string[]>;
  loads: Map<string, ReturnType<typeof request>>;
  app: AppProps;
}>(null!);

const online = { offline: false };
export function useOffline(): { offline: boolean; savedAt?: number } {
  const { app, active } = useContext(Requests);
  const key = useContext(Location)?.key ?? active;
  const status = app.remote?.status;
  useLayoutEffect(() => status?.custom(key), [status, key]);
  return useSyncExternalStore(status?.subscribe ?? (() => () => {}), () => status?.get(key) ?? online);
}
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
type Submit = (
  action: string,
  data: Fields | Record<string, string>,
  options?: { method?: string },
) => Promise<void>;
const Actions = createContext<{
  submit: Submit;
  data?: unknown;
  submission?: { location: { pathname: string }; formData: Fields };
}>(null!);
export function useSubmit() {
  return useContext(Actions).submit;
}
export function useActionData<T>() {
  return useContext(Actions)?.data as T;
}
export function useNavigation() {
  const location = useContext(Busy);
  const submission = useContext(Actions)?.submission;
  return submission ? { state: "submitting", ...submission } : { state: location ? "loading" : "idle", location };
}
export function Form(props: React.ComponentProps<"form">) {
  const submit = useSubmit();
  return (
    <form
      {...props}
      onSubmit={(event) => {
        props.onSubmit?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        void submit(
          typeof props.action === "string" ? props.action : "",
          (event as unknown as { formData(): Fields }).formData(),
          { method: props.method ?? "get" },
        );
      }}
    />
  );
}
export function Link({
  href,
  sheet,
  prefetch,
  ...props
}: React.ComponentProps<"a"> & { sheet?: boolean; prefetch?: boolean }) {
  const router = useRouter();
  const requests = useContext(Requests);
  const remote = requests.app.remote;
  const held = useRef<{entry:RouteEntry; timer:ReturnType<typeof setTimeout>} | undefined>(undefined);
  function cancel() {
    if (!held.current) return;
    clearTimeout(held.current.timer);
    remote?.cancel(held.current.entry.key);
    held.current = undefined;
  }
  useEffect(() => cancel,[href,remote]);
  const press = remote && prefetch !== false && href && /^\/(?!\/)/.test(href) ? {
    onPressIn() {
      cancel();
      const entry = (router as ReturnType<typeof createPhoneRouter>).prepare(href, { presentation: sheet ? "sheet" : undefined });
      const id = (entry as RouteEntry & { routeId?: string }).routeId;
      if (!id) return;
      held.current = {entry,timer:setTimeout(cancel,5000)};
      remote.load(requests.app.tree.byId[id]!,entry,true)?.catch(() => {
        if (held.current?.entry === entry) cancel();
      });
    },
    onPressCancel: cancel,
  } : {};
  return (
    <a
      {...press}
      {...props}
      href={href}
      onClick={(event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented && href && !href.startsWith("/") && requests.app.onExternal) {
          event.preventDefault();
          requests.app.onExternal(href);
        }
        if (!event.defaultPrevented && href?.startsWith("/")) {
          event.preventDefault();
          const prepared = held.current?.entry;
          if (held.current) clearTimeout(held.current.timer);
          held.current = undefined;
          const options = {
            prepared,
            presentation: sheet ? ("sheet" as const) : undefined,
            preload: prefetch
              ? (entry: RouteEntry & { routeId?: string }) => {
                  const route = requests.app.tree.byId[entry.routeId!];
                  if (route) requests.loads.set(entry.key, request(requests.app, route, entry));
                }
              : undefined,
          };
          router.navigate(href, options);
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
      const siblings = children.map((child, i) =>
        isValidElement(child) && child.key === null ? cloneElement(child, { key: i }) : child,
      );
      return cloneElement(slot, {
        before: (
          <>
            {siblings.slice(0, index)}
            {slot.props.before}
          </>
        ),
        after: (
          <>
            {slot.props.after}
            {siblings.slice(index + 1)}
          </>
        ),
      });
    }
  }
  return (Array.isArray(props.children) ? jsxs : jsx)(type, props, key);
}

class Boundary extends Component<{ children: ReactNode; fail: (error: Error) => ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    return this.state.error ? this.props.fail(this.state.error) : this.props.children;
  }
}

function addressOf(entry: RouteEntry) {
  const search = Object.entries(entry.search)
    .map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value))
    .join("&");
  return entry.pathname + (search ? "?" + search : "");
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
  type Result = { page?: PageModule; data?: unknown; error?: Error };
  const [result, setResult] = useState<Result>({});
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState<PageModule>();
  const [fallback, setFallback] = useState<PageModule>();
  const router = useRouter();
  const { active, pending, chain, loads, values } = useContext(Requests);
  const key = entry.key;
  useEffect(() => {
    let live = true;
    app.modules[route.errorBoundary ?? "+error"]?.().then((m) => {
      if (live) setFallback(m);
    });
    return () => {
      live = false;
    };
  }, [route, app.modules]);
  const waiting = (!report || active === key) && !result.page && !result.error;
  useEffect(() => {
    if (!waiting) return;
    let live = true,
      until = 0;
    if (report) pending(() => entry);
    const timer = setTimeout(async () => {
      const mod = await app.modules[route.loadingBoundary!]?.();
      if (live && mod) {
        until = Date.now() + 300;
        setLoading(mod);
      }
    }, 150);
    const done = (value: Result) => {
      clearTimeout(timer);
      const finish = () => {
        if (live) setResult(value);
      };
      if (until > Date.now()) setTimeout(finish, until - Date.now());
      else finish();
    };
    async function run() {
      try {
        const load = (report && loads.get(key)) || request(app, route, entry);
        if (report) loads.delete(key);
        const [page, data] = await load;
        if (!live) return;
        if (app.remote?.status?.outdated.has(key)) return done({ page });
        const meta = typeof page.meta === "function" ? page.meta({ data }) : page.meta;
        const title = meta?.find((t) => t.title)?.title;
        if (title) report?.("meta", title, 3);
        done({ page, data });
      } catch (reason) {
        if (!live) return;
        const current = router.getState();
        const top = current.sheets.at(-1) ?? (current.tabs[current.activeTab]?.stack ?? current.stack).at(-1);
        if (report && top?.key !== key) return;
        const error = reason as Error & { to: string; [k: symbol]: boolean };
        if (error?.[Symbol.for("welt.notFound")]) {
          const missing = app.modules[route.notFoundBoundary ?? "+not-found"];
          if (missing) return done({ page: await missing() });
        }
        if (error?.[Symbol.for("welt.redirect")]) {
          const path = [...(chain.get(key) ?? [entry.pathname]), error.to];
          if (path.length <= 6 && /^\/(?!\/)/.test(error.to) && !/[\\\r\n\0]/.test(error.to)) {
            router.replace(error.to);
            const state = router.getState();
            chain.set((state.tabs[state.activeTab]?.stack ?? state.stack).at(-1)!.key, path);
            return;
          }
          done({ error: new Error(path.join(" -> ")) });
          return;
        }
        done({ error: error instanceof Error ? error : new Error(String(error)) });
      }
    }
    void run();
    return () => {
      live = false;
      clearTimeout(timer);
      if (report) pending((old) => (old?.key === key ? undefined : old));
    };
  }, [waiting, attempt, key, route, app.modules, app.loadData]);
  useEffect(
    () => () => {
      report?.("meta");
      chain.delete(key);
    },
    [key, report],
  );
  const sending = useRef(false);
  const [action, setAction] = useState<unknown>();
  const [submission, setSubmission] = useState<{ location: { pathname: string }; formData: Fields }>();
  const [failure, setFailure] = useState<{ error: Error; retry: () => void }>();
  const submit: Submit = async (action, data, options) => {
    if (sending.current) return;
    const url = action || addressOf(entry);
    const formData =
      typeof data.entries === "function"
        ? (data as Fields)
        : {
            entries: () => Object.entries(data).values(),
            get: (key: string) => (data as Record<string, string>)[key] ?? null,
          };
    sending.current = true;
    setFailure(undefined);
    try {
      if (options?.method?.toLowerCase() === "get") {
        const search = encodeFields(formData);
        router.navigate(url.split("?")[0] + (search ? "?" + search : ""));
        return;
      }
      setSubmission({ location: { pathname: url.split("?")[0]! }, formData });
      if (!app.remote) throw Error("The server could not be reached.");
      const result = await (await app.remote.client()).submit(url, formData);
      if (result.external) return;
      if (result.__weltRedirect) router.navigate(result.__weltRedirect);
      const state = router.getState();
      const entries = [...state.stack, ...state.tabs.flatMap((tab) => tab.stack), ...state.sheets];
      if (result.__weltRedirect) {
        const top = state.sheets.at(-1) ?? (state.tabs[state.activeTab]?.stack ?? state.stack).at(-1);
        void app.remote.refresh(entries.filter((e) => e.key !== top?.key)).catch(() => {});
        return;
      }
      await app.remote.refresh(entries, key);
      setAction(result.actionData);
    } catch (error) {
      setFailure({ error: error as Error, retry: () => void submit(action, data, options) });
    } finally {
      sending.current = false;
      setSubmission(undefined);
    }
  };
  function fail(error: Error, resend?: () => void) {
    const retry = () => {
      app.remote?.drop(key);
      setLoading(undefined);
      setResult({});
      setAttempt(attempt + 1);
    };
    const ErrorPage = fallback?.default;
    if (ErrorPage) return <ErrorPage error={error} retry={resend ?? retry} />;
    return (
      <>
        <p>
          {resend
            ? error.message
            : process.env.NODE_ENV === "production"
              ? "This screen could not be opened."
              : error.message + " " + route.file}
        </p>
        <button onClick={resend ?? retry}>Try again</button>
      </>
    );
  }
  const status = app.remote?.status;
  if (report && status?.outdated.has(key)) return <status.Update />;
  const Notice = status?.Notice;
  const Page = result.page?.default ?? loading?.default;
  if (result.error) return fail(result.error);
  return (
    <Boundary key={attempt} fail={fail}>
      <Data.Provider
        value={
          route.kind === "layout"
            ? (values[route.id] ?? result.data)
            : (app.remote?.saved.get(key)?.[route.id] ?? result.data)
        }
      >
        <Actions.Provider value={{ submit, data: action, submission }}>
          {report && result.page && Notice && (
            <Notice id={key} active={active === key} retry={() => app.remote!.refresh([entry], key)} />
          )}
          {Page ? <Page address={addressOf(entry)} /> : null}
          {failure && fail(failure.error, failure.retry)}
        </Actions.Provider>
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

export function PhoneApp(props: AppProps) {
  const [values, publish] = useState<Values>({});
  const [remote] = useState(() => (props.dataModule && !props.loadData ? remoteData(props, publish) : undefined));
  const app = { ...props.phone, ...props, remote };
  const initial = useMemo(() => createPhoneRouter(app.tree, app.address, app), [app.tree, app.address]);
  const router = initial;
  const state = useSyncExternalStore(router.subscribe, router.getState);
  const root = app.tree.layouts._layout;
  const entry = useMemo(() => initial.getState().stack[0]!, [initial]);
  const active = state.sheets.at(-1) ?? (state.tabs[state.activeTab]?.stack ?? state.stack).at(-1)!;
  useLayoutEffect(() => {
    return remote?.activate(
      active.key,
      [...state.stack, ...state.tabs.flatMap((tab) => tab.stack), ...state.sheets].map((e) => e.key),
    );
  }, [active.key, remote]);
  const navigation = (frame: Frame) => <Navigation initial={initial} app={app} frame={frame} layout={root?.id} />;
  const [location, pending] = useState<RouteEntry>();
  const [cache] = useState(() => ({
    chain: new Map<string, string[]>(),
    loads: new Map<string, ReturnType<typeof request>>(),
  }));
  return (
    <Requests.Provider value={{ ...cache, app, values, active: active.key, pending }}>
      <Busy.Provider value={location}>
        {!root ? (
          navigation({})
        ) : (
          <RouterProvider store={router}>
            <Location.Provider value={active}>
              <OutletContext.Provider value={navigation}>
                <RouteView app={app} route={root} entry={entry} />
              </OutletContext.Provider>
            </Location.Provider>
          </RouterProvider>
        )}
      </Busy.Provider>
    </Requests.Provider>
  );
}
