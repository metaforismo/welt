import { createContext, useEffect, useState, type ReactNode } from "react";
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
import {
  accessibility,
  roles,
  resolveNames,
  imageSource,
  mediaProps,
  inputKind,
  invisible,
  controlProps,
  syncForms,
  fieldEvent,
  semanticProps,
  sourceLocation,
  listRows,
  contentLabel,
  PhoneStyles,
  htmlMapping,
  reportUnsupported,
  registerLink,
  click,
  type HostFiber,
} from "./html.js";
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
  "welt-icon": WireElementKind.Icon,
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
  if (
    flags ||
    previous.window.width !== currentEnv.window.width ||
    previous.window.scale !== currentEnv.window.scale
  ) {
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
  ["onPressIn", "pressIn", WireEventBit.pressIn],
  ["onPressCancel", "pressCancel", WireEventBit.pressCancel],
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
  handle: WireHandle;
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
  hidden?: boolean;
  visibilityChanged?: boolean;
  folded?: boolean;
  deferred?: boolean;
  column?: WireHandle;
  ornament?: WireHandle;
  ornamentText?: string;
  markerRTL?: boolean;
  label?: string;
  value?: string;
  location?: string;
  expanded?: boolean;
  referenceLabel?: unknown;
  referenceHint?: unknown;
  imageSource?: string;
  player?: ReturnType<typeof createPlayer>;
  formCount?: number;
  fieldValue?: string;
  fieldChecked?: boolean;
  fieldPatch?: Record<string,unknown>;
  fieldLabel?: string;
  invalid?: string;
  activate?: () => void;
  toggle?: () => void;
  fallback?: NativeNodeInstance;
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
  structureVisits: number;
  structures: Map<string, Set<NativeNodeInstance>>;
  pending: Set<NativeNodeInstance>;
  ids: Map<string, NativeNodeInstance>;
  readers: Map<string, Set<NativeNodeInstance>>;
  formCount: number;
  formVisits: number;
  formsDirty: boolean;
  commitSeq: number;
  builder: WireCommitBuilder | null;
  lastError: NativeCommitError | null;
}

const formTags = new Set(["input", "button", "textarea", "select", "label", "fieldset"]);

function formMutation(container: NativeContainer, parent: NativeNodeInstance | null, delta = 0) {
  if (!container.formCount && !delta) return;
  if (delta) container.formsDirty = true;
  for (let p = parent; p; p = p.parent) {
    if (delta) p.formCount = (p.formCount ?? 0) + delta;
    if (p.tag === "label" || p.tag === "legend" || p.tag === "select") container.formsDirty = true;
  }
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
  if (lower === "input") return inputKind(props);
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
  mediaProps(type, props, out);
  controlProps(type,props,out);
  semanticProps(type, props, out);
  accessibility(type, props, out);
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

function section(tag: string) {
  return tag === "thead" || tag === "tbody" || tag === "tfoot";
}

function tableParent(node: NativeNodeInstance) {
  return node.tag === "table" || section(node.tag);
}

function eventBits(type: string, props: Record<string, unknown>, bits: number, inline: boolean) {
  if (type === "video" || type === "audio") return bits | WireEventBit.action | WireEventBit.error;
  if (type === "label") return bits | WireEventBit.press;
  if (type === "input" || type === "textarea" || type === "select") {
    const kind = type === "input" ? inputKind(props).kind : undefined;
    if (kind === WireElementKind.Button || kind === WireElementKind.Pressable) return bits | WireEventBit.press;
    return bits | WireEventBit.change | WireEventBit.submit;
  }
  if (type === "dialog") return bits | WireEventBit.dismiss | WireEventBit.cancel;
  if (type === "summary" || (type === "a" && props.href && !inline)) return bits | WireEventBit.press;
  return bits;
}

function makeColumn(container: NativeContainer, node: NativeNodeInstance, b: WireCommitBuilder) {
  node.column = container.pool.alloc();
  b.create(node.column, WireElementKind.View);
  b.setStyle(node.column, compileStyleObject({flexGrow: 1, flexBasis: 0}));
  b.insert(node.column, node.handle, WIRE_INDEX_APPEND);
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
    if (leaf.attached) b.setText(leaf.handle, leaf.hidden ? "" : leaf.text, false);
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
      b.setText(leaf.handle, (leaf.hidden ? "" : leaf.text) + (child.hidden ? "" : child.text), false);
      previous = undefined;
      if (!child.folded) b.remove(child.handle, false);
    } else {
      if (child.folded) b.insert(child.handle, parent.column ?? parent.handle, wireIndex(parent.children, index));
      previous = child;
    }
    child.folded = !!fold;
  }
}

function references(node: NativeNodeInstance) {
  return node.props["aria-labelledby"] || node.props["aria-describedby"];
}

