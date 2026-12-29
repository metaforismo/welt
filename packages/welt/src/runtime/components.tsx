import React, {
  Component,
  Suspense,
  use,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type FormHTMLAttributes,
  type ImgHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  OutletContext,
  RouterContext,
  ScreenVisibilityContext,
  useRouter,
} from "./context.js";
import { applyMetaToDocument, type MetaDescriptor } from "./meta.js";

export function Slot(): ReactNode {
  return useContext(OutletContext);
}

export const Outlet = Slot;

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  readonly href: string;
  readonly replace?: boolean;
  readonly prefetch?: "intent" | "hover" | "viewport" | "none";
  readonly viewTransition?: boolean;
  readonly sheet?: boolean;
}

function isExternalHref(href: string): boolean {
  return /^(https?:|mailto:|tel:|\/\/)/i.test(href);
}

export function Link({
  href,
  replace = false,
  prefetch = "intent",
  viewTransition = false,
  sheet = false,
  onClick,
  onMouseEnter,
  onFocus,
  onPointerDown,
  target,
  children,
  ...rest
}: LinkProps): ReactNode {
  const router = useContext(RouterContext);
  const ref = useRef<HTMLAnchorElement | null>(null);

  const triggerPrefetch = useCallback(() => {
    if (!router || prefetch === "none" || isExternalHref(href)) return;
    router.prefetch(href);
  }, [router, prefetch, href]);

  useEffect(() => {
    if (prefetch !== "viewport" || !ref.current || typeof IntersectionObserver === "undefined") {
      return;
    }
    const el = ref.current;
    const obs = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        triggerPrefetch();
        obs.disconnect();
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [prefetch, triggerPrefetch]);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (target && target !== "_self") ||
      isExternalHref(href) ||
      !router
    ) {
      return;
    }
    event.preventDefault();
    void router.navigate(href, { replace, viewTransition, sheet });
  };

  return (
    <a
      ref={ref}
      href={href}
      target={target}
      onClick={handleClick}
      onMouseEnter={(e) => {
        onMouseEnter?.(e);
        if (prefetch === "intent" || prefetch === "hover") triggerPrefetch();
      }}
      onFocus={(e) => {
        onFocus?.(e);
        if (prefetch === "intent") triggerPrefetch();
      }}
      onPointerDown={(e) => {
        onPointerDown?.(e);
        if (prefetch === "intent") triggerPrefetch();
      }}
      {...rest}
    >
      {children}
    </a>
  );
}

export interface FormProps extends Omit<FormHTMLAttributes<HTMLFormElement>, "method"> {
  readonly method?: "get" | "post" | "put" | "patch" | "delete" | "GET" | "POST";
  readonly action?: string;
}

export function Form({
  method = "post",
  action,
  onSubmit,
  children,
  ...rest
}: FormProps): ReactNode {
  const router = useContext(RouterContext);
  const lowerMethod = method.toLowerCase();
  const htmlMethod = lowerMethod === "get" ? "get" : "post";

  const handleSubmit: NonNullable<FormHTMLAttributes<HTMLFormElement>["onSubmit"]> = (
    event,
  ): void => {
    onSubmit?.(event);
    if (event.defaultPrevented || !router) return;
    event.preventDefault();
    const form = event.currentTarget;
    const native = event.nativeEvent as SubmitEvent | undefined;
    let submitter: HTMLElement | null =
      native && "submitter" in native && native.submitter instanceof HTMLElement
        ? native.submitter
        : null;
    if (
      !submitter &&
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement &&
      form.contains(document.activeElement) &&
      (document.activeElement instanceof HTMLButtonElement ||
        (document.activeElement instanceof HTMLInputElement &&
          document.activeElement.type === "submit"))
    ) {
      submitter = document.activeElement;
    }
    let formData: FormData;
    try {
      formData = submitter ? new FormData(form, submitter) : new FormData(form);
    } catch {
      formData = new FormData(form);
    }
    // Safari 16.0-16.3 silently ignores the 2nd argument to FormData(form, submitter).
    if (
      submitter &&
      (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) &&
      submitter.name &&
      !formData.getAll(submitter.name).includes(submitter.value)
    ) {
      formData.append(submitter.name, submitter.value);
    }
    const targetUrl = action ?? router.location.pathname + router.location.search;
    if (lowerMethod === "get") {
      const sp = new URLSearchParams();
      for (const [k, v] of formData.entries()) {
        if (typeof v === "string") sp.append(k, v);
      }
      const base = targetUrl.split("?")[0] ?? "/";
      const qs = sp.toString();
      void router.navigate(qs ? `${base}?${qs}` : base);
      return;
    }
    if (lowerMethod !== "post") {
      formData.set("_method", lowerMethod.toUpperCase());
    }
    void router.submitAction(targetUrl, formData, lowerMethod.toUpperCase());
  };

  return (
    <form method={htmlMethod} action={action} onSubmit={handleSubmit} {...rest}>
      {lowerMethod !== "get" && lowerMethod !== "post" ? (
        <input type="hidden" name="_method" value={lowerMethod.toUpperCase()} />
      ) : null}
      {children}
    </form>
  );
}

