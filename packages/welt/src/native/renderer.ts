import { useEffect, useState, type ReactNode } from "react";
import type {
  NativeFiberRoot,
  NativeReconcilerHostConfig,
  NativeReconcilerInstance,
  ReconcilerFactory,
} from "./reconciler-types.js";
import {
  WIRE_INDEX_APPEND,
  WIRE_ROOT,
  WireCommitBuilder,
  WireElementKind,
  WireEventBit,
  compileStyleObject,
  type WeltStyleObject,
  type WireElementKindValue,
  type WireHandle,
} from "./wire.js";

export interface HtmlNativeMapping {
  readonly htmlTag: string;
  readonly kind: WireElementKindValue;
  readonly defaultRole?: string;
  readonly defaultStyle?: WeltStyleObject;
  readonly note: string;
}

/** Documented HTML-to-native UIKit element mapping table. */
export const HTML_ELEMENT_TABLE: Readonly<Record<string, HtmlNativeMapping>> = {
  div: { htmlTag: "div", kind: WireElementKind.View, note: "Container UIView" },
  section: { htmlTag: "section", kind: WireElementKind.View, note: "Section container UIView" },
  main: { htmlTag: "main", kind: WireElementKind.View, defaultRole: "main", note: "Main content container" },
  article: { htmlTag: "article", kind: WireElementKind.View, note: "Article container" },
  header: { htmlTag: "header", kind: WireElementKind.View, defaultRole: "banner", note: "Header container" },
  footer: { htmlTag: "footer", kind: WireElementKind.View, defaultRole: "contentinfo", note: "Footer container" },
  nav: { htmlTag: "nav", kind: WireElementKind.View, defaultRole: "navigation", note: "Navigation container" },
  aside: { htmlTag: "aside", kind: WireElementKind.View, note: "Aside container" },
  form: { htmlTag: "form", kind: WireElementKind.View, note: "Form container" },
  ul: { htmlTag: "ul", kind: WireElementKind.View, defaultRole: "list", note: "List container" },
  ol: { htmlTag: "ol", kind: WireElementKind.View, defaultRole: "list", note: "Ordered list container" },
  li: { htmlTag: "li", kind: WireElementKind.View, note: "List item container" },
  figure: { htmlTag: "figure", kind: WireElementKind.View, note: "Figure container" },
  figcaption: { htmlTag: "figcaption", kind: WireElementKind.Text, note: "Caption text" },
  p: { htmlTag: "p", kind: WireElementKind.Text, note: "Paragraph UILabel" },
  span: { htmlTag: "span", kind: WireElementKind.Text, note: "Inline text span" },
  label: { htmlTag: "label", kind: WireElementKind.Text, note: "Label text" },
  small: { htmlTag: "small", kind: WireElementKind.Text, defaultStyle: { fontSize: 13 }, note: "Small text" },
  h1: { htmlTag: "h1", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 28, fontWeight: 700 }, note: "Heading 1" },
  h2: { htmlTag: "h2", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 24, fontWeight: 700 }, note: "Heading 2" },
  h3: { htmlTag: "h3", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 20, fontWeight: 600 }, note: "Heading 3" },
  h4: { htmlTag: "h4", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 18, fontWeight: 600 }, note: "Heading 4" },
  h5: { htmlTag: "h5", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 16, fontWeight: 600 }, note: "Heading 5" },
  h6: { htmlTag: "h6", kind: WireElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 14, fontWeight: 600 }, note: "Heading 6" },
  strong: { htmlTag: "strong", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  b: { htmlTag: "b", kind: WireElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  em: { htmlTag: "em", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  i: { htmlTag: "i", kind: WireElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  code: { htmlTag: "code", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Monospace code" },
  pre: { htmlTag: "pre", kind: WireElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Preformatted monospace" },
  a: { htmlTag: "a", kind: WireElementKind.Text, defaultRole: "link", note: "Hyperlink text" },
  img: { htmlTag: "img", kind: WireElementKind.Image, defaultRole: "image", note: "Native UIImageView" },
  button: { htmlTag: "button", kind: WireElementKind.Button, defaultRole: "button", note: "Native UIButton" },
  input: { htmlTag: "input", kind: WireElementKind.TextField, note: "Maps by type: checkbox->Switch, range->Slider, date/time->DatePicker, else TextField" },
  textarea: { htmlTag: "textarea", kind: WireElementKind.TextArea, note: "Native UITextView" },
  select: { htmlTag: "select", kind: WireElementKind.Picker, note: "Native Picker control" },
  dialog: { htmlTag: "dialog", kind: WireElementKind.Sheet, note: "Native modal Sheet or Alert" },
};

const NATIVE_TAG_KINDS: Readonly<Record<string, WireElementKindValue>> = {
  "welt-view": WireElementKind.View,
  "welt-text": WireElementKind.Text,
  "welt-image": WireElementKind.Image,
  "welt-scroll": WireElementKind.Scroll,
  "welt-list": WireElementKind.List,
  "welt-textfield": WireElementKind.TextField,
  "welt-textarea": WireElementKind.TextArea,
  "welt-pressable": WireElementKind.Pressable,
  "welt-switch": WireElementKind.Switch,
  "welt-slider": WireElementKind.Slider,
  "welt-button": WireElementKind.Button,
  "welt-picker": WireElementKind.Picker,
  "welt-datepicker": WireElementKind.DatePicker,
  "welt-alert": WireElementKind.Alert,
  "welt-sheet": WireElementKind.Sheet,
  "welt-navstack": WireElementKind.NavStack,
  "welt-navscreen": WireElementKind.NavScreen,
  "welt-tabbar": WireElementKind.TabBar,
  "welt-tabitem": WireElementKind.TabItem,
  "welt-swiftview": WireElementKind.SwiftView,
  "welt-canvas": WireElementKind.Canvas,
  "welt-webview": WireElementKind.WebView,
  "welt-map": WireElementKind.Map,
  "welt-video": WireElementKind.Video,
  "welt-segmentedcontrol": WireElementKind.SegmentedControl,
  "welt-stepper": WireElementKind.Stepper,
  "welt-menu": WireElementKind.Menu,
  "welt-contextmenu": WireElementKind.ContextMenu,
  "welt-toolbar": WireElementKind.Toolbar,
  "welt-searchfield": WireElementKind.SearchField,
  "welt-progressview": WireElementKind.ProgressView,
  "welt-colorpicker": WireElementKind.ColorPicker,
  "welt-sharelink": WireElementKind.ShareLink,
  "welt-gauge": WireElementKind.Gauge,
};

export interface NativeCommitError {
  readonly code: string;
  readonly rowIndex: number;
  readonly reason: string;
}

export interface NativeHostBridge {
  commit(buffer: Uint8Array): NativeCommitError | null;
}

export interface NativeEnvironment {
  readonly platform: string;
  readonly isDev: boolean;
  readonly colorScheme: "light" | "dark";
  readonly fontScale: number;
  readonly boldText: boolean;
  readonly reduceMotion: boolean;
  readonly highContrast: boolean;
  readonly isRTL: boolean;
  readonly keyboardHeight: number;
  readonly safeArea: { readonly top: number; readonly right: number; readonly bottom: number; readonly left: number };
  readonly window: { readonly width: number; readonly height: number; readonly scale: number };
}

const DEFAULT_ENV: NativeEnvironment = {
  platform: "ios",
  isDev: true,
  colorScheme: "light",
  fontScale: 1,
  boldText: false,
  reduceMotion: false,
  highContrast: false,
  isRTL: false,
  keyboardHeight: 0,
  safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
  window: { width: 393, height: 852, scale: 3 },
};

let currentEnv: NativeEnvironment = DEFAULT_ENV;
const envListeners = new Set<(env: NativeEnvironment) => void>();

export function getNativeEnvironment(): NativeEnvironment {
  return currentEnv;
}

export function setNativeEnvironment(next: Partial<NativeEnvironment>): void {
  currentEnv = {
    ...currentEnv,
    ...next,
    safeArea: next.safeArea ? { ...currentEnv.safeArea, ...next.safeArea } : currentEnv.safeArea,
    window: next.window ? { ...currentEnv.window, ...next.window } : currentEnv.window,
  };
  for (const fn of envListeners) fn(currentEnv);
}

export function useNativeEnvironment(): NativeEnvironment {
  const [env, setEnv] = useState<NativeEnvironment>(currentEnv);
  useEffect(() => {
    setEnv(currentEnv);
    envListeners.add(setEnv);
    return () => {
      envListeners.delete(setEnv);
    };
  }, []);
  return env;
}

export function useSafeAreaInsets(): NativeEnvironment["safeArea"] {
  return useNativeEnvironment().safeArea;
}

export function useColorScheme(): "light" | "dark" {
  return useNativeEnvironment().colorScheme;
}

export function useKeyboard(): { readonly height: number; readonly visible: boolean } {
  const h = useNativeEnvironment().keyboardHeight;
  return { height: h, visible: h > 0 };
}

type EventHandler = (payload: Record<string, unknown>) => void;

const EVENT_PROP_MAP: ReadonlyArray<readonly [string, string, number]> = [
  ["onPress", "press", WireEventBit.press],
  ["onClick", "press", WireEventBit.press],
  ["onLongPress", "longPress", WireEventBit.longPress],
  ["onChange", "change", WireEventBit.change],
  ["onChangeText", "change", WireEventBit.change],
  ["onValueChange", "change", WireEventBit.change],
  ["onSubmit", "submit", WireEventBit.submit],
  ["onSubmitEditing", "submit", WireEventBit.submit],
  ["onFocus", "focus", WireEventBit.focus],
  ["onBlur", "blur", WireEventBit.blur],
  ["onScroll", "scroll", WireEventBit.scroll],
  ["onLayout", "layout", WireEventBit.layout],
  ["onRefresh", "refresh", WireEventBit.refresh],
  ["onDismiss", "dismiss", WireEventBit.dismiss],
  ["onAction", "action", WireEventBit.action],
  ["onNavPop", "navPop", WireEventBit.navPop],
  ["onTabSelect", "tabSelect", WireEventBit.tabSelect],
  ["onItemPress", "itemPress", WireEventBit.itemPress],
  ["onEndReached", "endReached", WireEventBit.endReached],
  ["onPan", "pan", WireEventBit.pan],
  ["onPinch", "pinch", WireEventBit.pinch],
  ["onRotate", "rotate", WireEventBit.rotate],
  ["onHover", "hover", WireEventBit.hover],
  ["onDrag", "drag", WireEventBit.drag],
  ["onDrop", "drop", WireEventBit.drop],
  ["onSwiftEvent", "swiftEvent", WireEventBit.swiftEvent],
  ["onLoad", "load", WireEventBit.load],
  ["onError", "error", WireEventBit.error],
  ["onMessage", "message", WireEventBit.message],
  ["onCancel", "cancel", WireEventBit.cancel],
  ["onRegionChange", "change", WireEventBit.change],
  ["onAnnotationPress", "action", WireEventBit.action],
];

export interface NativeNodeInstance {
  readonly handle: WireHandle;
  readonly kind: WireElementKindValue;
  readonly tag: string;
  props: Record<string, unknown>;
  parent: NativeNodeInstance | null;
  children: NativeNodeInstance[];
  handlers: Map<string, EventHandler>;
  eventMask: number;
  text: string;
  attached: boolean;
}

class SlotPool {
  private nextSlot = 1;
  private readonly free: number[] = [];
  private readonly lastGen = new Map<number, number>();

  alloc(): WireHandle {
    while (this.free.length > 0) {
      const slot = this.free.pop()!;
      const gen = (this.lastGen.get(slot) ?? 0) + 1;
      if (gen <= 0x001f_ffff) {
        return { slot, gen };
      }
    }
    const slot = this.nextSlot++;
    return { slot, gen: 1 };
  }

  retire(h: WireHandle): void {
    const prev = this.lastGen.get(h.slot) ?? 0;
    if (h.gen > prev) this.lastGen.set(h.slot, h.gen);
    if (h.gen < 0x001f_ffff) this.free.push(h.slot);
  }

  reset(): void {
    this.nextSlot = 1;
    this.free.length = 0;
    this.lastGen.clear();
  }
}

export interface NativeContainer {
  readonly bridge: NativeHostBridge;
  readonly pool: SlotPool;
  readonly liveBySlot: Map<number, NativeNodeInstance>;
  readonly rootChildren: NativeNodeInstance[];
  commitSeq: number;
  builder: WireCommitBuilder | null;
  lastError: NativeCommitError | null;
}

function ensureBuilder(container: NativeContainer): WireCommitBuilder {
  if (!container.builder) {
    container.commitSeq += 1;
    container.builder = new WireCommitBuilder(container.commitSeq);
  }
  return container.builder;
}

function resolveTag(type: string, props: Record<string, unknown>): {
  kind: WireElementKindValue;
  defaultRole?: string;
  defaultStyle?: WeltStyleObject;
} {
  const nativeKind = NATIVE_TAG_KINDS[type];
  if (nativeKind !== undefined) return { kind: nativeKind };

  const lower = type.toLowerCase();
  if (lower === "input") {
    const inputType = String(props["type"] ?? "text").toLowerCase();
    if (inputType === "checkbox") return { kind: WireElementKind.Switch, defaultRole: "switch" };
    if (inputType === "range") return { kind: WireElementKind.Slider, defaultRole: "adjustable" };
    if (inputType === "date" || inputType === "time" || inputType === "datetime-local") {
      return { kind: WireElementKind.DatePicker };
    }
    return { kind: WireElementKind.TextField };
  }
  if (lower === "dialog" && props["role"] === "alertdialog") {
    return { kind: WireElementKind.Alert };
  }
  const html = HTML_ELEMENT_TABLE[lower];
  if (html) {
    return { kind: html.kind, defaultRole: html.defaultRole, defaultStyle: html.defaultStyle };
  }
  return { kind: WireElementKind.View };
}

function extractWireProps(
  type: string,
  props: Record<string, unknown>,
  defaultRole?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (defaultRole && props["accessibilityRole"] === undefined && props["role"] === undefined) {
    out["accessibilityRole"] = defaultRole;
  }
  for (const [k, v] of Object.entries(props)) {
    if (k === "children" || k === "style" || k === "ref" || k === "key" || v === undefined || typeof v === "function") {
      continue;
    }
    if (k === "alt" && type.toLowerCase() === "img") {
      out["accessibilityLabel"] = String(v);
    } else if (k === "src" && type.toLowerCase() === "img") {
      out["source"] = String(v);
    } else if (k === "aria-label") {
      out["accessibilityLabel"] = String(v);
    } else if (k === "data-testid") {
      out["testID"] = String(v);
    } else if (k === "selectable") {
      // Sent via OP_TEXT flags
      continue;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function extractHandlers(props: Record<string, unknown>): { handlers: Map<string, EventHandler>; mask: number } {
  const handlers = new Map<string, EventHandler>();
  let mask = 0;
  for (const [propName, eventName, bit] of EVENT_PROP_MAP) {
    const fn = props[propName];
    if (typeof fn === "function") {
      if (propName === "onChangeText") {
        handlers.set(eventName, (payload) => {
          (fn as (text: string) => void)(String(payload["value"] ?? ""));
        });
      } else if (propName === "onValueChange") {
        handlers.set(eventName, (payload) => {
          const val = payload["value"] !== undefined ? payload["value"] : payload["timestamp"] ?? payload["index"];
          (fn as (v: unknown) => void)(val);
        });
      } else {
        handlers.set(eventName, fn as EventHandler);
      }
      mask |= bit;
    }
  }
  return { handlers, mask };
}

function mergeStyle(defaultStyle: WeltStyleObject | undefined, propStyle: unknown): WeltStyleObject | null {
  let merged: WeltStyleObject | null = defaultStyle ? { ...defaultStyle } : null;
  const applyOne = (s: unknown): void => {
    if (!s) return;
    if (Array.isArray(s)) {
      for (const item of s) applyOne(item);
    } else if (typeof s === "object") {
      merged = merged ? { ...merged, ...(s as WeltStyleObject) } : { ...(s as WeltStyleObject) };
    }
  };
  applyOne(propStyle);
  return merged;
}

function retireSubtree(container: NativeContainer, node: NativeNodeInstance): void {
  const stack: NativeNodeInstance[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const c of cur.children) stack.push(c);
    container.liveBySlot.delete(cur.handle.slot);
    container.pool.retire(cur.handle);
    cur.parent = null;
    cur.attached = false;
  }
}

export function createHostConfig(): NativeReconcilerHostConfig<
  NativeNodeInstance,
  NativeNodeInstance,
  NativeContainer,
  { inText: boolean }
> {
  let updatePriority = 0;

  return {
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    isPrimaryRenderer: true,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,

    getRootHostContext() {
      return { inText: false };
    },
    getChildHostContext(parentCtx, type) {
      const lower = type.toLowerCase();
      const isText =
        type === "welt-text" ||
        lower === "p" ||
        lower === "span" ||
        lower === "label" ||
        lower === "strong" ||
        lower === "em" ||
        lower === "code" ||
        /^h[1-6]$/.test(lower);
      return { inText: parentCtx.inText || isText };
    },
    getPublicInstance(inst) {
      return inst;
    },
    prepareForCommit() {
      return null;
    },
    resetAfterCommit(container) {
      const b = container.builder;
      container.builder = null;
      if (!b || b.rowCount === 0) return;
      const bytes = b.finish();
      const err = container.bridge.commit(bytes);
      container.lastError = err;
      if (err) {
        console.error(`Welt commit refused (${err.code} @ row ${err.rowIndex}): ${err.reason}`);
      }
    },

    createInstance(type, props, container) {
      const { kind, defaultRole, defaultStyle } = resolveTag(type, props);
      const handle = container.pool.alloc();
      const wireProps = extractWireProps(type, props, defaultRole);
      const { handlers, mask } = extractHandlers(props);
      const mergedStyle = mergeStyle(defaultStyle, props["style"]);
      const selectable = Boolean(props["selectable"]);
      const inlineText =
        typeof props["children"] === "string" || typeof props["children"] === "number"
          ? String(props["children"])
          : "";

      const b = ensureBuilder(container);
      b.create(handle, kind, wireProps);
      if (mergedStyle) {
        const recs = compileStyleObject(mergedStyle);
        if (recs.length > 0) b.setStyle(handle, recs);
      }
      if (kind === WireElementKind.Text && selectable) {
        b.setText(handle, "", true);
      } else if (kind === WireElementKind.Button && inlineText.length > 0 && wireProps["title"] === undefined) {
        b.updateProps(handle, { title: inlineText });
      }
      if (mask !== 0) {
        b.registerEvents(handle, mask);
      }

      const inst: NativeNodeInstance = {
        handle,
        kind,
        tag: type,
        props: { ...props },
        parent: null,
        children: [],
        handlers,
        eventMask: mask,
        text: kind === WireElementKind.Button ? inlineText : "",
        attached: false,
      };
      container.liveBySlot.set(handle.slot, inst);
      return inst;
    },

    createTextInstance(text, container) {
      const handle = container.pool.alloc();
      const b = ensureBuilder(container);
      b.create(handle, WireElementKind.RawText);
      b.setText(handle, text, false);
      const inst: NativeNodeInstance = {
        handle,
        kind: WireElementKind.RawText,
        tag: "#text",
        props: {},
        parent: null,
        children: [],
        handlers: new Map(),
        eventMask: 0,
        text,
        attached: false,
      };
      container.liveBySlot.set(handle.slot, inst);
      return inst;
    },

    shouldSetTextContent(type, props) {
      if (type === "welt-button" || type.toLowerCase() === "button") {
        return typeof props["children"] === "string" || typeof props["children"] === "number";
      }
      return false;
    },

    appendInitialChild(parent, child) {
      const container = findContainerFor(parent);
      parent.children.push(child);
      child.parent = parent;
      child.attached = true;
      if (container) {
        ensureBuilder(container).insert(child.handle, parent.handle, WIRE_INDEX_APPEND);
      }
    },

    finalizeInitialChildren() {
      return false;
    },

    appendChild(parent, child) {
      const container = findContainerFor(parent);
      const alreadyParented = child.parent !== null || child.attached;
      if (child.parent) {
        const idx = child.parent.children.indexOf(child);
        if (idx >= 0) child.parent.children.splice(idx, 1);
      }
      parent.children.push(child);
      child.parent = parent;
      child.attached = true;
      if (container) {
        const b = ensureBuilder(container);
        if (alreadyParented) b.move(child.handle, parent.handle, WIRE_INDEX_APPEND);
        else b.insert(child.handle, parent.handle, WIRE_INDEX_APPEND);
      }
    },

    appendChildToContainer(container, child) {
      const alreadyAttached = child.attached;
      const oldIdx = container.rootChildren.indexOf(child);
      if (oldIdx >= 0) container.rootChildren.splice(oldIdx, 1);
      container.rootChildren.push(child);
      child.parent = null;
      child.attached = true;
      const b = ensureBuilder(container);
      if (alreadyAttached) b.move(child.handle, WIRE_ROOT, WIRE_INDEX_APPEND);
      else b.insert(child.handle, WIRE_ROOT, WIRE_INDEX_APPEND);
    },

    insertBefore(parent, child, beforeChild) {
      const container = findContainerFor(parent);
      const alreadyAttached = child.attached || child.parent !== null;
      if (child.parent) {
        const oldIdx = child.parent.children.indexOf(child);
        if (oldIdx >= 0) child.parent.children.splice(oldIdx, 1);
      }
      const idx = parent.children.indexOf(beforeChild);
      const insertAt = idx >= 0 ? idx : parent.children.length;
      parent.children.splice(insertAt, 0, child);
      child.parent = parent;
      child.attached = true;
      if (container) {
        const b = ensureBuilder(container);
        if (alreadyAttached) b.move(child.handle, parent.handle, insertAt);
        else b.insert(child.handle, parent.handle, insertAt);
      }
    },

    insertInContainerBefore(container, child, beforeChild) {
      const alreadyAttached = child.attached;
      const oldIdx = container.rootChildren.indexOf(child);
      if (oldIdx >= 0) container.rootChildren.splice(oldIdx, 1);
      const idx = container.rootChildren.indexOf(beforeChild);
      const insertAt = idx >= 0 ? idx : container.rootChildren.length;
      container.rootChildren.splice(insertAt, 0, child);
      child.parent = null;
      child.attached = true;
      const b = ensureBuilder(container);
      if (alreadyAttached) b.move(child.handle, WIRE_ROOT, insertAt);
      else b.insert(child.handle, WIRE_ROOT, insertAt);
    },

    removeChild(parent, child) {
      const container = findContainerFor(parent);
      const idx = parent.children.indexOf(child);
      if (idx >= 0) parent.children.splice(idx, 1);
      if (container) {
        ensureBuilder(container).remove(child.handle, true);
        retireSubtree(container, child);
      }
    },

    removeChildFromContainer(container, child) {
      const idx = container.rootChildren.indexOf(child);
      if (idx >= 0) container.rootChildren.splice(idx, 1);
      ensureBuilder(container).remove(child.handle, true);
      retireSubtree(container, child);
    },

    commitUpdate(instance, type, prevProps, nextProps) {
      const container = findContainerFor(instance);
      if (!container) return;
      const b = ensureBuilder(container);
      const { defaultRole, defaultStyle } = resolveTag(type, nextProps);

      // Diff non-style props
      const prevWire = extractWireProps(type, prevProps, defaultRole);
      const nextWire = extractWireProps(type, nextProps, defaultRole);
      const diff: Record<string, unknown> = {};
      let hasPropDiff = false;
      for (const [k, v] of Object.entries(nextWire)) {
        if (prevWire[k] !== v && JSON.stringify(prevWire[k]) !== JSON.stringify(v)) {
          diff[k] = v;
          hasPropDiff = true;
        }
      }
      for (const k of Object.keys(prevWire)) {
        if (!(k in nextWire)) {
          diff[k] = null;
          hasPropDiff = true;
        }
      }
      if (instance.kind === WireElementKind.Button) {
        const nextTitle =
          typeof nextProps["children"] === "string" || typeof nextProps["children"] === "number"
            ? String(nextProps["children"])
            : undefined;
        if (nextTitle !== undefined && nextWire["title"] === undefined && nextTitle !== instance.text) {
          diff["title"] = nextTitle;
          instance.text = nextTitle;
          hasPropDiff = true;
        }
      }
      if (hasPropDiff) {
        b.updateProps(instance.handle, diff);
      }

      // Diff style
      const prevStyle = mergeStyle(defaultStyle, prevProps["style"]);
      const nextStyle = mergeStyle(defaultStyle, nextProps["style"]);
      if (JSON.stringify(prevStyle) !== JSON.stringify(nextStyle)) {
        b.setStyle(instance.handle, compileStyleObject(nextStyle));
      }

      // Diff selectable text flag
      if (instance.kind === WireElementKind.Text) {
        const prevSel = Boolean(prevProps["selectable"]);
        const nextSel = Boolean(nextProps["selectable"]);
        if (prevSel !== nextSel) {
          b.setText(instance.handle, instance.text, nextSel);
        }
      }

      // Diff event handlers
      const { handlers, mask } = extractHandlers(nextProps);
      instance.handlers = handlers;
      if (mask !== instance.eventMask) {
        instance.eventMask = mask;
        b.registerEvents(instance.handle, mask);
      }
      instance.props = { ...nextProps };
    },

    commitTextUpdate(textInstance, _oldText, newText) {
      const container = findContainerFor(textInstance);
      textInstance.text = newText;
      if (container) {
        ensureBuilder(container).setText(textInstance.handle, newText, false);
      }
    },

    clearContainer(container) {
      for (const child of [...container.rootChildren]) {
        ensureBuilder(container).remove(child.handle, true);
        retireSubtree(container, child);
      }
      container.rootChildren.length = 0;
    },

    detachDeletedInstance() {},
    preparePortalMount() {},
    getCurrentUpdatePriority() {
      return updatePriority;
    },
    resolveUpdatePriority() {
      return updatePriority || 32; // DefaultEventPriority
    },
    setCurrentUpdatePriority(newPriority) {
      updatePriority = newPriority;
    },
    maySuspendCommit() {
      return false;
    },
    preloadInstance() {
      return true;
    },
    startSuspendingCommit() {},
    suspendInstance() {},
    waitForCommitToBeReady() {
      return null;
    },
    notPendingCommit: null,
    resetFormInstance() {},
    requestPostPaintCallback(cb) {
      setTimeout(() => cb(Date.now()), 0);
    },
    shouldAttemptEagerTransition() {
      return false;
    },
    trackSchedulerEvent() {},
    resolveEventType() {
      return null;
    },
    resolveEventTimeStamp() {
      return -1.1;
    },
  };
}

const activeContainers = new Set<NativeContainer>();

function findContainerFor(node: NativeNodeInstance): NativeContainer | null {
  for (const c of activeContainers) {
    if (c.liveBySlot.get(node.handle.slot) === node) return c;
  }
  return null;
}

let registeredFactory: ReconcilerFactory | null = null;

export function registerReconciler(factory: ReconcilerFactory): void {
  registeredFactory = factory;
}

export interface MountedNativeApp {
  readonly container: NativeContainer;
  readonly reconciler: NativeReconcilerInstance<NativeContainer>;
  readonly root: NativeFiberRoot;
  update(element: ReactNode): void;
  unmount(): void;
  dispatchEvent(slot: number, gen: number, eventName: string, payloadJSON?: string): boolean;
}

/**
 * Mounts a React 19 element tree onto a native host (iOS JavaScriptCore or the simulator).
 */
export function mountNativeApp(
  element: ReactNode,
  bridge?: NativeHostBridge,
  reconcilerFactory?: ReconcilerFactory,
): MountedNativeApp {
  const factory = reconcilerFactory ?? registeredFactory;
  if (!factory) {
    throw new Error(
      "No React reconciler registered. Bundle `react-reconciler` and call `registerReconciler(Reconciler)` before `mountNativeApp`.",
    );
  }

  const g = globalThis as Record<string, unknown>;
  const resolvedBridge: NativeHostBridge = bridge ?? {
    commit(buffer: Uint8Array) {
      const fn = g["__weltCommit"] as ((buf: Uint8Array) => NativeCommitError | null) | undefined;
      if (!fn) return null;
      return fn(buffer);
    },
  };

  if (g["__weltEnv"] && typeof g["__weltEnv"] === "object") {
    setNativeEnvironment(g["__weltEnv"] as Partial<NativeEnvironment>);
  }
  g["__weltOnEnvChange"] = (env: Partial<NativeEnvironment>) => {
    setNativeEnvironment(env);
  };

  const container: NativeContainer = {
    bridge: resolvedBridge,
    pool: new SlotPool(),
    liveBySlot: new Map(),
    rootChildren: [],
    commitSeq: 0,
    builder: null,
    lastError: null,
  };
  activeContainers.add(container);

  const reconciler = factory(createHostConfig());
  const reportError = (err: unknown): void => {
    const e = err instanceof Error ? err : new Error(String(err));
    const nativeReport = g["__weltReportError"] as
      | ((msg: string, file: string, line: number, col: number, stack: string) => void)
      | undefined;
    nativeReport?.(e.message, "react", 0, 0, e.stack ?? "");
  };

  // ConcurrentRoot = 1
  const root = reconciler.createContainer(
    container,
    1,
    null,
    false,
    null,
    "",
    reportError,
    reportError,
    reportError,
    null,
  );

  const dispatchEvent = (slot: number, gen: number, eventName: string, payloadJSON = "{}"): boolean => {
    const node = container.liveBySlot.get(slot);
    if (!node || node.handle.gen !== gen) {
      return false; // Refuse stale handle events silently
    }
    const handler = node.handlers.get(eventName);
    if (!handler) return false;
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(payloadJSON);
      if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
    } catch {
      payload = {};
    }
    const run = (): void => handler(payload);
    if (reconciler.flushSyncFromReconciler) {
      reconciler.flushSyncFromReconciler(run);
    } else if (reconciler.flushSync) {
      reconciler.flushSync(run);
    } else {
      run();
    }
    return true;
  };

  g["__weltOnEvent"] = (slot: number, gen: number, eventName: string, payloadJSON: string) => {
    dispatchEvent(slot, gen, eventName, payloadJSON);
  };

  const renderSync = (el: ReactNode): void => {
    if (reconciler.flushSyncFromReconciler) {
      reconciler.flushSyncFromReconciler(() => reconciler.updateContainer(el, root, null));
    } else if (reconciler.flushSync) {
      reconciler.flushSync(() => reconciler.updateContainer(el, root, null));
    } else {
      reconciler.updateContainer(el, root, null);
    }
  };

  renderSync(element);

  return {
    container,
    reconciler,
    root,
    update(nextEl: ReactNode) {
      renderSync(nextEl);
    },
    unmount() {
      renderSync(null);
      activeContainers.delete(container);
    },
    dispatchEvent,
  };
}