function invalidateId(container: NativeContainer, id: string) {
  for (const reader of container.readers.get(id) ?? []) container.pending.add(reader);
}

function indexStructure(container: NativeContainer, node: NativeNodeInstance, mount: boolean) {
  const members = container.structures.get(node.tag);
  if (mount) members?.add(node);
  else members?.delete(node);
  if (node.props.id != null) {
    const id = String(node.props.id);
    if (mount) container.ids.set(id, node);
    else if (container.ids.get(id) === node) container.ids.delete(id);
    invalidateId(container, id);
  }
  if (references(node)) {
    for (const key of ["aria-labelledby", "aria-describedby"]) {
      if (!node.props[key]) continue;
      for (const id of String(node.props[key]).trim().split(/\s+/)) {
        const readers = container.readers.get(id) ?? new Set();
        if (mount) readers.add(node);
        else readers.delete(node);
        if (readers.size) container.readers.set(id, readers);
        else container.readers.delete(id);
      }
    }
  }
  if (!mount) container.pending.delete(node);
  else if (members || references(node) || node.referenceLabel || node.referenceHint) container.pending.add(node);
}

function touch(container: NativeContainer, node: NativeNodeInstance | null) {
  for (let p = node; p; p = p.parent) {
    if (container.structures.get(p.tag)?.has(p) || references(p)) container.pending.add(p);
    if (p.props.id != null) invalidateId(container, String(p.props.id));
    if (p.tag === "picture") {
      for (const child of p.children) if (child.tag === "img") container.pending.add(child);
    }
  }
}

function retireSubtree(container: NativeContainer, node: NativeNodeInstance): void {
  const stack: NativeNodeInstance[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    indexStructure(container, cur, false);
    cur.player?.dispose();
    if (cur.column) container.pool.retire(cur.column);
    if (cur.ornament) container.pool.retire(cur.ornament);
    if (cur.fallback) stack.push(cur.fallback);
    for (const c of cur.children) {
      if (!c.deferred && (c.omitted || c.folded)) ensureBuilder(container).remove(c.handle, true);
      stack.push(c);
    }
    container.liveBySlot.delete(cur.handle.slot);
    if (formTags.has(cur.tag)) {
      container.formCount--;
      container.formsDirty = true;
    }
    container.pool.retire(cur.handle);
    cur.parent = null;
    cur.attached = false;
  }
}

const HostTransitionContext = createContext(null);

function visibleStyle(node: NativeNodeInstance, style?: WeltStyleObject) {
  return compileStyleObject(node.hidden ? { ...style, display: "none" } : style);
}

export function createHostConfig(): NativeReconcilerHostConfig<
  NativeNodeInstance,
  NativeNodeInstance,
  NativeContainer,
  { inText: boolean; inDetails?: boolean }
