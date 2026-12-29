import { linking } from "../device/linking.js";
import { RouterProvider, type RouterStore } from "./navigation.js";
import { WireElementKind, type WeltStyleObject, type WireElementKindValue } from "./wire.js";
import { cssToNative, StyleDependency } from "./css.js";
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
  li: { htmlTag: "li", kind: WireElementKind.View, defaultRole: "listitem", defaultStyle: { flexDirection: "row" }, note: "List item container" },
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
  table: { htmlTag: "table", kind: WireElementKind.View, defaultRole: "table", note: "HTML table" },
  caption: { htmlTag: "caption", kind: WireElementKind.Text, note: "HTML caption" },
  thead: { htmlTag: "thead", kind: WireElementKind.View, note: "HTML thead" },
  tbody: { htmlTag: "tbody", kind: WireElementKind.View, note: "HTML tbody" },
  tfoot: { htmlTag: "tfoot", kind: WireElementKind.View, note: "HTML tfoot" },
  tr: { htmlTag: "tr", kind: WireElementKind.View, defaultRole: "row", defaultStyle: { flexDirection: "row" }, note: "HTML tr" },
  th: { htmlTag: "th", kind: WireElementKind.View, defaultRole: "header", defaultStyle: { fontWeight: 600, flexGrow: 1, flexBasis: 0 }, note: "HTML th" },
  td: { htmlTag: "td", kind: WireElementKind.View, defaultRole: "cell", defaultStyle: { flexGrow: 1, flexBasis: 0 }, note: "HTML td" },
  dl: { htmlTag: "dl", kind: WireElementKind.View, note: "HTML dl" },
  dt: { htmlTag: "dt", kind: WireElementKind.Text, defaultStyle: { fontWeight: 600 }, note: "HTML dt" },
  dd: { htmlTag: "dd", kind: WireElementKind.View, defaultStyle: { marginLeft: 16 }, note: "HTML dd" },
  blockquote: { htmlTag: "blockquote", kind: WireElementKind.View, defaultStyle: { paddingLeft: 16, borderLeftWidth: 3, borderColor: "separator" }, note: "HTML blockquote" },
  hr: { htmlTag: "hr", kind: WireElementKind.View, defaultRole: "separator", defaultStyle: { marginVertical: 8, backgroundColor: "separator" }, note: "HTML hr" },
  time: { htmlTag: "time", kind: WireElementKind.Text, note: "HTML time" },
  output: { htmlTag: "output", kind: WireElementKind.Text, defaultRole: "status", note: "HTML output" },
  details: { htmlTag: "details", kind: WireElementKind.View, note: "HTML details" },
  summary: { htmlTag: "summary", kind: WireElementKind.Pressable, defaultRole: "button", defaultStyle: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, note: "HTML summary" },
  progress: { htmlTag: "progress", kind: WireElementKind.ProgressView, defaultRole: "progressbar", note: "HTML progress" },
  meter: { htmlTag: "meter", kind: WireElementKind.Gauge, defaultRole: "meter", note: "HTML meter" },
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
  const summary = path.find(item => item.tag === "summary");
  if (summary && !event.defaultPrevented) summary.toggle?.();
  const link = path.find(item => item.tag === "a");
  if (link && !event.defaultPrevented) follow(link);
  return true;
}


export function sourceLocation(fiber?: HostFiber): string {
  return fiber?._debugStack?.stack?.split("\n").find(line =>
    !line.includes("node_modules/") && /\.[cm]?[jt]sx?:\d+:\d+/.test(line)
  )?.match(/([^/\\\s()]+\.[cm]?[jt]sx?:\d+):\d+/)?.[1] ?? "unknown:0";
}

const initial: WeltStyleObject = {
  color: "label", fontFamily: "system-ui", fontSize: 17, fontStyle: "normal", fontWeight: 400,
  letterSpacing: 0, lineHeight: 0, textAlign: "natural", direction: "ltr",
};
const inheritedKeys = Object.keys(initial);
const controls = new Set(["button", "input", "textarea", "select"]);

interface Resolved {
  epoch: number;
  text: WeltStyleObject;
  width?: number;
  height?: number;
  output: WeltStyleObject;
  dependencies: number;
}

