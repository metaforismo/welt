import { linking } from "../device/linking.js";
import { RouterProvider, type RouterStore } from "./navigation.js";
import { WireElementKind, type WeltStyleObject, type WireElementKindValue } from "./wire.js";
import { cssToNative } from "./css.js";
import type { NativeEnvironment, NativeNodeInstance } from "./renderer.js";

export interface HtmlNativeMapping {
  readonly htmlTag: string;
  readonly kind: WireElementKindValue;
  readonly defaultRole?: string;
  readonly defaultStyle?: WeltStyleObject;
  readonly textStyle?: string;
  readonly block?: boolean;
  readonly note: string;
}

function heading(level: number, textStyle: string, fontSize: number, fontWeight: number): HtmlNativeMapping {
  return { htmlTag: "h" + level, kind: WireElementKind.Text, defaultRole: "header", textStyle,
    defaultStyle: { fontSize, fontWeight }, note: "Heading " + level };
}

export const HTML_ELEMENT_TABLE: Readonly<Record<string, HtmlNativeMapping>> = {
  h1: heading(1, "largeTitle", 34, 700),
  h2: heading(2, "title1", 28, 700),
  h3: heading(3, "title2", 22, 700),
  h4: heading(4, "title3", 20, 600),
  h5: heading(5, "headline", 17, 600),
  h6: heading(6, "subheadline", 15, 400),
  u: { htmlTag: "u", kind: WireElementKind.Text, defaultStyle: { textDecoration: "underline" }, note: "Underline" },
  s: { htmlTag: "s", kind: WireElementKind.Text, defaultStyle: { textDecoration: "line-through" }, note: "Strike" },
  mark: { htmlTag: "mark", kind: WireElementKind.Text, defaultStyle: { backgroundColor: "#ffe680" }, note: "Highlight" },
  br: { htmlTag: "br", kind: WireElementKind.Text, note: "Line break" },
  div: { htmlTag: "div", kind: WireElementKind.View, note: "Container UIView" },
  section: { htmlTag: "section", kind: WireElementKind.View, note: "Section container UIView" },
  main: { htmlTag: "main", kind: WireElementKind.View, defaultRole: "main", note: "Main content container" },
  article: { htmlTag: "article", defaultRole: "article", kind: WireElementKind.View, note: "Article container" },
  header: { htmlTag: "header", kind: WireElementKind.View, defaultRole: "banner", note: "Header container" },
  footer: { htmlTag: "footer", kind: WireElementKind.View, defaultRole: "contentinfo", note: "Footer container" },
  nav: { htmlTag: "nav", kind: WireElementKind.View, defaultRole: "navigation", note: "Navigation container" },
  aside: { htmlTag: "aside", defaultRole: "complementary", kind: WireElementKind.View, note: "Aside container" },
  form: { htmlTag: "form", kind: WireElementKind.View, note: "Form container" },
  ul: { htmlTag: "ul", kind: WireElementKind.View, defaultRole: "list", note: "List container" },
  ol: { htmlTag: "ol", kind: WireElementKind.View, defaultRole: "list", note: "Ordered list container" },
  li: { htmlTag: "li", kind: WireElementKind.View, note: "List item container" },
  figure: { htmlTag: "figure", kind: WireElementKind.View, note: "Figure container" },
  figcaption: { htmlTag: "figcaption", kind: WireElementKind.Text, note: "Caption text" },
  p: { htmlTag: "p", block: true, kind: WireElementKind.Text, note: "Paragraph UILabel" },
  span: { htmlTag: "span", kind: WireElementKind.Text, note: "Inline text span" },
  label: { htmlTag: "label", kind: WireElementKind.Text, note: "Label text" },
  small: { htmlTag: "small", kind: WireElementKind.Text, defaultStyle: { fontSize: 13 }, note: "Small text" },
  strong: { htmlTag: "strong", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  b: { htmlTag: "b", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  em: { htmlTag: "em", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  i: { htmlTag: "i", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  code: { htmlTag: "code", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Monospace code" },
  pre: { htmlTag: "pre", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Preformatted monospace" },
  a: { htmlTag: "a", defaultStyle: { textDecoration: "underline" }, kind: WireElementKind.Text, defaultRole: "link", note: "Hyperlink text" },
  img: { htmlTag: "img", kind: WireElementKind.Image, defaultRole: "image", note: "Native UIImageView" },
  button: { htmlTag: "button", kind: WireElementKind.Button, defaultRole: "button", note: "Native UIButton" },
  input: { htmlTag: "input", kind: WireElementKind.TextField, note: "Maps by type: checkbox->Switch, range->Slider, date/time->DatePicker, else TextField" },
  textarea: { htmlTag: "textarea", kind: WireElementKind.TextArea, note: "Native UITextView" },
  select: { htmlTag: "select", kind: WireElementKind.Picker, note: "Native Picker control" },
  dialog: { htmlTag: "dialog", kind: WireElementKind.Sheet, note: "Native modal Sheet or Alert" },
};

type Props = Record<string, unknown>;

// React supplies the owning fiber as the fifth host creation argument.
export interface HostFiber {
  readonly _debugStack?: Error;
  readonly return?: HostFiber;
  readonly type?: unknown;
  readonly pendingProps?: { store?: RouterStore; style?: WeltStyleObject };
}

function holdsBlock(children: unknown): boolean {
  if (Array.isArray(children)) return children.some(holdsBlock);
  if (!children || typeof children !== "object" || !("type" in children)) return false;
  const entry = typeof children.type === "string" ? HTML_ELEMENT_TABLE[children.type] : undefined;
  return !entry || entry.kind !== WireElementKind.Text || !!entry.block || !!entry.textStyle;
}

export function htmlMapping(tag: string, props: Props): HtmlNativeMapping | undefined {
  if (!Object.hasOwn(HTML_ELEMENT_TABLE, tag)) return undefined;
  const entry = HTML_ELEMENT_TABLE[tag]!;
  if ((tag === "a" || tag === "button") && holdsBlock(props.children)) {
    return { ...entry, kind: WireElementKind.Pressable, defaultStyle: undefined };
  }
  return entry;
}

const fixes: Record<string, string> = { svg: "<Icon>", canvas: "<Canvas>", iframe: "<WebView>",
  object: "<WebView>", embed: "<WebView>", script: "a module", style: "the style prop" };

export function reportUnsupported(tag: string, fiber: HostFiber | undefined, dev: boolean, seen: Set<string>) {
  const location = sourceLocation(fiber);
  const key = dev ? location + tag : tag;
  if (seen.has(key)) return;
  seen.add(key);
  const fix = Object.hasOwn(fixes, tag) ? fixes[tag] : "<View>";
  console.error(`WELT_UNSUPPORTED_HTML ${location} Cannot draw <${tag}> on this phone. Use ${fix}.`);
}

const routers = new WeakMap<NativeNodeInstance, RouterStore>();
export function registerLink(node: NativeNodeInstance, fiber?: HostFiber) {
  for (let parent = fiber?.return; parent; parent = parent.return) {
    if (parent.type === RouterProvider && parent.pendingProps?.store) {
      routers.set(node, parent.pendingProps.store);
      return;
    }
  }
}

function follow(node: NativeNodeInstance) {
  const href = node.props.href;
  if (typeof href !== "string" || !href) return;
  if (!/[\x00-\x20\\]/.test(href) && !href.startsWith("//")) {
    if (/^(https:\/\/[^/]+|mailto:.+|tel:.+)/i.test(href)) {
      void linking({ action: "openUrl", url: href }).then(result => {
        if (!result.ok || !result.value) console.warn("WELT_LINK_FAILED Cannot open this address.");
      });
      return;
    }
    const router = routers.get(node);
    if (router && !/^[^/?#]*:/.test(href)) {
      router.navigate(href);
      return;
    }
  }
  console.warn("WELT_LINK_FAILED Use an app route under RouterProvider, https, mailto or tel.");
}

export function click(node: NativeNodeInstance, payload: Props): boolean {
  const path: NativeNodeInstance[] = [];
  for (let current: NativeNodeInstance | null = node; current; current = current.parent) {
    if (current.props.disabled || current.omitted) return false;
    path.push(current);
  }
  let stopped = false;
  const event = { ...payload, type: "click", target: node.props, currentTarget: node.props,
    defaultPrevented: false,
    preventDefault() { event.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
  };
  for (const current of path) {
    event.currentTarget = current.props;
    current.handlers.get("press")?.(event);
    if (stopped) break;
  }
  const link = path.find(item => item.tag === "a");
  if (link && !event.defaultPrevented) follow(link);
  return true;
}


function sourceLocation(fiber?: HostFiber): string {
  return fiber?._debugStack?.stack?.split("\n").find(line =>
    !line.includes("node_modules/") && /\.[cm]?[jt]sx?:\d+:\d+/.test(line)
  )?.match(/([^/\\\s()]+\.[cm]?[jt]sx?:\d+):\d+/)?.[1] ?? "unknown:0";
}

export function phoneStyle(style: WeltStyleObject | null, env: NativeEnvironment, reported: Set<string>,
  fiber: HostFiber | undefined, instance?: NativeNodeInstance): WeltStyleObject {
  if (!style) return {};
  const parents: [string, unknown][] = [];
  if (instance) {
    for (let p = instance.parent; p; p = p.parent) parents.push([p.tag, p.props.style]);
  } else {
    // At creation React has built the child before its native parent.
    for (let p = fiber?.return; p; p = p.return) {
      if (typeof p.type === "string") parents.push([p.type, p.pendingProps?.style]);
    }
  }
  const context = {
    dark: env.colorScheme === "dark", rootFontSize: 17 * (env.fontScale || 1), fontSize: 17,
    color: "label" as string | number, width: undefined as number | undefined, height: undefined as number | undefined,
    onUnknown(_name: string) {},
  };
  for (const [tag, raw] of parents.reverse()) {
    const inherited: WeltStyleObject = { ...htmlMapping(tag,{})?.defaultStyle };
    for (const item of [raw].flat(4)) {
      if (item && typeof item === "object") Object.assign(inherited, item);
    }
    const values = cssToNative({ fontSize: inherited.fontSize, color: inherited.color,
      width: inherited.width, height: inherited.height },context);
    if (typeof values.fontSize === "number") context.fontSize = values.fontSize;
    if (values.color != null) context.color = values.color;
    for (const key of ["width","height"] as const) {
      const size = values[key];
      const base = context[key];
      context[key] = typeof size === "number" ? size :
        typeof size === "string" && size.endsWith("%") && base !== undefined ? base * parseFloat(size) / 100 : undefined;
    }
  }
  context.onUnknown = name => {
    if (!env.isDev) return;
    const location = sourceLocation(fiber);
    const key = "css:" + location.split(":")[0] + ":" + name;
    if (reported.has(key)) return;
    reported.add(key);
    console.warn(`WELT_UNSUPPORTED_CSS ${location} Cannot draw ${name}. Use a supported phone style.`);
  };
  return cssToNative(style,context);
}