> {
  let updatePriority = 0;
  const reported = new Set<string>();
  const styles = new PhoneStyles(reported);
  const changed = new Map<NativeNodeInstance, HostFiber | undefined>();
  function refresh(container: NativeContainer, flags: number) {
    styles.refresh(container.rootChildren, currentEnv, styleEpoch, flags, changed, (node, style) => {
      if (!node.deferred) ensureBuilder(container).setStyle(node.handle, visibleStyle(node, style));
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
  function warn(location: string, key: string, message: string) {
    const id = key + ":" + location.split(":")[0];
    if (!currentEnv.isDev || reported.has(id)) return;
    reported.add(id);
    console.warn(`WELT_HTML ${location} ${message}`);
  }

  function ornament(container: NativeContainer, node: NativeNodeInstance, text: string) {
    const rtl = styles.output(node)?.direction === "rtl";
    if (node.ornamentText === text && node.markerRTL === rtl) return;
    node.markerRTL = rtl;
    const b = ensureBuilder(container);
    node.ornamentText = text;
    if (!text) {
      if (node.ornament) {
        b.remove(node.ornament, true);
        container.pool.retire(node.ornament);
        node.ornament = undefined;
      }
      return;
    }
    if (!node.ornament) {
      const handle = node.ornament = container.pool.alloc();
      b.create(handle, WireElementKind.Text, { accessibilityHidden: true });
      b.insert(handle, node.handle, 0);
    }
    b.setStyle(
      node.ornament,
      compileStyleObject(
        { width: 24, textAlign: rtl ? "left" : "right", flexShrink: 0 },
      ),
    );
    b.setText(node.ornament, text, false);
  }

  function describe(container: NativeContainer, node: NativeNodeInstance, label: string, value: string) {
    if (node.label === label && node.value === value) return;
    node.label = label;
    node.value = value;
    ensureBuilder(container).updateProps(node.handle, { accessibilityLabel: label, accessibilityValue: value });
  }

  function syncList(container: NativeContainer, node: NativeNodeInstance) {
    const rows = listRows(node);
    const counts = new Map<string, number>();
    for (const {row, marker, label, position} of rows) {
      ornament(container, row, marker);
      describe(container, row, label, position);
      if (rows.length > 50 && currentEnv.isDev) {
        const shape = row.children.map(child => child.tag).join("/");
        counts.set(shape, (counts.get(shape) ?? 0) + 1);
      }
    }
    for (const count of counts.values()) if (count > 50) {
      warn(node.location ?? "unknown:0", "list", `${count} similar rows. Use <List> for recycling.`);
    }
  }

  // A closed disclosure retains React instances only. Reopening uses fresh wire generations.
  function conceal(container: NativeContainer, root: NativeNodeInstance) {
    const b = ensureBuilder(container);
    b.remove(root.handle, true);
    const stack = [root];
    while (stack.length) {
      const node = stack.pop()!;
      if (node.tag === "table") tableOrder.delete(node);
      for (const child of node.children) if (!child.deferred || section(child.tag)) {
        if (child.omitted || child.folded) b.remove(child.handle, true);
        stack.push(child);
      }
      if (node.fallback) stack.push(node.fallback);
      if (node.column) container.pool.retire(node.column);
      if (node.ornament) container.pool.retire(node.ornament);
      node.ornament = node.column = undefined;
      node.ornamentText = node.label = node.value = undefined;
      if (node.formCount) container.formsDirty = true;
      indexStructure(container, node, false);
      node.player?.dispose();
      node.referenceLabel = node.referenceHint = undefined;
      node.imageSource = undefined;
      node.fieldPatch = undefined;
      node.deferred = true;
      node.folded = false;
      container.liveBySlot.delete(node.handle.slot);
      container.pool.retire(node.handle);
      node.handle = container.pool.alloc();
      container.liveBySlot.set(node.handle.slot, node);
    }
  }

  function reveal(container: NativeContainer, node: NativeNodeInstance, parent: NativeNodeInstance, index: number) {
    const b = ensureBuilder(container);
    const mapping = htmlMapping(node.tag, node.props);
    const props = extractWireProps(node.tag,node.props,mapping?.defaultRole);
    if (node.kind === WireElementKind.Button && node.text) props.title = node.text;
    b.create(node.handle,node.kind,props);
    const records = visibleStyle(node, styles.output(node));
    if (records.length) b.setStyle(node.handle,records);
    if (node.tag === "#text" || node.tag === "br" || node.props.selectable) {
      b.setText(node.handle,node.hidden ? "" : node.tag === "br" ? "\n" : node.text,!!node.props.selectable);
    }
    if (node.eventMask) b.registerEvents(node.handle,node.eventMask);
    if (node.tag === "li") makeColumn(container,node,b);
    if (!node.omitted && !tableParent(parent)) b.insert(node.handle,parent.column ?? parent.handle,index);
    if (node.formCount) container.formsDirty = true;
    node.deferred = false;
    indexStructure(container, node, true);
    dirty(node);
  }

  function disclosure(container: NativeContainer, node: NativeNodeInstance) {
    const open = Boolean(node.props.open ?? node.expanded);
    let summary = node.children.find(child => child.tag === "summary");
    if (summary && node.fallback) {
      if (!node.fallback.deferred) ensureBuilder(container).remove(node.fallback.handle,true);
      retireSubtree(container,node.fallback);
      node.fallback = undefined;
    }
    if (!summary) {
      if (!node.fallback) {
        const handle = container.pool.alloc();
        node.fallback = { handle, kind: WireElementKind.Pressable, tag: "summary", props: {}, parent: node,
          children: [], handlers: new Map(), eventMask: WireEventBit.press, text: "", attached: true, deferred: true };
        container.liveBySlot.set(handle.slot,node.fallback);
        styles.create(node.fallback,{},currentEnv,styleEpoch);
      }
      summary = node.fallback;
    }
    if (summary.deferred) {
      reveal(container, summary, node, 0);
      if (summary === node.fallback) {
        const b = ensureBuilder(container);
        const title = summary.column = container.pool.alloc();
        b.create(title,WireElementKind.Text);
        b.setText(title,"Details",false);
        b.insert(title,summary.handle,0);
      }
    }
    describe(container,summary,summary === node.fallback ? "Details" : contentLabel(summary),open ? "expanded" : "collapsed");
    const b = ensureBuilder(container);
    const duration = (summary.props.style as WeltStyleObject | undefined)?.transitionDuration;
    const match = /^(\d*\.?\d+)(ms|s)$/.exec(String(duration));
    const props = { rotation: open ? 90 : 0, duration: match ? Number(match[1]) / (match[2] === "ms" ? 1000 : 1) : 0.25 };
    if (!summary.ornament) {
      const icon = summary.ornament = container.pool.alloc();
      b.create(icon,WireElementKind.Icon,{ name:"chevron.right",size:13,weight:"semibold", ...props });
      b.setStyle(icon,compileStyleObject({ color:"secondaryLabel",width:16,height:20,marginLeft:"auto",alignSelf:"center" }));
      b.insert(icon,summary.handle,WIRE_INDEX_APPEND);
    } else b.updateProps(summary.ornament,props);
    summary.toggle = () => {
      if (node.props.open == null) {
        node.expanded = !open;
        container.pending.add(node);
        syncStructures(container);
        flush(container);
      }
      const toggle = node.props.onToggle;
      if (typeof toggle === "function") toggle({ currentTarget: { ...node.props, open: !open }, newState: open ? "closed" : "open" });
    };
    for (const child of node.children) {
      if (child !== summary && !open && !child.deferred) conceal(container,child);
    }
    return open;
  }

  const tableOrder = new WeakMap<NativeNodeInstance, WireHandle[]>();

  function syncTable(container: NativeContainer, table: NativeNodeInstance) {
    const rows = table.children.flatMap(child => section(child.tag) ? child.children : [child])
      .filter(child => !child.omitted);
    const ordered = [...rows.filter(n => n.tag === "caption"), ...rows.filter(n => n.tag !== "caption")];
    const previous = tableOrder.get(table) ?? [];
    const existing = new Set(previous);
    let first = true;
    for (const [i, row] of ordered.entries()) {
      if (row.deferred) {
        reveal(container, row, table, i);
        revealChildren(container, row, true);
      }
      if (previous[i] !== row.handle) {
        const b = ensureBuilder(container);
        if (existing.has(row.handle)) b.move(row.handle,table.handle,i);
        else b.insert(row.handle,table.handle,i);
      }
      if (row.tag !== "tr") continue;
      if (first && row.ornament) {
        ensureBuilder(container).remove(row.ornament,true);
        container.pool.retire(row.ornament);
        row.ornament = undefined;
      } else if (!first && !row.ornament) {
        const b = ensureBuilder(container);
        const line = row.ornament = container.pool.alloc();
        b.create(line,WireElementKind.View,{accessibilityHidden:true});
        b.setStyle(line,compileStyleObject({position:"absolute",top:0,left:0,width:"100%",
          height:1/currentEnv.window.scale,backgroundColor:"separator"}));
        b.insert(line,row.handle,WIRE_INDEX_APPEND);
      }
      first = false;
    }
    tableOrder.set(table,ordered.map(row=>row.handle));
    return ordered;
  }

  function syncImage(container: NativeContainer, node: NativeNodeInstance) {
    const source = imageSource(node, currentEnv);
    if (node.imageSource !== source) {
      node.imageSource = source;
      ensureBuilder(container).updateProps(node.handle, { source });
    }
  }

  function revealChildren(container: NativeContainer, node: NativeNodeInstance, open: boolean) {
    const stack = [node];
    while (stack.length) {
      const parent = stack.pop()!;
      let index = parent.fallback ? 1 : 0;
      for (const child of parent.children) {
        if (parent === node && !open && child.tag !== "summary") continue;
        if (child.deferred) reveal(container, child, parent, index);
        if (!child.omitted && !child.folded) index++;
        if (!["select", "details", "table"].includes(child.tag)) stack.push(child);
      }
    }
  }

  function syncStructures(container: NativeContainer) {
    const holders = new Set<NativeNodeInstance>();
    // A disclosure can mount more structures while the pending set is draining.
    for (const node of container.pending) {
      if (node.deferred) continue;
      container.structureVisits++;
      if (references(node) || node.referenceLabel || node.referenceHint) holders.add(node);
      if (node.tag === "img") syncImage(container, node);
      node.player?.sync();
      if (node.tag === "table") syncTable(container, node);
      if (node.tag === "ul" || node.tag === "ol") syncList(container, node);
      if (node.tag !== "details") continue;
      const open = disclosure(container, node);
      revealChildren(container, node, open);
    }
    container.pending.clear();
    syncForms(container, (node, props) => ensureBuilder(container).updateProps(node.handle, props), node => {
      if (!(node.eventMask & WireEventBit.press)) {
        node.eventMask |= WireEventBit.press;
        ensureBuilder(container).registerEvents(node.handle, node.eventMask);
      }
    });
    for (const n of holders) {
      resolveNames(n, container.ids, (node, props) => ensureBuilder(container).updateProps(node.handle, props));
    }
  }

  const paragraphs = new Set<NativeNodeInstance>();
  function dirty(node: NativeNodeInstance | null) {
    if (node?.kind === WireElementKind.Text && !node.tag.startsWith("welt-")) paragraphs.add(node);
  }

  function visibility(node: NativeNodeInstance, hidden: boolean) {
    node.hidden = hidden;
    node.visibilityChanged = true;
    changed.set(node, changed.get(node));
  }
  function textVisibility(node: NativeNodeInstance, hidden: boolean, value = node.text) {
    node.hidden = hidden;
    node.text = value;
    dirty(node.parent);
    dirty(node.parent?.parent ?? null);
    const container = findContainerFor(node);
    if (container && !node.deferred) ensureBuilder(container).setText(node.handle, hidden ? "" : value, false);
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
        for (const n of container.structures.get("img")!) syncImage(container, n);
        if (!pending) flush(container);
      });
      return { inText: false };
    },
    getChildHostContext(parentCtx, type) {
      const lower = type.toLowerCase();
      const kind = htmlMapping(lower, {})?.kind;
      return { inDetails: parentCtx.inDetails || type === "details" || type === "select", inText: type === "welt-text" || type === "welt-button" ||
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
      syncStructures(container);
      const b = container.builder;
      if (b) for (const node of paragraphs) {
        if (!node.deferred && container.liveBySlot.get(node.handle.slot) === node) foldSpaces(node, b);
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
      const mask = eventBits(type,props,bits,context.inText);
      const selectable = Boolean(props["selectable"]);
      const inlineText =
        typeof props["children"] === "string" || typeof props["children"] === "number"
          ? String(props["children"])
          : "";

      const b = ensureBuilder(container);
      if (!context.inDetails && !section(type)) b.create(handle, kind, wireProps);
      const inst: NativeNodeInstance = {
        handle,
        kind,
        tag: type,
        deferred: context.inDetails || section(type),
        location: type === "ol" || type === "ul" ? sourceLocation(fiber) : undefined,
        omitted: unsupported || invisible(type,props),
        props: { ...props },
        parent: null,
        children: [],
        handlers,
        eventMask: mask,
        text: kind === WireElementKind.Button ? inlineText : "",
        attached: false,
      };
      if (formTags.has(type)) {
        inst.formCount = 1;
        container.formCount++;
        container.formsDirty = true;
      }
      const style = styles.create(inst, props, currentEnv, styleEpoch, fiber);
      if (!type.startsWith("welt-") && props.role && !roles.has(String(props.role))) {
        warn(sourceLocation(fiber), "role:" + props.role, "Unsupported role " + props.role);
      }
      if (type === "img" && props.alt == null) warn(sourceLocation(fiber), "alt", "Give img an alt attribute.");
      if (type === "video" || type === "audio") inst.player = createPlayer(container, inst, flush);
      if (type==="input" && props.type==="file") warn(sourceLocation(fiber),"file","input type=file is unsupported.");
      if (type==="select" && props.multiple) warn(sourceLocation(fiber),"multiple","select multiple is unsupported.");
      if (props.rowSpan != null && (type === "td" || type === "th")) {
        warn(sourceLocation(fiber), "rowSpan", "rowSpan is unsupported. Use separate rows.");
      }
      if (!inst.deferred) {
        const recs = compileStyleObject(style);
        if (recs.length > 0) b.setStyle(handle, recs);
        if (type === "br") b.setText(handle, "\n", false);
        else if (kind === WireElementKind.Text && selectable) b.setText(handle, "", true);
        else if (kind === WireElementKind.Button && inlineText.length > 0 && wireProps["title"] === undefined) {
          b.updateProps(handle, { title: inlineText });
        }
        if (mask !== 0) b.registerEvents(handle, mask);
        if (type === "li") makeColumn(container, inst, b);
      }

      container.liveBySlot.set(handle.slot, inst);
      if (!inst.deferred) indexStructure(container, inst, true);
      if (type === "a") registerLink(inst, fiber);
      return inst;
    },

    createTextInstance(text, container, context, fiber?: HostFiber) {
      const kind = context.inText ? WireElementKind.RawText : WireElementKind.Text;
      const handle = container.pool.alloc();
      const b = ensureBuilder(container);
      if (!context.inDetails) {
        b.create(handle, kind);
        b.setText(handle, text, false);
      }
      const inst: NativeNodeInstance = {
        handle,
        kind,
        tag: "#text",
        deferred: context.inDetails,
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
        if (!inst.deferred && recs.length > 0) b.setStyle(handle, recs);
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
      if (container) {
        if (child.parent) formMutation(container, child.parent, -(child.formCount ?? 0));
        formMutation(container, parent, child.formCount);
      }
      child.parent = parent;
      if (container) touch(container, parent);
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (tableParent(parent)) return;
      if (child.deferred || child.omitted || child.folded) return;
      if (container) {
        ensureBuilder(container).insert(child.handle, parent.column ?? parent.handle, WIRE_INDEX_APPEND);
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
      if (container) {
        if (child.parent) formMutation(container, child.parent, -(child.formCount ?? 0));
        formMutation(container, parent, child.formCount);
      }
      child.parent = parent;
      if (container) touch(container, parent);
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (tableParent(parent)) return;
      if (child.deferred || child.omitted || child.folded) return;
      if (container) {
        const b = ensureBuilder(container);
        if (alreadyParented) b.move(child.handle, parent.column ?? parent.handle, WIRE_INDEX_APPEND);
        else b.insert(child.handle, parent.column ?? parent.handle, WIRE_INDEX_APPEND);
      }
    },

    appendChildToContainer(container, child) {
      const alreadyAttached = child.attached;
      const oldIdx = container.rootChildren.indexOf(child);
      if (oldIdx >= 0) container.rootChildren.splice(oldIdx, 1);
      container.rootChildren.push(child);
      if (child.formCount) container.formsDirty = true;
      child.parent = null;
      child.attached = true;
      if (child.deferred || child.omitted || child.folded) return;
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
      if (container) {
        if (child.parent) formMutation(container, child.parent, -(child.formCount ?? 0));
        formMutation(container, parent, child.formCount);
      }
      child.parent = parent;
      if (container) touch(container, parent);
      dirty(parent);
      dirty(parent.parent);
      child.attached = true;
      if (tableParent(parent)) return;
      if (child.deferred || child.omitted || child.folded) return;
      if (container) {
        const b = ensureBuilder(container);
        if (alreadyAttached) b.move(child.handle, parent.column ?? parent.handle, wireIndex(parent.children, insertAt));
        else b.insert(child.handle, parent.column ?? parent.handle, wireIndex(parent.children, insertAt));
      }
    },

    insertInContainerBefore(container, child, beforeChild) {
      const alreadyAttached = child.attached;
      const oldIdx = container.rootChildren.indexOf(child);
      if (oldIdx >= 0) container.rootChildren.splice(oldIdx, 1);
      const idx = container.rootChildren.indexOf(beforeChild);
      const insertAt = idx >= 0 ? idx : container.rootChildren.length;
      container.rootChildren.splice(insertAt, 0, child);
      if (child.formCount) container.formsDirty = true;
      child.parent = null;
      child.attached = true;
      if (child.deferred || child.omitted || child.folded) return;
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
        touch(container, parent);
        formMutation(container, parent, -(child.formCount ?? 0));
        if (section(child.tag)) for (const row of child.children) {
          if (!row.deferred) ensureBuilder(container).remove(row.handle,true);
        }
        if (!child.deferred) ensureBuilder(container).remove(child.handle, true);
        retireSubtree(container, child);
      }
    },

    removeChildFromContainer(container, child) {
      const idx = container.rootChildren.indexOf(child);
      if (idx >= 0) container.rootChildren.splice(idx, 1);
      if (!child.deferred) ensureBuilder(container).remove(child.handle, true);
      retireSubtree(container, child);
    },

    commitUpdate(instance, type, prevProps, nextProps, fiber?: HostFiber) {
      const container = findContainerFor(instance);
      if (!container) return;
      const b = ensureBuilder(container);
      const { defaultRole } = resolveTag(type, nextProps);

      if (formTags.has(type) || type === "option") {
        const keys = new Set([...Object.keys(prevProps), ...Object.keys(nextProps)]);
        for (const key of keys)
          if (key !== "children" && prevProps[key] !== nextProps[key]) container.formsDirty = true;
      }
      dirty(instance);
      dirty(instance.parent);
      if (htmlMapping(type, nextProps) && !!instance.omitted !== invisible(type,nextProps)) {
        const siblings = instance.parent?.children ?? container.rootChildren;
        instance.omitted = invisible(type,nextProps);
        if (!instance.deferred) {
          if (instance.omitted) b.remove(instance.handle, false);
          else if (!instance.parent || !tableParent(instance.parent)) {
            b.insert(instance.handle, instance.parent?.column ?? instance.parent?.handle ?? WIRE_ROOT, wireIndex(siblings, siblings.indexOf(instance)));
          }
        }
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
      if (hasPropDiff && !instance.deferred) {
        b.updateProps(instance.handle, diff);
      }

      if (
        prevProps.style !== nextProps.style ||
        prevProps.colSpan !== nextProps.colSpan ||
        prevProps.rows !== nextProps.rows ||
        prevProps.dir !== nextProps.dir ||
        prevProps.width !== nextProps.width ||
        prevProps.height !== nextProps.height
      )
        changed.set(instance, fiber);

      // Diff selectable text flag
      if (instance.kind === WireElementKind.Text) {
        const prevSel = Boolean(prevProps["selectable"]);
        const nextSel = Boolean(nextProps["selectable"]);
        if (!instance.deferred && prevSel !== nextSel) {
          b.setText(instance.handle, instance.text, nextSel);
        }
      }

      // Diff event handlers
      const { handlers, mask: bits } = extractHandlers(nextProps);
      const mask =
        eventBits(type, nextProps, bits, instance.parent?.kind === WireElementKind.Text) |
        (type === "button" && instance.activate ? WireEventBit.press : 0);
      instance.handlers = handlers;
      if (mask !== instance.eventMask) {
        instance.eventMask = mask;
        if (!instance.deferred) b.registerEvents(instance.handle, mask);
      }
      const reindex =
        prevProps.id !== nextProps.id ||
        prevProps["aria-labelledby"] !== nextProps["aria-labelledby"] ||
        prevProps["aria-describedby"] !== nextProps["aria-describedby"];
      if (reindex && !instance.deferred) indexStructure(container, instance, false);
      instance.props = { ...nextProps };
      if (reindex && !instance.deferred) indexStructure(container, instance, true);
      if (hasPropDiff || prevProps.style !== nextProps.style) touch(container, instance);
    },

    commitTextUpdate(textInstance, _oldText, newText) {
      const container = findContainerFor(textInstance);
      if (container) {
        formMutation(container, textInstance.parent);
        touch(container, textInstance.parent);
      }
      textInstance.text = newText;
      dirty(textInstance.parent);
      dirty(textInstance.parent?.parent ?? null);
      if (container && !textInstance.deferred) {
        ensureBuilder(container).setText(textInstance.handle, textInstance.hidden ? "" : newText, false);
      }
    },

    clearContainer(container) {
      for (const child of [...container.rootChildren]) {
        if (!child.deferred) ensureBuilder(container).remove(child.handle, true);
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
    hideInstance(node) { visibility(node, true); },
    unhideInstance(node) { visibility(node, false); },
    hideTextInstance(node) { textVisibility(node, true); },
    unhideTextInstance(node, value) { textVisibility(node, false, value); },
    ...{
      HostTransitionContext,
      NotPendingTransition: null,
      suspendOnActiveViewTransition() {},
      maySuspendCommitOnUpdate() { return false; },
      maySuspendCommitInSyncRender() { return false; },
      getSuspendedCommitReason() { return null; },
      resetTextContent(node: NativeNodeInstance) { textVisibility(node, !!node.hidden, ""); },
    },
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
    structureVisits: 0,
    structures: new Map(["table", "ul", "ol", "details", "img", "video", "audio"].map(tag => [tag, new Set()])),
    pending: new Set(),
    ids: new Map(),
    readers: new Map(),
    formCount: 0,
    formVisits: 0,
    formsDirty: false,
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
    for (let p: NativeNodeInstance | null = node; p; p = p.parent) {
      if (p.props.inert && ["press", "pressIn", "change", "submit", "focus"].includes(eventName)) return false;
    }
    const handler = node.handlers.get(eventName);
    const htmlClick = eventName === "press" && !!htmlMapping(node.tag, node.props);
    const dismiss = node.tag === "dialog" && (eventName === "dismiss" || eventName === "cancel");
    const field = ["input","textarea","select"].includes(node.tag) && ["change","focus","blur","submit"].includes(eventName);
    if (node.deferred || (!handler && !htmlClick && !dismiss && !field && !node.player)) return false;
    let payload: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(payloadJSON);
      if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
    } catch {
      payload = {};
    }
    const run = (): void => {
      if (node.player && (eventName === "action" || eventName === "error")) {
        node.player.receive(eventName === "error" ? "error" : String(payload.event), payload);
      } else if (dismiss) {
        let prevented = false;
        const event = { currentTarget: node.props, preventDefault() { prevented = true; } };
        if (typeof node.props.onCancel === "function") node.props.onCancel(event);
        if (!prevented && typeof node.props.onClose === "function") node.props.onClose(event);
      } else if (field) {
        fieldEvent(node,eventName,payload,container.rootChildren,(item,props)=>ensureBuilder(container).updateProps(item.handle,props));
      } else if (htmlClick) click(node, payload);
      else handler?.(payload);
    };
    if (reconciler.flushSyncFromReconciler) {
      reconciler.flushSyncFromReconciler(run);
    } else if (reconciler.flushSync) {
      reconciler.flushSync(run);
    } else {
      run();
    }
    if (dismiss && node.props.open && container.liveBySlot.get(slot) === node) {
      const b = ensureBuilder(container);
      b.updateProps(node.handle, {open:true});
    }
    if (container.builder) {
      const b = container.builder;
      container.builder = null;
      container.lastError = container.bridge.commit(b.finish());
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

// A player owns its poster or audio controls. They have no React children to reconcile.
function createPlayer(container: NativeContainer, n: NativeNodeInstance, flush: (c: NativeContainer) => void) {
  let paused = !n.props.autoPlay,
    ended = false,
    time = 0,
    duration = 0,
    first = false;
  let previous = n.props;
  const parts: WireHandle[] = [];
  function clear(remove: boolean) {
    for (const h of parts) {
      if (remove) ensureBuilder(container).remove(h, true);
      container.liveBySlot.delete(h.slot);
      container.pool.retire(h);
    }
    parts.length = 0;
  }
  function part(kind: WireElementKindValue, props: Record<string, unknown>, style: WeltStyleObject) {
    const b = ensureBuilder(container),
      h = container.pool.alloc();
    parts.push(h);
    b.create(h, kind, props);
    b.setStyle(h, compileStyleObject(style));
    b.insert(h, n.handle, WIRE_INDEX_APPEND);
    return h;
  }
  function draw(seek = false) {
    const b = ensureBuilder(container);
    b.updateProps(n.handle, {
      paused,
      currentTime: time,
      ...(seek ? { seekTo: time } : {}),
      accessibilityValue: (paused ? "paused " : "playing ") + time,
    });
    if (n.tag === "video") {
      if (first || !n.props.poster) clear(true);
      else if (!parts.length)
        part(
          WireElementKind.Image,
          { source: n.props.poster, resizeMode: "contain", accessibilityHidden: true },
          { position: "absolute", top: 0, left: 0, width: "100%", height: "100%" },
        );
      return;
    }
    if (!n.props.controls) return clear(true);
    if (!parts.length) {
      const handle = part(WireElementKind.Button, {}, { height: 44, width: 76 });
      b.registerEvents(handle, WireEventBit.press);
      container.liveBySlot.set(handle.slot, {
        handle,
        kind: WireElementKind.Button,
        tag: "welt-button",
        props: {},
        parent: n,
        children: [],
        handlers: new Map([["press", () => playback(!paused)]]),
        eventMask: WireEventBit.press,
        text: "",
        attached: true,
      });
      part(WireElementKind.ProgressView, {}, { flexGrow: 1 });
      part(WireElementKind.Text, {}, { width: 64, textAlign: "right" });
    }
    b.updateProps(parts[0]!, { title: paused ? "Play" : "Pause" });
    b.updateProps(parts[1]!, { value: time, total: duration || 1 });
    b.setText(parts[2]!, Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0"), false);
  }
  function emit(name: string, data: Record<string, unknown> = {}) {
    const fn = n.props[name];
    if (typeof fn === "function") fn({ ...data, target: n, currentTarget: n });
  }
  function active() {
    return !n.deferred && container.liveBySlot.get(n.handle.slot) === n;
  }
  function playback(stop: boolean) {
    if (!active() || paused === stop) return;
    paused = stop;
    if (!stop) ended = false;
    draw();
    flush(container);
    emit(stop ? "onPause" : "onPlay");
  }
  Object.defineProperties(n, {
    play: { value: () => playback(false) },
    pause: { value: () => playback(true) },
    currentTime: {
      get: () => time,
      set: (v: number) => {
        if (!active() || !Number.isFinite(v)) return;
        time = Math.max(0, Math.min(v, duration || Infinity));
        ended = false;
        draw(true);
        flush(container);
      },
    },
    duration: { get: () => duration },
    paused: { get: () => paused },
    ended: { get: () => ended },
  });
  let initialized = false;
  return {
    sync() {
      if (initialized && previous === n.props) return;
      if (!initialized || previous.src !== n.props.src) {
        time = duration = 0;
        first = ended = false;
        paused = !n.props.autoPlay;
      }
      if (previous.autoPlay !== n.props.autoPlay) paused = !n.props.autoPlay;
      if (previous.poster !== n.props.poster || previous.src !== n.props.src) clear(true);
      previous = n.props;
      initialized = true;
      draw();
    },
    receive(event: string, data: Record<string, unknown>) {
      switch (event) {
        case "play":
          return playback(false);
        case "pause":
          return playback(true);
        case "firstFrame":
          first = true;
          break;
        case "loadedmetadata":
          duration = Number(data.duration);
          emit("onLoadedMetadata", data);
          break;
        case "timeupdate":
          time = Number(data.currentTime);
          emit("onTimeUpdate", data);
          break;
        case "ended":
          if (n.props.loop) time = 0;
          else {
            ended = paused = true;
            emit("onEnded", data);
          }
          break;
        case "error":
          emit("onError", data);
          return;
        default:
          return;
      }
      if (active()) draw();
    },
    dispose() {
      paused = true;
      initialized = false;
      clear(false);
    },
  };
}