function pixels(value: WeltStyleObject[string], base?: number) {
  if (typeof value === "number") return value;
  if (base !== undefined && value?.endsWith("%")) return base * parseFloat(value) / 100;
}

function resolveStyle(tag: string, style: WeltStyleObject, parent: Resolved | undefined,
  env: NativeEnvironment, epoch: number, warn: (name: string) => void): Resolved {
  const html = !tag.startsWith("welt-");
  const control = controls.has(tag);
  const input = tag === "hr" ? { height: 1 / env.window.scale, ...style } as WeltStyleObject : { ...style };
  let dependencies = 0;
  if (html) for (const key of inheritedKeys) {
    const value = input[key];
    if (value === "initial") input[key] = initial[key];
    else if (value === "inherit" || value === "unset" || (value == null && (!control || key === "direction"))) {
      dependencies |= StyleDependency.Parent;
      const inherited = parent?.text[key] ?? (value ? initial[key] : undefined);
      if (inherited != null) input[key] = inherited;
    }
  }
  const font = parent?.text.fontSize;
  const output = cssToNative(input, {
    dark: env.colorScheme === "dark", rootFontSize: 17 * (env.fontScale || 1),
    fontSize: typeof font === "number" ? font : 17, color: parent?.text.color ?? "label",
    width: parent?.width, height: parent?.height, onUnknown: warn,
    used(flag) { dependencies |= flag; },
  });
  const text: WeltStyleObject = {};
  const box = HTML_ELEMENT_TABLE[tag]?.kind === WireElementKind.View;
  if (html) for (const key of inheritedKeys) {
    if (output[key] != null) text[key] = output[key];
    if (box && key !== "direction") delete output[key];
  }
  if (typeof output.width === "string" || typeof output.height === "string") dependencies |= StyleDependency.Parent;
  return { epoch, text, output, dependencies, width: pixels(output.width,parent?.width), height: pixels(output.height,parent?.height) };
}

function declarations(tag: string, props: Props): WeltStyleObject {
  const result = { ...htmlMapping(tag,props)?.defaultStyle };
  if ((tag === "td" || tag === "th") && typeof props.colSpan === "number") {
    result.flexGrow = Math.max(1, Math.trunc(props.colSpan));
  }
  const raw = props.style;
  if (Array.isArray(raw)) {
    for (const item of raw.flat(4)) if (item && typeof item === "object") Object.assign(result,item);
  } else if (raw && typeof raw === "object") Object.assign(result,raw);
  if (tag === "ul" || tag === "ol") {
    for (const key of ["listStyle", "listStyleType", "list-style"]) if (result[key] === "none") delete result[key];
  }
  return result;
}

export class PhoneStyles {
  private readonly cache = new WeakMap<Props, Resolved>();
  // The same element can be mounted in two places with identical props.
  private readonly owners = new WeakMap<HostFiber, Resolved>();
  private readonly mounted = new WeakMap<NativeNodeInstance, Resolved>();

  constructor(private readonly reported: Set<string>) {}

  private convert(tag: string, props: Props, parent: Resolved | undefined, env: NativeEnvironment,
    epoch: number, fiber?: HostFiber) {
    const result = resolveStyle(tag, declarations(tag,props), parent, env, epoch, name => {
      if (!env.isDev) return;
      const location = sourceLocation(fiber);
      const key = "css:" + location.split(":")[0] + ":" + name;
      if (this.reported.has(key)) return;
      this.reported.add(key);
      console.warn(`WELT_UNSUPPORTED_CSS ${location} Cannot draw ${name}. Use a supported phone style.`);
    });
    this.cache.set(props,result);
    if (fiber) this.owners.set(fiber,result);
    return result;
  }

  output(node: NativeNodeInstance) {
    return this.mounted.get(node)?.output;
  }

