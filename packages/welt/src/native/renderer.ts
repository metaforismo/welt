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

import { StyleDependency } from "./css.js";
import { PhoneStyles, htmlMapping, reportUnsupported, registerLink, click, type HostFiber } from "./html.js";
export { HTML_ELEMENT_TABLE, type HtmlNativeMapping } from "./html.js";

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
let styleEpoch = 0;
const styleRefresh = new WeakMap<NativeContainer, (flags: number) => void>();
const envListeners = new Set<(env: NativeEnvironment) => void>();

export function getNativeEnvironment(): NativeEnvironment {
  return currentEnv;
}

export function setNativeEnvironment(next: Partial<NativeEnvironment>): void {
  const previous = currentEnv;
  currentEnv = {
    ...currentEnv,
    ...next,
    safeArea: next.safeArea ? { ...currentEnv.safeArea, ...next.safeArea } : currentEnv.safeArea,
    window: next.window ? { ...currentEnv.window, ...next.window } : currentEnv.window,
  };
  const flags = (previous.colorScheme !== currentEnv.colorScheme ? StyleDependency.Appearance : 0) |
    (previous.fontScale !== currentEnv.fontScale ? StyleDependency.TextSize : 0);
  if (flags) {
    styleEpoch++;
    for (const container of activeContainers) styleRefresh.get(container)?.(flags);
  }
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
  omitted?: boolean;
  folded?: boolean;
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
  const nativeKind = Object.hasOwn(NATIVE_TAG_KINDS, type) ? NATIVE_TAG_KINDS[type] : undefined;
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
  return htmlMapping(lower, props) ?? { kind: WireElementKind.View };
}

function extractWireProps(
  type: string,
  props: Record<string, unknown>,
  defaultRole?: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!type.startsWith("welt-")) {
    const mapping = htmlMapping(type, props);
    if (mapping?.textStyle) out["textStyle"] = mapping.textStyle;
    if (props.id !== undefined) out["testID"] = String(props.id);
  }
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

function wireIndex(siblings: NativeNodeInstance[], index: number): number {
  let count = 0;
  for (let i = 0; i < index; i++) {
    const child = siblings[i]!;
    if (!child.omitted && !child.folded) count++;
  }
  return count;
}

const extendedLeaves = new WeakMap<NativeNodeInstance, NativeNodeInstance[]>();

// Keep separating spaces in the preceding run without changing React's child list.
function foldSpaces(parent: NativeNodeInstance, b: WireCommitBuilder) {
  if (parent.kind !== WireElementKind.Text || parent.tag.startsWith("welt-")) return;
  for (const leaf of extendedLeaves.get(parent) ?? []) {
    if (leaf.attached) b.setText(leaf.handle, leaf.text, false);
  }
  extendedLeaves.delete(parent);
  let previous: NativeNodeInstance | undefined;
  for (const [index, child] of parent.children.entries()) {
    if (child.omitted) continue;
    const fold = child.tag === "#text" && /^ +$/.test(child.text) &&
      previous?.kind === WireElementKind.Text && previous.children.length === 1 &&
      previous.children[0]?.tag === "#text";
    if (fold && previous) {
      const leaf = previous.children[0]!;
      const leaves = extendedLeaves.get(parent) ?? [];
      leaves.push(leaf);
      extendedLeaves.set(parent, leaves);
      b.setText(leaf.handle, leaf.text + child.text, false);
      previous = undefined;
      if (!child.folded) b.remove(child.handle, false);
    } else {
      if (child.folded) b.insert(child.handle, parent.handle, wireIndex(parent.children, index));
      previous = child;
    }
    child.folded = !!fold;
  }
}

