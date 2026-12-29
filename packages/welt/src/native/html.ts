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
  search: { htmlTag: "search", kind: WireElementKind.View, defaultRole: "search", note: "Search landmark" },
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
  p: { htmlTag: "p", block: true, kind: WireElementKind.Text, note: "Paragraph UILabel" },
  span: { htmlTag: "span", kind: WireElementKind.Text, note: "Inline text span" },
  label: { htmlTag: "label", kind: WireElementKind.Pressable, note: "Label text" },
  small: { htmlTag: "small", kind: WireElementKind.Text, defaultStyle: { fontSize: 13 }, note: "Small text" },
  strong: { htmlTag: "strong", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  b: { htmlTag: "b", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  em: { htmlTag: "em", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  i: { htmlTag: "i", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  code: { htmlTag: "code", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Monospace code" },
  pre: { htmlTag: "pre", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Preformatted monospace" },
  a: { htmlTag: "a", defaultStyle: { textDecoration: "underline" }, kind: WireElementKind.Text, defaultRole: "link", note: "Hyperlink text" },
  picture: { htmlTag: "picture", kind: WireElementKind.View, note: "Responsive image" },
  source: { htmlTag: "source", kind: WireElementKind.View, note: "Image candidate" },
  figcaption: { htmlTag: "figcaption", kind: WireElementKind.Text, textStyle: "footnote", defaultStyle: { fontSize: 13, color: "secondaryLabel" }, note: "Figure caption" },
  video: { htmlTag: "video", kind: WireElementKind.Video, note: "Video player" },
  audio: { htmlTag: "audio", kind: WireElementKind.Video, defaultStyle: { height: 44, flexDirection: "row", alignItems: "center" }, note: "Audio player" },
  img: { htmlTag: "img", kind: WireElementKind.Image, defaultRole: "image", note: "Native UIImageView" },
  button: { htmlTag: "button", kind: WireElementKind.Button, defaultRole: "button", note: "Native UIButton" },
  input: { htmlTag: "input", kind: WireElementKind.TextField, note: "Maps by type: checkbox->Switch, range->Slider, date/time->DatePicker, else TextField" },
  textarea: { htmlTag: "textarea", kind: WireElementKind.TextArea, note: "Native UITextView" },
  select: { htmlTag: "select", kind: WireElementKind.Picker, note: "Native Picker control" },
  option: { htmlTag: "option", kind: WireElementKind.Text, note: "Picker item" },
  optgroup: { htmlTag: "optgroup", kind: WireElementKind.View, note: "Picker group" },
  fieldset: { htmlTag: "fieldset", kind: WireElementKind.View, defaultRole: "group", note: "Control group" },
  legend: { htmlTag: "legend", kind: WireElementKind.Text, defaultStyle: { fontWeight: 600 }, note: "Group name" },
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
  dd: { htmlTag: "dd", kind: WireElementKind.View, defaultStyle: { marginInlineStart: 16 }, note: "HTML dd" },
  blockquote: { htmlTag: "blockquote", kind: WireElementKind.View, defaultStyle: { paddingInlineStart: 16, borderColor: "separator" }, note: "HTML blockquote" },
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
    if (current.props.inert || current.props.disabled || current.omitted) return false;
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
  if (!event.defaultPrevented) path.find(item => item.activate)?.activate?.();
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
  if (tag === "summary") delete input.transitionDuration;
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
  if (tag === "blockquote") output[output.direction === "rtl" ? "borderRightWidth" : "borderLeftWidth"] ??= 3;
  if (html && !box && output.direction === "rtl") output.textAlign ??= "right";
  if (typeof output.width === "string" || typeof output.height === "string") dependencies |= StyleDependency.Parent;
  return { epoch, text, output, dependencies, width: pixels(output.width,parent?.width), height: pixels(output.height,parent?.height) };
}

function declarations(tag: string, props: Props): WeltStyleObject {
  const result = { ...htmlMapping(tag,props)?.defaultStyle };
  if (tag === "welt-icon") {
    result.width = result.height = Number(props.size) || 13;
    if (typeof props.color === "string") result.color = props.color;
  }
  if (props.dir === "rtl" || props.dir === "ltr") result.direction = props.dir;
  if ((tag === "td" || tag === "th") && typeof props.colSpan === "number") {
    result.flexGrow = Math.max(1, Math.trunc(props.colSpan));
  }
  if (tag === "textarea") result.height = 22 * (Number(props.rows) > 0 ? Number(props.rows) : 2);
  const raw = props.style;
  if (Array.isArray(raw)) {
    for (const item of raw.flat(4)) if (item && typeof item === "object") Object.assign(result,item);
  } else if (raw && typeof raw === "object") Object.assign(result,raw);
  if (tag === "img" || tag === "video") {
    delete result.objectFit;
    const w = Number(props.width), h = Number(props.height);
    if (w > 0 && h > 0) {
      result.aspectRatio ??= w / h;
      if (typeof result.width === "number") result.height ??= result.width * h / w;
      else if (typeof result.height === "number") result.width ??= result.height * w / h;
    }
    if (w > 0 && result.width == null) result.width = w;
    if (h > 0 && result.height == null && !(w > 0 && typeof result.width === "string")) result.height = h;
  }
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
      if (node.visibilityChanged || JSON.stringify(before.output) !== JSON.stringify(next.output)) send(node,next.output);
      node.visibilityChanged = false;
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

type Node = NativeNodeInstance;
const K = WireElementKind;
const inputs: Record<string, [WireElementKindValue, Props, string?]> = {
  text: [K.TextField, {}],
  email: [
    K.TextField,
    { keyboardType: "email", autocapitalize: "none", autocorrect: false, contentType: "email" },
  ],
  password: [K.TextField, { secure: true, autocorrect: false, contentType: "password" }],
  search: [K.TextField, { returnKeyType: "search" }],
  tel: [K.TextField, { keyboardType: "phone", contentType: "telephone" }],
  url: [K.TextField, { keyboardType: "url", autocapitalize: "none", autocorrect: false }],
  number: [K.TextField, { keyboardType: "decimal" }],
  checkbox: [K.Switch, {}, "switch"],
  radio: [K.Pressable, {}, "radio"],
  range: [K.Slider, {}, "adjustable"],
  date: [K.DatePicker, { mode: "date" }],
  time: [K.DatePicker, { mode: "time" }],
  "datetime-local": [K.DatePicker, { mode: "dateAndTime" }],
  color: [K.ColorPicker, { supportsAlpha: false }],
  hidden: [K.View, {}],
  file: [K.View, {}],
  image: [K.Button, {}, "button"],
  reset: [K.Button, {}, "button"],
  submit: [K.Button, {}, "button"],
  button: [K.Button, {}, "button"],
};
const completion: Record<string, string> = {
  email: "email",
  tel: "telephone",
  name: "name",
  "given-name": "givenName",
  "family-name": "familyName",
  username: "username",
  "current-password": "password",
  "new-password": "newPassword",
  "one-time-code": "oneTimeCode",
  "street-address": "fullStreetAddress",
  "postal-code": "postalCode",
  "address-level2": "addressCity",
  "country-name": "countryName",
  organization: "organizationName",
  "cc-number": "creditCardNumber",
  url: "url",
};
function inputType(p: Props) {
  const type = String(p.type ?? "text").toLowerCase();
  return Object.hasOwn(inputs, type) ? type : "text";
}
export function inputKind(p: Props) {
  const [kind, , defaultRole] = inputs[inputType(p)]!;
  return { kind, defaultRole };
}
export function invisible(tag: string, p: Props) {
  return tag === "source" || (tag === "audio" && !p.controls) || !!p.hidden || (tag === "input" && ["file", "hidden"].includes(inputType(p)));
}
export function controlProps(tag: string, p: Props, out: Props) {
  if (tag === "input") {
    const type = inputType(p);
    const [kind, defaults] = inputs[type]!;
    Object.assign(out, defaults);
    if (kind === K.DatePicker) {
      for (const key of ["min", "max"]) if (p[key] != null) out[key] = timestamp(type, String(p[key]));
    }
    if (kind === K.Button) out.title = String(p.value ?? p.defaultValue ?? "");
    if (type === "number" && Number.isInteger(Number(p.step)) && Number(p.step) > 0 && Number(p.min) >= 0)
      out.keyboardType = "number";
    if (type === "range")
      Object.assign(out, { min: Number(p.min ?? 0), max: Number(p.max ?? 100), step: Number(p.step ?? 1) });
  }
  if (tag !== "input" && tag !== "textarea" && tag !== "select") return;
  // These are reconciled against instance state, including refused edits.
  for (const key of ["value", "checked", "defaultValue", "defaultChecked", "disabled"]) delete out[key];
  if (p.autoComplete != null)
    out.contentType = Object.hasOwn(completion, String(p.autoComplete))
      ? completion[String(p.autoComplete)]
      : "none";
  if (p.inputMode)
    out.keyboardType = p.inputMode === "tel" ? "phone" : p.inputMode === "numeric" ? "number" : p.inputMode;
  if (p.enterKeyHint) out.returnKeyType = p.enterKeyHint;
}

function localString(type: string, date: Date) {
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const day =
    String(date.getFullYear()).padStart(4, "0") + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  const time = pad(date.getHours()) + ":" + pad(date.getMinutes());
  return type === "date" ? day : type === "time" ? time : day + "T" + time;
}
function timestamp(type: string, value: string) {
  if (!value) return null;
  const date = new Date(type === "time" ? "1970-01-01T" + value : type === "date" ? value + "T00:00" : value);
  return localString(type, date) === value ? date.getTime() : null;
}
function typeOf(n: Node) {
  if (n.tag === "input") return inputType(n.props);
  return n.tag === "button" ? String(n.props.type ?? "submit").toLowerCase() : n.tag;
}
function normalize(n: Node, raw: unknown) {
  const value = String(raw ?? "");
  if (n.kind === K.DatePicker) return timestamp(typeOf(n), value) === null ? "" : value;
  if (n.kind === K.ColorPicker) return /^#[a-f0-9]{6}$/i.test(value) ? value.toLowerCase() : "#000000";
  if (n.kind === K.Slider) {
    const min = Number(n.props.min ?? 0),
      max = Number(n.props.max ?? 100);
    return String(Math.max(min, Math.min(max, value && Number.isFinite(+value) ? +value : (min + max) / 2)));
  }
  const limit = Number(n.props.maxLength);
  return limit >= 0 && (n.kind === K.TextField || n.kind === K.TextArea) ? value.slice(0, limit) : value;
}
function ancestor(n: Node, tag: string): Node | undefined {
  for (let p = n.parent; p; p = p.parent) if (p.tag === tag) return p;
}
function* walk(nodes: Node[]): Generator<Node> {
  const stack = nodes.slice().reverse();
  while (stack.length) {
    const n = stack.pop()!;
    yield n;
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
}
function options(n: Node) {
  return [...walk(n.children)]
    .filter((child) => child.tag === "option")
    .map((child) => {
      const label = contentLabel(child);
      return { label, value: String(child.props.value ?? label) };
    });
}
function checkable(n: Node) {
  return n.tag === "input" && (n.kind === K.Switch || n.kind === K.Pressable);
}
function target(n: Node) {
  const type = typeOf(n),
    p = n.props;
  const value = normalize(n, p.value ?? n.fieldValue ?? p.defaultValue ?? (checkable(n) ? "on" : ""));
  const checked = checkable(n) && Boolean(p.checked ?? n.fieldChecked ?? p.defaultChecked);
  const valueAsNumber =
    n.kind === K.DatePicker
      ? (timestamp(type, value) ?? NaN)
      : (type === "number" || type === "range") && value
        ? Number(value)
        : NaN;
  return { value, checked, type, name: String(p.name ?? ""), valueAsNumber };
}
function eventFor(n: Node, extra: Props = {}) {
  const currentTarget = controls.has(n.tag) ? target(n) : n.props;
  return {
    ...extra,
    target: currentTarget,
    currentTarget,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
}
function disabled(n: Node) {
  for (let p: Node | null = n; p; p = p.parent)
    if (p.props.inert || ((p === n || p.tag === "fieldset") && p.props.disabled)) return true;
  return false;
}
type Send = (n: Node, props: Props) => void;
function group(n: Node, roots: Node[]) {
  const form = ancestor(n, "form");
  return [...walk(form?.children ?? roots)].filter(
    (item) =>
      item.tag === "input" &&
      typeOf(item) === "radio" &&
      (item === n || (n.props.name && item.props.name === n.props.name)) &&
      ancestor(item, "form") === form,
  );
}
function syncField(n: Node, send: Send, force = false) {
  const p = n.props;
  const patch: Props = { disabled: disabled(n) || truth(n.props["aria-disabled"]) };
  if (n.tag === "select") {
    const items = options(n);
    const i = items.findIndex((o) => o.value === String(p.value ?? n.fieldValue ?? p.defaultValue));
    patch.options = items.map((o) => o.label);
    patch.selectedIndex = Math.max(i, 0);
    patch.pickerStyle = "menu";
    n.fieldValue = items[Math.max(i, 0)]?.value ?? "";
  }
  const { value, checked } = target(n);
  n.fieldValue = value;
  n.fieldChecked = checked;
  if (checkable(n)) {
    patch.checked = checked;
    if (n.kind === K.Switch) patch.value = checked;
    else Object.assign(patch, { selected: checked, icon: checked ? "largecircle.fill.circle" : "circle" });
  } else if (n.tag !== "button") {
    patch.value =
      n.kind === K.DatePicker ? timestamp(typeOf(n), value) : n.kind === K.Slider ? Number(value) : value;
  }
  if (n.fieldLabel && !p["aria-labelledby"]) patch.accessibilityLabel = n.fieldLabel;
  if (n.invalid)
    patch.accessibilityValue = (value && !p.secure && typeOf(n) !== "password" ? value + ". " : "") + n.invalid;
  const old = n.fieldPatch ?? {};
  const diff: Props = {};
  for (const key of Object.keys(old))
    if (!(key in patch)) diff[key] = p[key] ?? (key === "accessibilityLabel" ? p["aria-label"] : null) ?? null;
  for (const [key, v] of Object.entries(patch)) {
    if (force || JSON.stringify(old[key]) !== JSON.stringify(v)) diff[key] = v;
  }
  if (!n.deferred && Object.keys(diff).length) send(n, diff);
  n.fieldPatch = patch;
}
function change(n: Node, data: Props, roots: Node[], send: Send) {
  if (disabled(n) || (n.props.readOnly && (n.kind === K.TextField || n.kind === K.TextArea))) {
    syncField(n, send, true);
    return;
  }
  const next = target(n);
  if (checkable(n)) {
    next.checked = n.kind === K.Pressable || Boolean(data.value ?? !next.checked);
    if (n.kind === K.Pressable && target(n).checked) return;
    if (n.props.checked == null) {
      if (n.kind === K.Pressable)
        for (const peer of group(n, roots))
          if (peer !== n) {
            if (peer.props.checked) return;
            peer.fieldChecked = false;
            syncField(peer, send);
          }
      n.fieldChecked = next.checked;
    }
  } else {
    let value = data.value;
    if (n.kind === K.DatePicker) value = localString(next.type, new Date(Number(data.timestamp ?? value)));
    if (n.tag === "select") value = options(n)[Number(data.index)]?.value ?? value;
    next.value = normalize(n, value);
    if (n.kind === K.DatePicker) next.valueAsNumber = timestamp(next.type, next.value) ?? NaN;
    if (next.type === "number" || next.type === "range")
      next.valueAsNumber = next.value ? Number(next.value) : NaN;
    if (n.props.value == null) n.fieldValue = next.value;
  }
  n.invalid = undefined;
  const event = { ...eventFor(n), target: next, currentTarget: next };
  if (typeof n.props.onInput === "function") n.props.onInput(event);
  if (typeof n.props.onChange === "function") n.props.onChange(event);
  syncField(n, send, true);
}

const messages = {
  required: "Fill in this field.",
  email: "Enter an email address.",
  url: "Enter a URL.",
  minLength: "Enter a longer value.",
  min: "Enter a larger value.",
  max: "Enter a smaller value.",
  pattern: "Match the requested format.",
};
function validation(n: Node, roots: Node[]) {
  const { value, type, checked, valueAsNumber } = target(n),
    p = n.props;
  if (p.readOnly || type === "hidden" || type === "file" || n.tag === "button" || n.kind === K.Button) return;
  if (
    p.required &&
    (type === "radio"
      ? !group(n, roots).some((item) => target(item).checked)
      : type === "checkbox"
        ? !checked
        : !value)
  )
    return messages.required;
  if (!value) return;
  if (type === "email" && !/^[^\s@]+@[^\s@]+$/.test(value)) return messages.email;
  if (type === "url")
    try {
      new URL(value);
    } catch {
      return messages.url;
    }
  if (value.length < Number(p.minLength)) return messages.minLength;
  const bound = (v: unknown) => (n.kind === K.DatePicker ? (timestamp(type, String(v)) ?? NaN) : Number(v));
  if (valueAsNumber < bound(p.min)) return messages.min;
  if (valueAsNumber > bound(p.max)) return messages.max;
  if (p.pattern != null) {
    try {
      if (!new RegExp("^(?:" + String(p.pattern) + ")$", "u").test(value)) return messages.pattern;
    } catch {
      /* HTML ignores malformed patterns. */
    }
  }
}
export type Fields = { entries(): IterableIterator<[string, unknown]>; hasFile?: boolean };

export function encodeFields(fields: Fields) {
  const pairs: string[] = [];
  for (const [name, value] of fields.entries()) {
    if (typeof value !== "string") throw Error("Files cannot be sent from the phone yet.");
    pairs.push(encodeURIComponent(name) + "=" + encodeURIComponent(value));
  }
  if (fields.hasFile) throw Error("Files cannot be sent from the phone yet.");
  return pairs.join("&").replace(/%20/g, "+");
}

function submit(form: Node, submitter: Node | undefined, roots: Node[], send: Send) {
  let hasFile = false;
  const pairs: [string, string][] = [];
  for (const n of walk(form.children)) {
    if (!controls.has(n.tag) || disabled(n)) continue;
    const message = !form.props.noValidate && validation(n, roots);
    if (message) {
      n.invalid = message;
      syncField(n, send);
      send(n, { focused: true });
      if (typeof n.props.onInvalid === "function") n.props.onInvalid(eventFor(n));
      return;
    }
    const { name, type, value, checked } = target(n);
    if (type === "file") hasFile = true;
    if (!name || (checkable(n) && !checked) || type === "file") continue;
    if ((n.tag === "button" || n.kind === K.Button) && n !== submitter) continue;
    pairs.push([name, value]);
  }
  const formData = () => ({
    hasFile,
    get: (key: string) => pairs.find(([name]) => name === key)?.[1] ?? null,
    getAll: (key: string) => pairs.filter(([name]) => name === key).map(([, value]) => value),
    has: (key: string) => pairs.some(([name]) => name === key),
    entries: () => pairs.values(),
  });
  if (typeof form.props.onSubmit === "function") form.props.onSubmit(eventFor(form, { formData }));
}

export function fieldEvent(n: Node, name: string, data: Props, roots: Node[], send: Send) {
  if (name === "change") return change(n, data, roots, send);
  if (disabled(n)) return;
  if (name === "submit") {
    const event = eventFor(n, { key: "Enter" });
    if (typeof n.props.onKeyDown === "function") n.props.onKeyDown(event);
    const form = ancestor(n, "form");
    if (form && n.kind === K.TextField && !event.defaultPrevented) {
      const button = [...walk(form.children)].find((item) => controls.has(item.tag) && typeOf(item) === "submit");
      if (!button || !disabled(button)) submit(form, button, roots, send);
    }
  } else n.handlers.get(name)?.(eventFor(n, data));
}

export function syncForms(
  container: import("./renderer.js").NativeContainer,
  send: Send,
  press: (n: Node) => void,
) {
  if (!container.formsDirty) return;
  container.formsDirty = false;
  if (!container.formCount) return;
  const roots = container.rootChildren;
  const fields: Node[] = [],
    labels: Node[] = [];
  const ids = new Map<unknown, Node>();
  for (const n of walk(roots)) {
    container.formVisits++;
    if (n.deferred) continue;
    if (n.tag === "label") labels.push(n);
    if (n.tag === "fieldset") {
      const legend = n.children.find((child) => child.tag === "legend");
      const label = legend ? contentLabel(legend) : "";
      if (n.label !== label) {
        n.label = label;
        send(n, { accessibilityLabel: label });
      }
    }
    if (!controls.has(n.tag)) continue;
    if (n.tag === "button" && !ancestor(n, "form") && !ancestor(n, "fieldset")) continue;
    fields.push(n);
    n.fieldLabel = undefined;
    if (n.props.id != null) ids.set(n.props.id, n);
  }
  for (const label of labels) {
    const n =
      label.props.htmlFor != null
        ? ids.get(label.props.htmlFor)
        : [...walk(label.children)].find((item) => controls.has(item.tag));
    label.activate = undefined;
    if (!n) continue;
    if (!n.props["aria-label"] && !n.props.accessibilityLabel) n.fieldLabel = contentLabel(label);
    label.activate = () => {
      if (disabled(n)) return;
      if (checkable(n)) change(n, {}, roots, send);
      else if (n.kind === K.TextField || n.kind === K.TextArea) send(n, { focused: true });
    };
  }
  // HTML resolves multiple initial checks in document order within each form.
  const selected = new Map<Node | undefined, Map<string, Node>>();
  for (const n of fields) {
    if (typeOf(n) !== "radio" || !n.props.name || !target(n).checked) continue;
    const owner = ancestor(n, "form");
    const names = selected.get(owner) ?? new Map<string, Node>();
    selected.set(owner, names);
    const name = String(n.props.name);
    const previous = names.get(name);
    if (previous?.props.checked) n.fieldChecked = false;
    else {
      if (previous) previous.fieldChecked = false;
      names.set(name, n);
    }
  }
  for (const n of fields) {
    if (!n.fieldPatch && n.props.autoFocus && !disabled(n)) send(n, { focused: true });
    syncField(n, send);
    const form = ancestor(n, "form");
    n.activate = () => {
      if (disabled(n)) return;
      if (checkable(n)) change(n, {}, roots, send);
      else if (form && ["submit", "image"].includes(typeOf(n))) submit(form, n, roots, send);
    };
    if (form && n.tag === "button") press(n);
  }
}

function matchesSource(p: Props, env: NativeEnvironment) {
  if (p.type && !/^image\/(jpeg|png|gif|webp|heic|avif)$/i.test(String(p.type))) return false;
  if (!p.media) return true;
  const query = String(p.media).trim();
  if (/^\(prefers-color-scheme:\s*dark\)$/.test(query)) return env.colorScheme === "dark";
  const match = /^\((min|max)-width:\s*([\d.]+)px\)$/.exec(query);
  return (
    !!match && (match[1] === "min" ? env.window.width >= Number(match[2]) : env.window.width <= Number(match[2]))
  );
}

export function imageSource(node: Node, env: NativeEnvironment) {
  const parent = node.parent;
  const source =
    parent?.tag === "picture"
      ? parent.children.find((n) => n.tag === "source" && n.props.srcSet && matchesSource(n.props, env))
      : undefined;
  const p = source?.props ?? node.props;
  const { width, scale } = env.window;
  const size = /^([\d.]+)(vw|px)$/.exec(String(p.sizes ?? node.props.sizes));
  const display = size
    ? Number(size[1]) * (size[2] === "vw" ? width / 100 : 1)
    : Number((node.props.style as Props)?.width ?? node.props.width) || width;
  const items = String(p.srcSet ?? "")
    .split(",")
    .flatMap((part) => {
      const m = /^(\S+)(?:\s+([\d.]+)(w|x))?$/.exec(part.trim());
      return m ? [{ url: m[1]!, density: Number(m[2] ?? 1) / (m[3] === "w" ? display : 1) }] : [];
    })
    .sort((a, b) => a.density - b.density);
  return (items.find((item) => item.density >= scale) ?? items.at(-1))?.url ?? String(node.props.src ?? "");
}

export function mediaProps(tag: string, p: Props, out: Props) {
  if (tag === "img") {
    const fit = String((p.style as Props)?.objectFit);
    const modes: Record<string, string> = {
      cover: "cover",
      contain: "contain",
      none: "center",
      "scale-down": "contain",
      fill: "stretch",
    };
    out.resizeMode = Object.hasOwn(modes, fit) ? modes[fit] : "stretch";
    if (p.alt === "") out.accessibilityHidden = true;
    delete out.source;
  }
  if (tag === "audio" || tag === "video") {
    Object.assign(out, {
      source: p.src ?? "",
      paused: !p.autoPlay,
      muted: !!p.muted,
      loop: !!p.loop,
      controls: !!p.controls,
      audioOnly: tag === "audio",
      onTimeUpdate: typeof p.onTimeUpdate === "function" || (tag === "audio" && !!p.controls),
    });
  }
}

export const roles = new Set(
  "button link heading img checkbox switch radio tab tablist list listitem table row cell alert status progressbar slider search banner navigation main contentinfo complementary dialog none presentation".split(
    " ",
  ),
);
function truth(value: unknown) {
  return value != null && value !== false && value !== "false" && value !== "";
}
const states: Record<string, string> = {
  expanded: "accessibilityExpanded",
  selected: "selected",
  checked: "accessibilityChecked",
  pressed: "accessibilityPressed",
  disabled: "disabled",
  modal: "accessibilityViewIsModal",
  required: "accessibilityRequired",
  invalid: "accessibilityInvalid",
  hidden: "accessibilityHidden",
};
export function accessibility(tag: string, p: Props, out: Props) {
  if (tag.startsWith("welt-")) return;
  const role = String(p.role ?? "");
  if (roles.has(role)) {
    if (role === "none" || role === "presentation") {
      out.accessible = false;
      delete out.accessibilityRole;
    } else out.accessibilityRole = role === "heading" ? "header" : role === "img" ? "image" : role;
  }
  if (p["aria-level"] != null) out.accessibilityLevel = Number(p["aria-level"]);
  else if (/^h[1-6]$/.test(tag)) out.accessibilityLevel = Number(tag[1]);
  for (const name in states) {
    const v = p["aria-" + name];
    if (v == null) continue;
    out[states[name]!] = (name === "checked" || name === "pressed") && v === "mixed" ? v : truth(v);
  }
  if (p.disabled) out.disabled = true;
  if (p["aria-current"] != null) out.selected = truth(p["aria-current"]) || truth(p["aria-selected"]);
  if (p["aria-valuemin"] != null) out.accessibilityValueMin = Number(p["aria-valuemin"]);
  if (p["aria-valuemax"] != null) out.accessibilityValueMax = Number(p["aria-valuemax"]);
  if (p["aria-valuenow"] != null) out.accessibilityValueNow = Number(p["aria-valuenow"]);
  const value = p["aria-valuetext"];
  if (value != null) out.accessibilityValue = String(value);
  if (p["aria-live"] === "polite" || p["aria-live"] === "assertive") out.accessibilityLiveRegion = p["aria-live"];
  if (p.lang) out.accessibilityLanguage = p.lang;
  if (p.inert) out.accessibilityHidden = true;
  if (p.tabIndex === -1 && !controls.has(tag) && tag !== "a" && tag !== "summary") out.accessible = false;
  if (p.title != null) out.accessibilityHint = String(p.title);
  // Resolve ID references and their fallbacks together after siblings have committed.
  if (p["aria-labelledby"]) delete out.accessibilityLabel;
  if (p["aria-describedby"]) delete out.accessibilityHint;
}

export function resolveNames(n: Node, ids: Map<string, Node>, send: Send) {
  const p = n.props;
  const text = (refs: unknown) =>
    String(refs ?? "")
      .trim()
      .split(/\s+/)
      .map((id) => {
        const ref = ids.get(id);
        return ref ? contentLabel(ref) : "";
      })
      .filter(Boolean)
      .join(" ");
  const label = text(p["aria-labelledby"]) || p["aria-label"] || p.accessibilityLabel || n.fieldLabel || p.alt;
  const hint = text(p["aria-describedby"]) || p.title || p.accessibilityHint;
  const patch: Props = {};
  if ((p["aria-labelledby"] || n.referenceLabel != null) && label !== n.referenceLabel)
    patch.accessibilityLabel = label ?? null;
  if ((p["aria-describedby"] || n.referenceHint != null) && hint !== n.referenceHint)
    patch.accessibilityHint = hint ?? null;
  if (Object.keys(patch).length) send(n, patch);
  n.referenceLabel = p["aria-labelledby"] ? label : undefined;
  n.referenceHint = p["aria-describedby"] ? hint : undefined;
}