  create(node: NativeNodeInstance, props: Props, env: NativeEnvironment, epoch: number, fiber?: HostFiber) {
    let result = this.cache.get(props);
    if (!result || result.epoch !== epoch || !fiber || this.owners.get(fiber) !== result) {
      // React creates leaves first. Fill the missing path only up to the nearest cached parent.
      const missing: HostFiber[] = [];
      let parent: Resolved | undefined;
      if (!node.tag.startsWith("welt-")) for (let p = fiber?.return; p; p = p.return) {
        if (typeof p.type !== "string" || !p.pendingProps) continue;
        if (!htmlMapping(p.type,p.pendingProps)) break;
        const cached = this.cache.get(p.pendingProps);
        if (cached?.epoch === epoch && this.owners.get(p) === cached) {
          parent = cached;
          break;
        }
        missing.push(p);
      }
      for (const p of missing.reverse()) {
        if (typeof p.type === "string" && p.pendingProps) {
          parent = this.convert(p.type,p.pendingProps,parent,env,epoch,p);
        }
      }
      result = this.convert(node.tag,props,parent,env,epoch,fiber);
    }
    this.mounted.set(node,result);
    return result.output;
  }

  refresh(roots: NativeNodeInstance[], env: NativeEnvironment, epoch: number, flags: number,
    changed: Map<NativeNodeInstance, HostFiber | undefined>, send: (node: NativeNodeInstance, style: WeltStyleObject) => void) {
    const stack = roots.slice();
    const propagated = new Set<NativeNodeInstance>();
    while (stack.length) {
      const node = stack.pop()!;
      for (const child of node.children) stack.push(child);
      const before = this.mounted.get(node);
      if (!before) continue;
      const native = node.tag.startsWith("welt-");
      const parent = native ? null : node.parent;
      const affected = flags | (parent && propagated.has(parent) ? StyleDependency.Parent : 0);
      if (!changed.has(node) && (native || !(before.dependencies & affected))) continue;
      const next = this.convert(node.tag,node.props,parent ? this.mounted.get(parent) : undefined,
        env,epoch,changed.get(node));
      this.mounted.set(node,next);
      if (!native && (before.width !== next.width || before.height !== next.height ||
        inheritedKeys.some(key => before.text[key] !== next.text[key]))) propagated.add(node);
      if (JSON.stringify(before.output) !== JSON.stringify(next.output)) send(node,next.output);
    }
  }
}

export function semanticProps(tag: string, props: Props, out: Props) {
  if (tag === "output") out.accessibilityLiveRegion = "polite";
  if (tag === "dialog") out.open = !!props.open;
  if (tag !== "progress" && tag !== "meter") return;
  const min = tag === "meter" ? Number(props.min ?? 0) : 0;
  const max = Number(props.max ?? 1);
  if (tag === "progress") {
    out.total = max > 0 ? max : 1;
    out.indeterminate = props.value == null;
    if (out.indeterminate) return;
  } else {
    out.min = min;
    out.max = Math.max(min,max);
  }
  const value = Math.max(min, Math.min(Number(props.value ?? 0), Number(out.total ?? out.max)));
  out.value = value;
  const range = Number(out.total ?? out.max) - min;
  out.accessibilityValue = Math.round(range > 0 ? 100 * (value - min) / range : 0) + "%";
}

export function contentLabel(node: NativeNodeInstance): string {
  const stack = [node];
  const text: string[] = [];
  while (stack.length) {
    const item = stack.pop()!;
    if (item.omitted || (item !== node && (item.tag === "ul" || item.tag === "ol"))) continue;
    if (item.text) text.push(item.text);
    for (let i = item.children.length - 1; i >= 0; i--) stack.push(item.children[i]!);
  }
  return text.join("").trim();
}

export function listRows(list: NativeNodeInstance) {
  const rows = list.children.filter(child => child.tag === "li" && !child.omitted);
  const style = list.props.style as Props | undefined;
  const none = [style?.listStyleType,style?.listStyle,style?.["list-style"]].includes("none");
  const reversed = !!list.props.reversed;
  let number = Number(list.props.start ?? (reversed ? rows.length : 1));
  let depth = 1;
  for (let p = list.parent; p; p = p.parent) if (p.tag === "ul" || p.tag === "ol") depth++;
  return rows.map((row,index) => {
    if (row.props.value != null) number = Number(row.props.value);
    const marker = none ? "" : list.tag === "ol" ? number + "." : depth === 1 ? "•" : depth === 2 ? "◦" : "▪";
    number += reversed ? -1 : 1;
    return { row, marker, label: contentLabel(row), position: (index+1) + " of " + rows.length };
  });
}