function retireSubtree(container: NativeContainer, node: NativeNodeInstance): void {
  const stack: NativeNodeInstance[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const c of cur.children) {
      if (c.omitted || c.folded) ensureBuilder(container).remove(c.handle, true);
      stack.push(c);
    }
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
  const reported = new Set<string>();
  const styles = new PhoneStyles(reported);
  const changed = new Map<NativeNodeInstance, HostFiber | undefined>();
  function refresh(container: NativeContainer, flags: number) {
    styles.refresh(container.rootChildren, currentEnv, styleEpoch, flags, changed, (node, style) => {
      ensureBuilder(container).setStyle(node.handle, compileStyleObject(style));
    });
    changed.clear();
  }
  function flush(container: NativeContainer) {
    const b = container.builder;
    container.builder = null;
    if (!b || b.rowCount === 0) return;
    const bytes = b.finish();
    const err = container.bridge.commit(bytes);
    container.lastError = err;
    if (err) {
      console.error(`Welt commit refused (${err.code} @ row ${err.rowIndex}): ${err.reason}`);
    }
  }
  const paragraphs = new Set<NativeNodeInstance>();
  function dirty(node: NativeNodeInstance | null) {
    if (node?.kind === WireElementKind.Text && !node.tag.startsWith("welt-")) paragraphs.add(node);
  }

  return {
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    isPrimaryRenderer: true,
    noTimeout: -1,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,

    getRootHostContext(container) {
      if (!styleRefresh.has(container)) styleRefresh.set(container, flags => {
        const pending = container.builder !== null;
        refresh(container, flags);
        if (!pending) flush(container);
      });
      return { inText: false };
    },
    getChildHostContext(parentCtx, type) {
      const lower = type.toLowerCase();
      const kind = htmlMapping(lower, {})?.kind;
      return { inText: type === "welt-text" || type === "welt-button" ||
        kind === WireElementKind.Text || (parentCtx.inText && !kind) };
    },
    getPublicInstance(inst) {
      return inst;
    },
    prepareForCommit() {
      return null;
    },
    resetAfterCommit(container) {
      if (changed.size) refresh(container, 0);
      const b = container.builder;
      if (b) for (const node of paragraphs) {
        if (container.liveBySlot.get(node.handle.slot) === node) foldSpaces(node, b);
      }
      paragraphs.clear();
      flush(container);
    },

    createInstance(type, props, container, context, fiber?: HostFiber) {
      const unsupported = !Object.hasOwn(NATIVE_TAG_KINDS, type) && !htmlMapping(type, props);
      if (unsupported) reportUnsupported(type, fiber, currentEnv.isDev, reported);
      const { kind, defaultRole } = resolveTag(type, props);
      const handle = container.pool.alloc();
      const wireProps = extractWireProps(type, props, defaultRole);
      const { handlers, mask: bits } = extractHandlers(props);
      const mask = type === "a" && props.href && !context.inText ? bits | WireEventBit.press : bits;
      const selectable = Boolean(props["selectable"]);
      const inlineText =
        typeof props["children"] === "string" || typeof props["children"] === "number"
          ? String(props["children"])
          : "";

      const b = ensureBuilder(container);
      b.create(handle, kind, wireProps);
      const inst: NativeNodeInstance = {
        handle,
        kind,
        tag: type,
        omitted: unsupported || Boolean(props.hidden),
        props: { ...props },
        parent: null,
        children: [],
        handlers,
        eventMask: mask,
        text: kind === WireElementKind.Button ? inlineText : "",
        attached: false,
      };
      const recs = compileStyleObject(styles.create(inst, props, currentEnv, styleEpoch, fiber));
      if (recs.length > 0) b.setStyle(handle, recs);
      if (type === "br") {
        b.setText(handle, "\n", false);
      } else if (kind === WireElementKind.Text && selectable) {
        b.setText(handle, "", true);
      } else if (kind === WireElementKind.Button && inlineText.length > 0 && wireProps["title"] === undefined) {
        b.updateProps(handle, { title: inlineText });
      }
      if (mask !== 0) {
        b.registerEvents(handle, mask);
      }

      container.liveBySlot.set(handle.slot, inst);
      if (type === "a") registerLink(inst, fiber);
      return inst;
    },

    createTextInstance(text, container, context, fiber?: HostFiber) {
      const kind = context.inText ? WireElementKind.RawText : WireElementKind.Text;
      const handle = container.pool.alloc();
      const b = ensureBuilder(container);
      b.create(handle, kind);
      b.setText(handle, text, false);
      const inst: NativeNodeInstance = {
        handle,
        kind,
        tag: "#text",
        props: {},
        parent: null,
        children: [],
        handlers: new Map(),
        eventMask: 0,
        text,
        attached: false,
      };
      if (kind === WireElementKind.Text) {
        const recs = compileStyleObject(styles.create(inst, inst.props, currentEnv, styleEpoch, fiber));
        if (recs.length > 0) b.setStyle(handle, recs);
      }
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
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (child.omitted || child.folded) return;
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
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (child.omitted || child.folded) return;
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
      if (child.omitted || child.folded) return;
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
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (child.omitted || child.folded) return;
      if (container) {
        const b = ensureBuilder(container);
        if (alreadyAttached) b.move(child.handle, parent.handle, wireIndex(parent.children, insertAt));
        else b.insert(child.handle, parent.handle, wireIndex(parent.children, insertAt));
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
      if (child.omitted || child.folded) return;
      const b = ensureBuilder(container);
      if (alreadyAttached) b.move(child.handle, WIRE_ROOT, wireIndex(container.rootChildren, insertAt));
      else b.insert(child.handle, WIRE_ROOT, wireIndex(container.rootChildren, insertAt));
    },

    removeChild(parent, child) {
      dirty(parent);
      dirty(parent.parent);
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

    commitUpdate(instance, type, prevProps, nextProps, fiber?: HostFiber) {
      const container = findContainerFor(instance);
      if (!container) return;
      const b = ensureBuilder(container);
      const { defaultRole } = resolveTag(type, nextProps);

      dirty(instance);
      dirty(instance.parent);
      if (htmlMapping(type, nextProps) && !!instance.omitted !== Boolean(nextProps.hidden)) {
        const siblings = instance.parent?.children ?? container.rootChildren;
        instance.omitted = Boolean(nextProps.hidden);
        if (instance.omitted) b.remove(instance.handle, false);
        else b.insert(instance.handle, instance.parent?.handle ?? WIRE_ROOT, wireIndex(siblings, siblings.indexOf(instance)));
      }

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

      if (prevProps.style !== nextProps.style) changed.set(instance, fiber);

      // Diff selectable text flag
      if (instance.kind === WireElementKind.Text) {
        const prevSel = Boolean(prevProps["selectable"]);
        const nextSel = Boolean(nextProps["selectable"]);
        if (prevSel !== nextSel) {
          b.setText(instance.handle, instance.text, nextSel);
        }
      }

      // Diff event handlers
      const { handlers, mask: bits } = extractHandlers(nextProps);
      const mask = type === "a" && nextProps.href && instance.parent?.kind !== WireElementKind.Text
        ? bits | WireEventBit.press : bits;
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
      dirty(textInstance.parent);
      dirty(textInstance.parent?.parent ?? null);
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
    const htmlClick = eventName === "press" && !!htmlMapping(node.tag, node.props);
    if (!handler && !htmlClick) return false;
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(payloadJSON);
      if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
    } catch {
      payload = {};
    }
    const run = (): void => {
      if (htmlClick) click(node, payload);
      else handler?.(payload);
    };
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
      styleRefresh.delete(container);
    },
    dispatchEvent,
  };
}