export interface AwaitProps<T> {
  readonly resolve: Promise<T> | T;
  readonly fallback?: ReactNode;
  readonly errorElement?: ReactNode | ((error: unknown) => ReactNode);
  readonly children: (value: T) => ReactNode;
}

function isPromiseLike<T>(value: unknown): value is Promise<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function AwaitResolver<T>({
  resolve,
  children,
}: {
  readonly resolve: Promise<T> | T;
  readonly children: (value: T) => ReactNode;
}): ReactNode {
  const value = isPromiseLike<T>(resolve) ? use(resolve) : resolve;
  return children(value);
}

export function Await<T>({
  resolve,
  fallback = null,
  errorElement,
  children,
}: AwaitProps<T>): ReactNode {
  const content = (
    <Suspense fallback={fallback}>
      <AwaitResolver resolve={resolve}>{children}</AwaitResolver>
    </Suspense>
  );
  if (!errorElement) return content;
  return (
    <InlineErrorBoundary fallback={errorElement}>{content}</InlineErrorBoundary>
  );
}

interface InlineErrorBoundaryProps {
  readonly fallback: ReactNode | ((error: unknown) => ReactNode);
  readonly children: ReactNode;
}

interface InlineErrorBoundaryState {
  readonly error: unknown;
}

class InlineErrorBoundary extends Component<
  InlineErrorBoundaryProps,
  InlineErrorBoundaryState
> {
  override state: InlineErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): InlineErrorBoundaryState {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error !== null) {
      return typeof this.props.fallback === "function"
        ? this.props.fallback(this.state.error)
        : this.props.fallback;
    }
    return this.props.children;
  }
}

export interface RouteErrorBoundaryProps {
  readonly resetKey: string;
  readonly fallback: (error: unknown, reset: () => void) => ReactNode;
  readonly children: ReactNode;
}

interface RouteErrorBoundaryState {
  readonly error: unknown;
  readonly resetKey: string;
}

export class RouteErrorBoundary extends Component<
  RouteErrorBoundaryProps,
  RouteErrorBoundaryState
> {
  override state: RouteErrorBoundaryState = {
    error: null,
    resetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(error: unknown): Partial<RouteErrorBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(
    props: RouteErrorBoundaryProps,
    state: RouteErrorBoundaryState,
  ): Partial<RouteErrorBoundaryState> | null {
    if (props.resetKey !== state.resetKey) {
      return { error: null, resetKey: props.resetKey };
    }
    return null;
  }

  override render(): ReactNode {
    if (this.state.error !== null) {
      return this.props.fallback(this.state.error, () => {
        this.setState({ error: null });
      });
    }
    return this.props.children;
  }
}

export interface StackProps {
  readonly title?: string;
  readonly className?: string;
  readonly children?: ReactNode;
}

export function Stack({ title, className, children }: StackProps): ReactNode {
  const router = useContext(RouterContext);
  const canBack = router ? router.state.stack.index > 0 || router.state.sheets.length > 0 : false;
  return (
    <div data-welt-stack="true" className={className}>
      {title || canBack ? (
        <header data-welt-stack-header="true">
          {canBack && router ? (
            <button type="button" onClick={() => router.back()} aria-label="Back">
              Back
            </button>
          ) : null}
          {title ? <span>{title}</span> : null}
        </header>
      ) : null}
      {children ?? <Slot />}
    </div>
  );
}

export interface TabItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
}

export interface TabsProps {
  readonly items: readonly TabItem[];
  readonly className?: string;
  readonly children?: ReactNode;
}

/**
 * Web Tabs navigator that preserves each visited tab's React subtree and state
 * across tab switches, while setting ScreenVisibilityContext to "hidden" on inactive tabs.
 */
export function Tabs({ items, className, children }: TabsProps): ReactNode {
  const router = useRouter();
  const slotContent = useContext(OutletContext);
  const outlet = children ?? slotContent;
  const pathname = router.location.pathname;

  const activeId = resolveActiveTabId(items, pathname);
  const cacheRef = useRef<Map<string, ReactNode>>(new Map());
  const [, setVersion] = useState(0);

  // Update the active tab's rendered element while keeping previously visited tabs mounted.
  cacheRef.current.set(activeId, outlet);

  useEffect(() => {
    setVersion((v) => v + 1);
  }, [activeId]);

  return (
    <div data-welt-tabs="true" className={className}>
      <nav role="tablist" aria-label="Main tabs" data-welt-tabbar="true">
        {items.map((item) => {
          const selected = item.id === activeId;
          return (
            <Link
              key={item.id}
              href={item.href}
              role="tab"
              aria-selected={selected}
              data-welt-tab={item.id}
              data-active={selected ? "true" : "false"}
            >
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div data-welt-tab-panels="true">
        {items.map((item) => {
          const panel = cacheRef.current.get(item.id);
          if (!panel) return null;
          const active = item.id === activeId;
          return (
            <div
              key={item.id}
              role="tabpanel"
              data-welt-tabpanel={item.id}
              hidden={!active}
              style={active ? undefined : { display: "none" }}
            >
              <ScreenVisibilityContext.Provider value={active ? "focused" : "hidden"}>
                {panel}
              </ScreenVisibilityContext.Provider>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function resolveActiveTabId(items: readonly TabItem[], pathname: string): string {
  let best = items[0]?.id ?? "default";
  let bestLen = -1;
  for (const item of items) {
    const base = item.href === "/" ? "/" : item.href.replace(/\/+$/, "");
    if (
      pathname === base ||
      (base !== "/" && pathname.startsWith(base + "/")) ||
      (base === "/" && bestLen < 0)
    ) {
      if (base.length > bestLen) {
        bestLen = base.length;
        best = item.id;
      }
    }
  }
  return best;
}

export interface SplitProps {
  readonly sidebar: ReactNode;
  readonly className?: string;
  readonly children?: ReactNode;
}

export function Split({ sidebar, className, children }: SplitProps): ReactNode {
  return (
    <div
      data-welt-split="true"
      className={className}
      style={{ display: "grid", gridTemplateColumns: "minmax(220px, 280px) 1fr" }}
    >
      <aside data-welt-split-sidebar="true">{sidebar}</aside>
      <main data-welt-split-detail="true">{children ?? <Slot />}</main>
    </div>
  );
}

export interface HeadProps {
  readonly title?: string;
  readonly description?: string;
  readonly meta?: readonly MetaDescriptor[];
}

export function Head({ title, description, meta }: HeadProps): ReactNode {
  useEffect(() => {
    const list: MetaDescriptor[] = [];
    if (title) list.push({ title });
    if (description) list.push({ name: "description", content: description });
    if (meta) list.push(...meta);
    if (list.length > 0) applyMetaToDocument(list);
  }, [title, description, meta]);
  return null;
}

export interface SheetDialogProps {
  readonly onDismiss: () => void;
  readonly children: ReactNode;
}

export function SheetDialog({ onDismiss, children }: SheetDialogProps): ReactNode {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <div
      data-welt-sheet-backdrop="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <dialog
        open
        aria-modal="true"
        data-welt-sheet="true"
        style={{
          position: "relative",
          margin: 0,
          maxWidth: "min(560px, 92vw)",
          width: "100%",
          borderRadius: 12,
          border: "1px solid rgba(128,128,128,0.25)",
          padding: 20,
          background: "#fff",
          color: "#111",
        }}
      >
        <button
          type="button"
          aria-label="Close sheet"
          data-welt-sheet-close="true"
          onClick={onDismiss}
          style={{ position: "absolute", top: 12, right: 12 }}
        >
          Close
        </button>
        {children}
      </dialog>
    </div>
  );
}

export interface ImageProps
  extends Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "width" | "height"> {
  readonly src: string;
  readonly alt: string;
  readonly width: number;
  readonly height: number;
  readonly sizes?: string;
  readonly widths?: readonly number[];
  readonly srcBuilder?: (src: string, width: number) => string;
  readonly priority?: boolean;
}

/**
 * Responsive image component that reserves intrinsic dimensions to prevent layout shift (CLS),
 * generates `srcSet` when `widths` are provided, and enforces `alt` at the type level.
 */
export function Image({
  src,
  alt,
  width,
  height,
  sizes,
  widths,
  srcBuilder,
  srcSet,
  priority = false,
  loading,
  decoding = "async",
  style,
  ...rest
}: ImageProps): ReactNode {
  const computedSrcSet =
    srcSet ??
    (widths && widths.length > 0
      ? widths
          .map((w) => {
            const url = srcBuilder
              ? srcBuilder(src, w)
              : `${src}${src.includes("?") ? "&" : "?"}w=${w}`;
            return `${url} ${w}w`;
          })
          .join(", ")
      : undefined);

  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      sizes={sizes ?? (computedSrcSet ? `(max-width: ${width}px) 100vw, ${width}px` : undefined)}
      srcSet={computedSrcSet}
      loading={loading ?? (priority ? "eager" : "lazy")}
      decoding={decoding}
      style={{ maxWidth: "100%", height: "auto", aspectRatio: `${width} / ${height}`, ...style }}
      {...rest}
    />
  );
}

export interface FontFaceOptions {
  readonly family: string;
  readonly src: string;
  readonly weight?: string | number;
  readonly style?: "normal" | "italic";
  readonly display?: "swap" | "optional" | "fallback";
  readonly fallbackFamily?: string;
  readonly sizeAdjust?: string;
  readonly ascentOverride?: string;
  readonly descentOverride?: string;
  readonly lineGapOverride?: string;
}

/**
 * Generates `@font-face` CSS with metric-matched fallback descriptors (`size-adjust`,
 * `ascent-override`, `descent-override`) so custom fonts load without layout jump.
 */
export function fontFaceCss(options: FontFaceOptions): string {
  const safeFamily = options.family.replace(/["\\]/g, "");
  const format = options.src.endsWith(".woff2")
    ? "woff2"
    : options.src.endsWith(".woff")
      ? "woff"
      : "truetype";
  const main = `@font-face {
  font-family: "${safeFamily}";
  src: url("${options.src.replace(/["\\]/g, "")}") format("${format}");
  font-weight: ${options.weight ?? "100 900"};
  font-style: ${options.style ?? "normal"};
  font-display: ${options.display ?? "swap"};
}`;

  if (!options.fallbackFamily) return main;
  const fbName = `${safeFamily} Fallback`;
  const overrides = [
    options.sizeAdjust ? `  size-adjust: ${options.sizeAdjust};` : null,
    options.ascentOverride ? `  ascent-override: ${options.ascentOverride};` : null,
    options.descentOverride ? `  descent-override: ${options.descentOverride};` : null,
    options.lineGapOverride ? `  line-gap-override: ${options.lineGapOverride};` : null,
  ]
    .filter(Boolean)
    .join("\n");

  return `${main}
@font-face {
  font-family: "${fbName}";
  src: local("${options.fallbackFamily.replace(/["\\]/g, "")}");
${overrides}
}`;
}
