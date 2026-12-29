import type { ReactNode } from "react";
import { WasmLayoutEngine, type LayoutRect, type LayoutSize } from "./layout-wasm.js";
import type { ReconcilerFactory } from "./reconciler-types.js";
import type { SimulatorSwiftEngine, SimulatorSwiftEvaluation } from "./swift-bridge.js";
import {
  mountNativeApp,
  setNativeEnvironment,
  type MountedNativeApp,
  type NativeCommitError,
  type NativeHostBridge,
} from "./renderer.js";
import {
  WIRE_FLAG_RESET,
  WIRE_HEADER_SIZE,
  WIRE_INDEX_APPEND,
  WIRE_MAGIC,
  WIRE_REMOVE_DESTROY,
  WIRE_ROW_STRIDE,
  WIRE_TEXT_SELECTABLE,
  WIRE_VERSION,
  WireElementKind,
  WireOpcode,
  type WireElementKindValue,
  type WireStyleRecord,
} from "./wire.js";

/** Product-agnostic text measurement request accepted by a simulator painter backend. */
export interface SimulatorTextMeasureRequest {
  readonly runs: ReadonlyArray<{
    readonly text: string;
    readonly size: number;
    readonly weight: number;
    readonly design?: "default" | "rounded" | "serif" | "monospaced";
    readonly tracking?: number;
    readonly lineHeight?: number | null;
    readonly italic?: boolean;
  }>;
  readonly maxWidth?: number | null;
  readonly maxLines?: number | null;
  readonly textSize?: string;
  readonly boldText?: boolean;
  readonly scale?: number;
}

export interface SimulatorTextMeasureResult {
  readonly width: number;
  readonly height: number;
  readonly lines?: ReadonlyArray<{
    readonly text: string;
    readonly width: number;
    readonly y: number;
    readonly height: number;
  }>;
  readonly truncated?: boolean;
}

export interface SimulatorColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

/**
 * Product-agnostic render-tree node shape matching the simulator's painter contract
 * (identical layout and visual schema so the simulator paints real iOS controls without Xcode).
 */
export interface SimulatorRenderNode {
  readonly id: string;
  readonly viewPath: string;
  readonly typeName: string;
  readonly kind: Record<string, unknown>;
  readonly frame: LayoutRect;
  readonly contentSize: readonly [number, number];
  readonly style: Record<string, unknown>;
  readonly source: null;
  readonly tapActionId: string | null;
  readonly longPressActionId: string | null;
  readonly dragActionId: string | null;
  readonly interactive: boolean;
  readonly depth: number;
  readonly children: SimulatorRenderNode[];
}

export interface SimulatorHardwareState {
  readonly deviceId: string;
  readonly orientation: "portrait" | "landscape";
  readonly appearance: "light" | "dark";
  readonly dynamicType: string;
  readonly boldText: boolean;
  readonly layoutDirection: "leftToRight" | "rightToLeft";
  readonly reduceMotion: boolean;
  readonly seed: number;
}

export interface SimulatorRenderTree {
  readonly schemaVersion: number;
  readonly frame: number;
  readonly timestampMs: number;
  readonly hardware: SimulatorHardwareState;
  readonly device: {
    readonly id: string;
    readonly widthPt: number;
    readonly heightPt: number;
    readonly scale: number;
  };
  readonly root: SimulatorRenderNode;
}

/** Product-agnostic painter interface offered by the simulator side. */
export interface SimulatorPainter {
  readonly measureText?: (req: SimulatorTextMeasureRequest) => SimulatorTextMeasureResult;
  readonly paintTree?: (tree: SimulatorRenderTree, hardware: SimulatorHardwareState, scale: number) => Uint8Array;
}

export interface SimulatorDeviceSpec {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly safeTop: number;
  readonly safeBottom: number;
  readonly navBarHeight: number;
  readonly tabBarHeight: number;
}

export const DEFAULT_SIMULATOR_DEVICE: SimulatorDeviceSpec = {
  id: "phone-393x852",
  width: 393,
  height: 852,
  scale: 3,
  safeTop: 59,
  safeBottom: 34,
  navBarHeight: 44,
  tabBarHeight: 49,
};

export interface SimulatorFrameEntry {
  readonly slot: number;
  readonly kind: string;
  readonly testID: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SimulatorElementDescription {
  readonly place?: "bar";
  readonly slot: number;
  readonly kind: string;
  readonly role: string;
  readonly testID: string;
  readonly label: string;
  readonly value: string | null;
  readonly interactive: boolean;
  readonly frame: LayoutRect;
}

export interface SimulatorScreenDescription {
  readonly title: string | null;
  readonly appearance: "light" | "dark";
  readonly size: { readonly width: number; readonly height: number };
  readonly elements: readonly SimulatorElementDescription[];
  readonly summary: string;
}

export interface SimulatorActionResult {
  readonly ok: boolean;
  readonly targetSlot: number | null;
  readonly reason?: string;
}

/** Product-agnostic interactive simulator session interface. */
export interface SimulatorSession {
  describe(): SimulatorScreenDescription;
  /** Begin a press at the target origin. */
  pressIn(target: string): boolean;
  /** Cancel a press before activation. */
  pressCancel(target: string): boolean;
  tap(target: string | { readonly x: number; readonly y: number }): SimulatorActionResult;
  type(text: string, target?: string): SimulatorActionResult;
  enter(): SimulatorActionResult;
  scroll(deltaY: number, options?: { readonly target?: string; readonly deltaX?: number }): SimulatorActionResult;
  picture(scale?: number): Uint8Array;
  frames(): SimulatorFrameEntry[];
  renderTree(): SimulatorRenderTree;
  setHardware(patch: Partial<SimulatorHardwareState>): void;
  update(element: ReactNode): void;
  destroy(): void;
}

interface SimNode {
  readonly slot: number;
  readonly gen: number;
  readonly kind: WireElementKindValue;
  parentSlot: number | null;
  children: number[];
  styleId: number;
  inlineStyles: Map<number, WireStyleRecord>;
  props: Record<string, unknown>;
  text: string;
  selectable: boolean;
  eventMaskLo: number;
  rect: LayoutRect;
  absRect: LayoutRect;
  contentSize: LayoutSize;
  scrollX: number;
  scrollY: number;
  visibleOnScreen: boolean;
}

const textDecoder = new TextDecoder("utf-8", { fatal: true });

function decodeBinaryProps(bytes: Uint8Array): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (bytes.byteLength === 0) return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = dv.getUint16(0, true);
  let cur = 4;
  for (let i = 0; i < count; i++) {
    const kLen = dv.getUint16(cur, true);
    const tag = dv.getUint8(cur + 2);
    cur += 4;
    const key = textDecoder.decode(bytes.subarray(cur, cur + kLen));
    cur += kLen;
    switch (tag) {
      case 0: out[key] = null; break;
      case 1: out[key] = dv.getUint8(cur++) === 1; break;
      case 2: out[key] = dv.getInt32(cur, true); cur += 4; break;
      case 3: out[key] = dv.getFloat64(cur, true); cur += 8; break;
      case 4: {
        const len = dv.getUint32(cur, true);
        cur += 4;
        out[key] = textDecoder.decode(bytes.subarray(cur, cur + len));
        cur += len;
        break;
      }
      case 5: {
        const n = dv.getUint32(cur, true);
        cur += 4;
        const arr: string[] = [];
        for (let j = 0; j < n; j++) {
          const len = dv.getUint32(cur, true);
          cur += 4;
          arr.push(textDecoder.decode(bytes.subarray(cur, cur + len)));
          cur += len;
        }
        out[key] = arr;
        break;
      }
      case 6: {
        const len = dv.getUint32(cur, true);
        cur += 4;
        out[key] = JSON.parse(textDecoder.decode(bytes.subarray(cur, cur + len)));
        cur += len;
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function decodeBinaryStyle(bytes: Uint8Array): WireStyleRecord[] {
  const count = Math.floor(bytes.byteLength / 8);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: WireStyleRecord[] = [];
  for (let i = 0; i < count; i++) {
    const off = i * 8;
    const propId = dv.getUint16(off, true);
    const tag = dv.getUint8(off + 2);
    let value: number;
    if (tag === 1 || tag === 2 || tag === 5) value = dv.getFloat32(off + 4, true);
    else if (tag === 6) value = dv.getInt32(off + 4, true);
    else value = dv.getUint32(off + 4, true);
    out.push({ propId, tag, value });
  }
  return out;
}

const KIND_NAMES: Readonly<Record<number, string>> = {
  [WireElementKind.View]: "View",
  [WireElementKind.Text]: "Text",
  [WireElementKind.Image]: "Image",
  [WireElementKind.Scroll]: "Scroll",
  [WireElementKind.List]: "List",
  [WireElementKind.TextField]: "TextField",
  [WireElementKind.TextArea]: "TextArea",
  [WireElementKind.Pressable]: "Pressable",
  [WireElementKind.Switch]: "Switch",
  [WireElementKind.Slider]: "Slider",
  [WireElementKind.Button]: "Button",
  [WireElementKind.Picker]: "Picker",
  [WireElementKind.DatePicker]: "DatePicker",
  [WireElementKind.Alert]: "Alert",
  [WireElementKind.Sheet]: "Sheet",
  [WireElementKind.NavStack]: "NavStack",
  [WireElementKind.NavScreen]: "NavScreen",
  [WireElementKind.TabBar]: "TabBar",
  [WireElementKind.TabItem]: "TabItem",
  [WireElementKind.RawText]: "RawText",
  [WireElementKind.SwiftView]: "SwiftView",
  [WireElementKind.Canvas]: "Canvas",
  [WireElementKind.WebView]: "WebView",
  [WireElementKind.Map]: "Map",
  [WireElementKind.Video]: "Video",
  [WireElementKind.SegmentedControl]: "SegmentedControl",
  [WireElementKind.Stepper]: "Stepper",
  [WireElementKind.Menu]: "Menu",
  [WireElementKind.ContextMenu]: "ContextMenu",
  [WireElementKind.Toolbar]: "Toolbar",
  [WireElementKind.SearchField]: "SearchField",
  [WireElementKind.ProgressView]: "ProgressView",
  [WireElementKind.ColorPicker]: "ColorPicker",
  [WireElementKind.ShareLink]: "ShareLink",
  [WireElementKind.Gauge]: "Gauge",
  [WireElementKind.Icon]: "Icon",
};

function resolveColor(record: WireStyleRecord | undefined, dark: boolean): SimulatorColor | null {
  if (!record) return null;
  if (record.tag === 4) {
    const bits = record.value >>> 0;
    return {
      r: ((bits >>> 24) & 0xff) / 255,
      g: ((bits >>> 16) & 0xff) / 255,
      b: ((bits >>> 8) & 0xff) / 255,
      a: (bits & 0xff) / 255,
    };
  }
  if (record.tag === 7) {
    const id = record.value >>> 0;
    const lightMap: Record<number, SimulatorColor> = {
      1: { r: 0, g: 0, b: 0, a: 1 },
      2: { r: 0.235, g: 0.235, b: 0.263, a: 0.6 },
      3: { r: 0.235, g: 0.235, b: 0.263, a: 0.3 },
      4: { r: 1, g: 1, b: 1, a: 1 },
      5: { r: 0.949, g: 0.949, b: 0.969, a: 1 },
      6: { r: 1, g: 1, b: 1, a: 1 },
      7: { r: 0.235, g: 0.235, b: 0.263, a: 0.29 },
      8: { r: 0, g: 0.478, b: 1, a: 1 },
      9: { r: 1, g: 0.231, b: 0.188, a: 1 },
      10: { r: 0.204, g: 0.78, b: 0.349, a: 1 },
      11: { r: 1, g: 0.584, b: 0, a: 1 },
      12: { r: 0.557, g: 0.557, b: 0.576, a: 1 },
      13: { r: 0.471, g: 0.471, b: 0.502, a: 0.2 },
      14: { r: 0.471, g: 0.471, b: 0.502, a: 0.16 },
    };
    const darkMap: Record<number, SimulatorColor> = {
      1: { r: 1, g: 1, b: 1, a: 1 },
      2: { r: 0.922, g: 0.922, b: 0.961, a: 0.6 },
      3: { r: 0.922, g: 0.922, b: 0.961, a: 0.3 },
      4: { r: 0, g: 0, b: 0, a: 1 },
      5: { r: 0.11, g: 0.11, b: 0.118, a: 1 },
      6: { r: 0.173, g: 0.173, b: 0.18, a: 1 },
      7: { r: 0.329, g: 0.329, b: 0.345, a: 0.6 },
      8: { r: 0.039, g: 0.518, b: 1, a: 1 },
      9: { r: 1, g: 0.271, b: 0.227, a: 1 },
      10: { r: 0.188, g: 0.82, b: 0.345, a: 1 },
      11: { r: 1, g: 0.624, b: 0.039, a: 1 },
      12: { r: 0.557, g: 0.557, b: 0.576, a: 1 },
      13: { r: 0.471, g: 0.471, b: 0.502, a: 0.36 },
      14: { r: 0.471, g: 0.471, b: 0.502, a: 0.32 },
    };
    return (dark ? darkMap[id] : lightMap[id]) ?? null;
  }
  return null;
}

const FONT_SCALE_BY_DYNAMIC_TYPE: Readonly<Record<string, number>> = {
  xSmall: 0.823,
  small: 0.882,
  medium: 0.941,
  large: 1.0,
  xLarge: 1.118,
  xxLarge: 1.235,
  xxxLarge: 1.353,
  accessibility1: 1.786,
  accessibility2: 2.143,
  accessibility3: 2.643,
  accessibility4: 3.143,
  accessibility5: 3.571,
};

function weightName(weight: number): string {
  if (weight <= 150) return "ultraLight";
  if (weight <= 250) return "thin";
  if (weight <= 350) return "light";
  if (weight <= 450) return "regular";
  if (weight <= 550) return "medium";
  if (weight <= 650) return "semibold";
  if (weight <= 750) return "bold";
  if (weight <= 850) return "heavy";
  return "black";
}

function charAdvanceRatio(ch: string, monospace: boolean): number {
  if (monospace) return 0.6;
  if (ch === " ") return 0.27;
  if ("ilI!|.,:;'`".includes(ch)) return 0.26;
  if ("fjrt()-[]/\\".includes(ch)) return 0.35;
  if ("mwMW".includes(ch)) return ch === ch.toUpperCase() ? 0.85 : 0.78;
  if ("GOQDHU".includes(ch)) return 0.73;
  if (ch >= "A" && ch <= "Z") return 0.64;
  if (ch >= "0" && ch <= "9") return 0.56;
  if ("—–@#%&".includes(ch)) return 0.82;
  if (ch === "·") return 0.3;
  return 0.51;
}

function measurePlainWidth(text: string, fontSize: number, weight: number, monospace: boolean): number {
  const weightMul = weight >= 700 ? 1.045 : weight >= 600 ? 1.025 : 1.0;
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    w += charAdvanceRatio(text[i]!, monospace) * fontSize * weightMul;
  }
  return w;
}

function fallbackMeasureText(
  text: string,
  fontSize: number,
  maxWidth: number,
  lineHeight?: number | null,
  weight = 400,
  monospace = false,
): LayoutSize {
  const lh = lineHeight ?? fontSize * 1.195;
  if (!text) return { width: 0, height: Math.ceil(lh) };
  const naturalW = measurePlainWidth(text, fontSize, weight, monospace);
  if (!Number.isFinite(maxWidth) || maxWidth <= 0 || naturalW <= maxWidth) {
    return { width: Math.ceil(naturalW), height: Math.ceil(lh) };
  }
  // Word-wrap across explicit newlines and whitespace
  const paragraphs = text.split("\n");
  let lines = 0;
  let widest = 0;
  const spaceW = charAdvanceRatio(" ", monospace) * fontSize;
  for (const para of paragraphs) {
    const words = para.split(" ");
    let curW = 0;
    let paraLines = 1;
    for (const word of words) {
      const ww = measurePlainWidth(word, fontSize, weight, monospace);
      if (curW === 0) {
        curW = ww;
      } else if (curW + spaceW + ww <= maxWidth) {
        curW += spaceW + ww;
      } else {
        widest = Math.max(widest, curW);
        paraLines++;
        curW = ww;
      }
      if (curW > maxWidth && maxWidth > 0) {
        const extra = Math.ceil(curW / maxWidth) - 1;
        paraLines += extra;
        widest = Math.max(widest, maxWidth);
        curW = curW - extra * maxWidth;
      }
    }
    widest = Math.max(widest, Math.min(maxWidth, curW));
    lines += paraLines;
  }
  return { width: Math.ceil(Math.min(maxWidth, widest)), height: Math.ceil(Math.max(1, lines) * lh) };
}

export interface CreateSimulatorOptions {
  readonly wasmBytes: Uint8Array;
  readonly reconcilerFactory: ReconcilerFactory;
  readonly painter?: SimulatorPainter;
  readonly swiftEngine?: SimulatorSwiftEngine;
  readonly device?: Partial<SimulatorDeviceSpec>;
  readonly hardware?: Partial<SimulatorHardwareState>;
}

/**
 * Runs a Welt React 19 phone app directly inside the simulator without Xcode:
 * - React 19 -> binary commit buffer -> Rust CSS Flexbox WASM layout -> simulator painter.
 * - Exposes `describe`, `tap`, `type`, `scroll`, `picture`, `frames`, `setHardware`, `destroy`.
 */
export async function createSimulatorSession(
  element: ReactNode,
  options: CreateSimulatorOptions,
): Promise<SimulatorSession> {
  const layout = await WasmLayoutEngine.create(options.wasmBytes);
  const device: SimulatorDeviceSpec = { ...DEFAULT_SIMULATOR_DEVICE, ...options.device };
  let hardware: SimulatorHardwareState = {
    deviceId: device.id,
    orientation: "portrait",
    appearance: "light",
    dynamicType: "large",
    boldText: false,
    layoutDirection: "leftToRight",
    reduceMotion: false,
    seed: 1,
    ...options.hardware,
  };

  const softwareFallback = createSoftwarePngPainter();
  const painter: SimulatorPainter = {
    measureText: options.painter?.measureText,
    paintTree: options.painter?.paintTree ?? softwareFallback.paintTree,
  };
  const nodes = new Map<number, SimNode>();
  const swiftEvals = new Map<number, SimulatorSwiftEvaluation>();
  const styleTable = new Map<number, WireStyleRecord[]>();
  const rootChildren: number[] = [];
  let frameCounter = 0;
  let focusedSlot: number | null = null;
  let lastCommitSeq = 0;

  const syncEnv = (): void => {
    const fontScale = FONT_SCALE_BY_DYNAMIC_TYPE[hardware.dynamicType] ?? 1;
    setNativeEnvironment({
      platform: "ios",
      isDev: true,
      colorScheme: hardware.appearance,
      fontScale,
      boldText: hardware.boldText,
      reduceMotion: hardware.reduceMotion,
      isRTL: hardware.layoutDirection === "rightToLeft",
      safeArea: { top: device.safeTop, right: 0, bottom: device.safeBottom, left: 0 },
      window: { width: device.width, height: device.height, scale: device.scale },
    });
  };
  syncEnv();

  const resolvedStyles = (n: SimNode): Map<number, WireStyleRecord> => {
    const out = new Map<number, WireStyleRecord>();
    if (n.styleId !== 0) {
      const base = styleTable.get(n.styleId);
      if (base) {
        for (const r of base) out.set(r.propId, r);
      }
    }
    for (const [k, v] of n.inlineStyles) out.set(k, v);
    return out;
  };

  const collectPlainText = (n: SimNode): string => {
    if (resolvedStyles(n).get(1)?.value === 2) return "";
    if (n.children.length === 0) return n.text;
    let out = n.text;
    for (const cid of n.children) {
      const c = nodes.get(cid);
      if (c && (c.kind === WireElementKind.Text || c.kind === WireElementKind.RawText)) {
        out += collectPlainText(c);
      }
    }
    return out;
  };

  const applyCommitBuffer = (bytes: Uint8Array): NativeCommitError | null => {
    if (bytes.byteLength < WIRE_HEADER_SIZE) {
      return { code: "BUFFER_TOO_SHORT", rowIndex: -1, reason: "Buffer shorter than 32B header" };
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== WIRE_MAGIC) {
      return { code: "BAD_MAGIC", rowIndex: -1, reason: "Bad commit magic" };
    }
    if (dv.getUint32(4, true) !== WIRE_VERSION) {
      return { code: "UNSUPPORTED_VERSION", rowIndex: -1, reason: "Unsupported version" };
    }
    const seq = dv.getUint32(8, true);
    const flags = dv.getUint32(12, true);
    const rowCount = dv.getUint32(16, true);
    const payloadOffset = dv.getUint32(24, true);

    if ((flags & WIRE_FLAG_RESET) !== 0) {
      nodes.clear();
      styleTable.clear();
      rootChildren.length = 0;
    } else if (seq <= lastCommitSeq) {
      return { code: "NON_MONOTONIC_SEQ", rowIndex: -1, reason: "Non-monotonic commitSeq" };
    }
    lastCommitSeq = seq;

    for (let i = 0; i < rowCount; i++) {
      const off = WIRE_HEADER_SIZE + i * WIRE_ROW_STRIDE;
      const opcode = dv.getUint32(off, true);
      const slot = dv.getUint32(off + 4, true);
      const gen = dv.getUint32(off + 8, true);
      const argA = dv.getUint32(off + 12, true);
      const argB = dv.getUint32(off + 16, true);
      const argC = dv.getUint32(off + 20, true);
      const pOff = dv.getUint32(off + 24, true);
      const pLen = dv.getUint32(off + 28, true);
      const payload =
        pLen === 0 ? new Uint8Array(0) : bytes.subarray(payloadOffset + pOff, payloadOffset + pOff + pLen);

      switch (opcode) {
        case WireOpcode.CREATE: {
          const props = decodeBinaryProps(payload);
          nodes.set(slot, {
            slot,
            gen,
            kind: argA as WireElementKindValue,
            parentSlot: null,
            children: [],
            styleId: argB,
            inlineStyles: new Map(),
            props,
            text: "",
            selectable: false,
            eventMaskLo: 0,
            rect: { x: 0, y: 0, width: 0, height: 0 },
            absRect: { x: 0, y: 0, width: 0, height: 0 },
            contentSize: { width: 0, height: 0 },
            scrollX: 0,
            scrollY: 0,
            visibleOnScreen: false,
          });
          break;
        }
        case WireOpcode.UPDATE_PROPS: {
          const n = nodes.get(slot);
          if (!n || n.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle" };
          if (argB === 0xffff_ffff) n.styleId = 0;
          else if (argB !== 0) n.styleId = argB;
          const patch = decodeBinaryProps(payload);
          if (patch.focused === true) focusedSlot = slot;
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) delete n.props[k];
            else n.props[k] = v;
          }
          break;
        }
        case WireOpcode.INSERT: {
          const child = nodes.get(slot);
          if (!child || child.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale child" };
          const list = argA === 0 ? rootChildren : nodes.get(argA)?.children;
          if (!list) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale parent" };
          const idx = argC === WIRE_INDEX_APPEND ? list.length : argC;
          list.splice(idx, 0, slot);
          child.parentSlot = argA;
          break;
        }
        case WireOpcode.REMOVE: {
          const n = nodes.get(slot);
          if (!n || n.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle" };
          if (n.parentSlot !== null) {
            const list = n.parentSlot === 0 ? rootChildren : nodes.get(n.parentSlot)?.children;
            if (list) {
              const at = list.indexOf(slot);
              if (at >= 0) list.splice(at, 1);
            }
            n.parentSlot = null;
          }
          if ((argA & WIRE_REMOVE_DESTROY) !== 0) {
            const stack = [slot];
            while (stack.length > 0) {
              const cur = stack.pop()!;
              const target = nodes.get(cur);
              if (!target) continue;
              for (const c of target.children) stack.push(c);
              nodes.delete(cur);
              if (focusedSlot === cur) focusedSlot = null;
            }
          }
          break;
        }
        case WireOpcode.MOVE: {
          const child = nodes.get(slot);
          if (!child || child.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale child" };
          if (child.parentSlot !== null) {
            const oldList = child.parentSlot === 0 ? rootChildren : nodes.get(child.parentSlot)?.children;
            if (oldList) {
              const at = oldList.indexOf(slot);
              if (at >= 0) oldList.splice(at, 1);
            }
          }
          const newList = argA === 0 ? rootChildren : nodes.get(argA)?.children;
          if (!newList) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale parent" };
          const idx = argC === WIRE_INDEX_APPEND ? newList.length : argC;
          newList.splice(idx, 0, slot);
          child.parentSlot = argA;
          break;
        }
        case WireOpcode.TEXT: {
          const n = nodes.get(slot);
          if (!n || n.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle" };
          n.text = textDecoder.decode(payload);
          n.selectable = (argA & WIRE_TEXT_SELECTABLE) !== 0;
          break;
        }
        case WireOpcode.STYLE_TABLE: {
          const recs = decodeBinaryStyle(payload);
          if (slot === 0 && gen === 0) {
            styleTable.set(argA, recs);
          } else {
            const n = nodes.get(slot);
            if (!n || n.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle" };
            if (argA === 0xffff_ffff) n.styleId = 0;
            else if (argA !== 0) n.styleId = argA;
            if (argB === 0) n.inlineStyles.clear();
            for (const r of recs) n.inlineStyles.set(r.propId, r);
          }
          break;
        }
        case WireOpcode.EVENT_REG: {
          const n = nodes.get(slot);
          if (!n || n.gen !== gen) return { code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle" };
          n.eventMaskLo = argA;
          break;
        }
        default:
          return { code: "UNKNOWN_OPCODE", rowIndex: i, reason: `Unknown opcode ${opcode}` };
      }
    }

    frameCounter += 1;
    runLayout();
    return null;
  };

  /** Runs Rust WASM CSS Flexbox layout for the active screen(s) + sheets matching UIKit safe areas & bars. */
  const runLayout = (): void => {
    for (const n of nodes.values()) {
      n.visibleOnScreen = false;
    }

    const fontScale = FONT_SCALE_BY_DYNAMIC_TYPE[hardware.dynamicType] ?? 1;
    const isRTL = hardware.layoutDirection === "rightToLeft";

    const layoutRootSet = (
      childSlots: readonly number[],
      originX: number,
      originY: number,
      availW: number,
      availH: number,
    ): void => {
      layout.clear();
      const rootMap = new Map<number, WireStyleRecord>([
        [1, { propId: 1, tag: 3, value: 0 }],
        [3, { propId: 3, tag: 3, value: 2 }],
        [12, { propId: 12, tag: 1, value: availW }],
        [13, { propId: 13, tag: 1, value: availH }],
      ]);
      const syntheticRoot = layout.addNode(0, rootMap, false, isRTL ? 1 : 0, true);
      const slotToLayoutId = new Map<number, number>();
      const measureTargets = new Map<number, SimNode>();

      const build = (slot: number): number | null => {
        const n = nodes.get(slot);
        if (!n) return null;
        if (
          n.kind === WireElementKind.RawText ||
          n.kind === WireElementKind.Sheet ||
          n.kind === WireElementKind.Alert ||
          n.kind === WireElementKind.NavStack ||
          n.kind === WireElementKind.NavScreen ||
          n.kind === WireElementKind.TabBar ||
          n.kind === WireElementKind.TabItem
        ) {
          return null;
        }
        const st = resolvedStyles(n);
        const hasMeasure =
          n.kind === WireElementKind.Text ||
          n.kind === WireElementKind.Switch ||
          n.kind === WireElementKind.Slider ||
          n.kind === WireElementKind.Button ||
          n.kind === WireElementKind.TextField ||
          n.kind === WireElementKind.TextArea ||
          n.kind === WireElementKind.Picker ||
          n.kind === WireElementKind.DatePicker ||
          n.kind === WireElementKind.SegmentedControl ||
          n.kind === WireElementKind.Stepper ||
          n.kind === WireElementKind.Menu ||
          n.kind === WireElementKind.Toolbar ||
          n.kind === WireElementKind.SearchField ||
          n.kind === WireElementKind.ProgressView ||
          n.kind === WireElementKind.ColorPicker ||
          n.kind === WireElementKind.ShareLink ||
          n.kind === WireElementKind.Gauge;
        if (hasMeasure) measureTargets.set(slot, n);

        const lid = layout.addNode(slot, st, hasMeasure, isRTL ? 1 : 0, true);
        slotToLayoutId.set(slot, lid);

        if (
          n.kind !== WireElementKind.Text &&
          n.kind !== WireElementKind.Button &&
          n.kind !== WireElementKind.List
        ) {
          const kids: number[] = [];
          for (const cid of n.children) {
            const clid = build(cid);
            if (clid !== null) kids.push(clid);
          }
          if (kids.length > 0) layout.setChildren(lid, kids);
        }
        return lid;
      };

      const topIds: number[] = [];
      for (const s of childSlots) {
        const lid = build(s);
        if (lid !== null) topIds.push(lid);
      }
      layout.setChildren(syntheticRoot, topIds);

      layout.compute(syntheticRoot, availW, availH, (tag, maxW, wMode, maxH, hMode) => {
        const n = measureTargets.get(tag);
        if (!n) return { width: 0, height: 0 };
        const st = resolvedStyles(n);
        switch (n.kind) {
          case WireElementKind.Text: {
            const plain = collectPlainText(n);
            const size = (st.get(51)?.value ?? 16) * fontScale;
            const weight = st.get(52)?.value ?? 400;
            const italic = (st.get(53)?.value ?? 0) === 1;
            const mono = (st.get(54)?.value ?? 0) === 1;
            const lh = st.get(55)?.value ?? null;
            const tracking = st.get(56)?.value ?? 0;
            const maxLines = typeof n.props["numberOfLines"] === "number" ? n.props["numberOfLines"] : null;
            const constraintW = wMode === 0 || !Number.isFinite(maxW) ? null : maxW;

            let measured: LayoutSize;
            if (painter.measureText) {
              const res = painter.measureText({
                runs: [
                  {
                    text: plain,
                    size: st.get(51)?.value ?? 16,
                    weight,
                    design: mono ? "monospaced" : "default",
                    tracking,
                    lineHeight: lh,
                    italic,
                  },
                ],
                maxWidth: constraintW,
                maxLines: maxLines && maxLines > 0 ? maxLines : null,
                textSize: hardware.dynamicType,
                boldText: hardware.boldText,
                scale: device.scale,
              });
              measured = { width: Math.ceil(res.width), height: Math.ceil(res.height) };
            } else {
              measured = fallbackMeasureText(plain, size, constraintW ?? Infinity, lh ? lh * fontScale : null, weight, mono);
            }
            return {
              width: wMode === 1 ? maxW : constraintW !== null ? Math.min(measured.width, constraintW) : measured.width,
              height: hMode === 1 ? maxH : measured.height,
            };
          }
          case WireElementKind.Switch:
            return { width: wMode === 1 ? maxW : 51, height: hMode === 1 ? maxH : 31 };
          case WireElementKind.Slider:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 34 };
          case WireElementKind.Button: {
            const title = String(n.props["title"] ?? (n.text || collectPlainText(n)));
            const approxW = Math.max(64, title.length * 9.5 + 32);
            return {
              width: wMode === 1 ? maxW : wMode === 2 ? Math.min(approxW, maxW) : approxW,
              height: hMode === 1 ? maxH : 44,
            };
          }
          case WireElementKind.TextField:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 44 };
          case WireElementKind.TextArea:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 96 };
          case WireElementKind.Picker:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 34 };
          case WireElementKind.DatePicker:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(140, maxW) : 140, height: hMode === 1 ? maxH : 36 };
          case WireElementKind.SegmentedControl:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(220, maxW) : 220, height: hMode === 1 ? maxH : 34 };
          case WireElementKind.Stepper:
            return { width: wMode === 1 ? maxW : 94, height: hMode === 1 ? maxH : 32 };
          case WireElementKind.Menu:
          case WireElementKind.ShareLink:
            return { width: wMode === 1 ? maxW : 120, height: hMode === 1 ? maxH : 40 };
          case WireElementKind.Toolbar:
          case WireElementKind.SearchField:
            return { width: wMode === 1 ? maxW : availW, height: hMode === 1 ? maxH : 44 };
          case WireElementKind.ProgressView:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 12 };
          case WireElementKind.ColorPicker:
            return { width: wMode === 1 ? maxW : 36, height: hMode === 1 ? maxH : 36 };
          case WireElementKind.Gauge:
            return { width: wMode === 1 ? maxW : wMode === 2 ? Math.min(200, maxW) : 200, height: hMode === 1 ? maxH : 44 };
          default:
            return { width: 0, height: 0 };
        }
      });

      const applyAbsWithScroll = (slot: number, scrollOffX: number, scrollOffY: number): void => {
        const lid = slotToLayoutId.get(slot);
        const n = nodes.get(slot);
        if (lid === undefined || !n || resolvedStyles(n).get(1)?.value === 2) return;
        n.rect = layout.getRect(lid);
        const rawAbs = layout.getAbsRect(lid);
        n.absRect = {
          x: originX + rawAbs.x - scrollOffX,
          y: originY + rawAbs.y - scrollOffY,
          width: rawAbs.width,
          height: rawAbs.height,
        };
        n.contentSize = layout.getContentSize(lid);
        n.visibleOnScreen = true;
        const nextSx = n.kind === WireElementKind.Scroll ? scrollOffX + n.scrollX : scrollOffX;
        const nextSy = n.kind === WireElementKind.Scroll ? scrollOffY + n.scrollY : scrollOffY;
        for (const cid of n.children) {
          applyAbsWithScroll(cid, nextSx, nextSy);
        }
      };

      for (const s of childSlots) applyAbsWithScroll(s, 0, 0);
    };

    // On Dynamic Island iPhones (safeTop >= 54), UIKit anchors the 44 pt UINavigationBar at y = 53.67,
    // so content under a visible nav bar starts at 97.67 rather than safeTop + 44 (103).
    const navBarBottomY =
      device.safeTop >= 54 && device.navBarHeight === 44
        ? 53.67 + device.navBarHeight
        : device.safeTop + device.navBarHeight;

    // Determine active screen container (TabBar -> active TabItem -> top NavScreen, or top NavStack -> top NavScreen, or root)
    let laidOutRootNav = false;
    for (const rSlot of rootChildren) {
      const rNode = nodes.get(rSlot);
      if (!rNode) continue;
      if (rNode.kind === WireElementKind.TabBar) {
        laidOutRootNav = true;
        const activeIdx = Math.max(0, Math.min(rNode.children.length - 1, Number(rNode.props["activeTab"] ?? 0)));
        const tabSlot = rNode.children[activeIdx];
        const tabNode = tabSlot !== undefined ? nodes.get(tabSlot) : undefined;
        if (tabNode) {
          const stackSlot = tabNode.children[0];
          const stackNode = stackSlot !== undefined ? nodes.get(stackSlot) : undefined;
          if (stackNode && stackNode.kind === WireElementKind.NavStack && stackNode.children.length > 0) {
            const topScreen = nodes.get(stackNode.children[stackNode.children.length - 1]!);
            if (topScreen) {
              const headerShown = topScreen.props["headerShown"] !== false;
              const topY = headerShown ? navBarBottomY : device.safeTop;
              const bottomH = device.safeBottom + device.tabBarHeight;
              layoutRootSet(topScreen.children, 0, topY, device.width, Math.max(0, device.height - topY - bottomH));
            }
          } else {
            const bottomH = device.safeBottom + device.tabBarHeight;
            layoutRootSet(tabNode.children, 0, device.safeTop, device.width, Math.max(0, device.height - device.safeTop - bottomH));
          }
        }
        break;
      }
      if (rNode.kind === WireElementKind.NavStack) {
        laidOutRootNav = true;
        if (rNode.children.length > 0) {
          const topScreen = nodes.get(rNode.children[rNode.children.length - 1]!);
          if (topScreen) {
            const headerShown = topScreen.props["headerShown"] !== false;
            const topY = headerShown ? navBarBottomY : device.safeTop;
            layoutRootSet(topScreen.children, 0, topY, device.width, Math.max(0, device.height - topY - device.safeBottom));
          }
        }
        break;
      }
    }

    if (!laidOutRootNav) {
      layoutRootSet(rootChildren, 0, 0, device.width, device.height);
    }

    // Layout open sheets matching UISheetPresentationController .medium() / .large() detent geometry
    for (const n of documentOrder()) {
      if (n.kind === WireElementKind.Alert && n.props.open === true) {
        n.visibleOnScreen = true;
        n.absRect = { x: 48, y: device.height * 0.35, width: device.width - 96, height: 160 };
      }
      if (n.kind === WireElementKind.Sheet && n.props["open"] !== false) {
        const detents = Array.isArray(n.props["detents"]) ? (n.props["detents"] as unknown[]) : ["medium", "large"];
        const firstDetent = String(detents[0] ?? "medium");
        const sheetTop =
          firstDetent === "large"
            ? device.safeTop + 10
            : Number((device.height * (398.67 / 852)).toFixed(2));
        const contentH = Math.max(0, device.height - sheetTop - device.safeBottom);
        n.absRect = { x: 0, y: sheetTop, width: device.width, height: device.height - sheetTop };
        n.visibleOnScreen = true;
        layoutRootSet(n.children, 0, sheetTop, device.width, contentH);
      }
    }
  };

  const bridge: NativeHostBridge = {
    commit: applyCommitBuffer,
  };

  const mounted: MountedNativeApp = mountNativeApp(element, bridge, options.reconcilerFactory);

  // Convert laid-out Welt tree into the simulator painter's RenderTree format
  const buildRenderTree = (): SimulatorRenderTree => {
    const dark = hardware.appearance === "dark";
    const bgDefault: SimulatorColor = dark ? { r: 0, g: 0, b: 0, a: 1 } : { r: 1, g: 1, b: 1, a: 1 };
    const fgDefault: SimulatorColor = dark ? { r: 1, g: 1, b: 1, a: 1 } : { r: 0, g: 0, b: 0, a: 1 };

    const makeBaseStyle = (): Record<string, unknown> => ({
      padding: { top: 0, leading: 0, bottom: 0, trailing: 0 },
      frame: null,
      layoutPriority: 0,
      fixedSizeX: false,
      fixedSizeY: false,
      aspectRatio: null,
      foreground: null,
      background: null,
      tint: null,
      font: null,
      cornerRadius: 0,
      clipShape: null,
      border: null,
      shadow: null,
      opacity: 1,
      blurRadius: 0,
      transform: { scaleX: 1, scaleY: 1, rotationDeg: 0, rotation3dDeg: 0, rotation3dAxis: [0, 1, 0], offsetX: 0, offsetY: 0 },
      zIndex: 0,
      hidden: false,
      disabled: false,
      allowsHitTesting: true,
      ignoresSafeArea: false,
      lineLimit: null,
      multilineAlignment: "leading",
      animation: null,
      accessibilityLabel: null,
      accessibilityId: null,
      accessibilityHint: null,
      accessibilityValue: null,
      accessibilityHidden: false,
      badge: null,
      tag: null,
      modifiersTrace: [],
    });

    const toRenderNode = (n: SimNode, parentPath: string, depth: number): SimulatorRenderNode => {
      const typeName = KIND_NAMES[n.kind] ?? "View";
      const id = `n${n.slot}`;
      const viewPath = `${parentPath}/${typeName}[${n.slot}]`;
      const st = resolvedStyles(n);
      const style = makeBaseStyle();

      const bg = resolveColor(st.get(42), dark);
      if (bg && bg.a > 0) style["background"] = { kind: "solid", color: bg };
      const radius = st.get(45)?.value ?? 0;
      if (radius > 0) style["cornerRadius"] = radius;
      if ((st.get(37)?.value ?? 0) === 1) style["clipShape"] = radius > 0 ? "roundedRect" : "rect";
      const bw = Math.max(st.get(27)?.value ?? 0, st.get(28)?.value ?? 0, st.get(29)?.value ?? 0, st.get(30)?.value ?? 0);
      if (bw > 0) {
        const bc = resolveColor(st.get(44), dark) ?? fgDefault;
        style["border"] = { color: bc, width: bw };
      }
      if (st.has(50)) style["opacity"] = st.get(50)!.value;
      const tint = resolveColor(st.get(64), dark);
      if (tint) style["tint"] = tint;
      style["accessibilityId"] = typeof n.props["testID"] === "string" ? n.props["testID"] : null;
      style["accessibilityLabel"] = typeof n.props["accessibilityLabel"] === "string" ? n.props["accessibilityLabel"] : null;
      style["disabled"] = Boolean(n.props["disabled"]);

      let kind: Record<string, unknown> = { kind: "vStack", spacing: 0, alignment: "leading" };
      let interactive = (n.eventMaskLo & ((1 << 0) | (1 << 1))) !== 0;
      const children: SimulatorRenderNode[] = [];

      switch (n.kind) {
        case WireElementKind.Text: {
          const content = collectPlainText(n);
          kind = { kind: "text", content };
          style["foreground"] = resolveColor(st.get(43), dark) ?? fgDefault;
          style["font"] = {
            sizePt: st.get(51)?.value ?? 16,
            weight: weightName(st.get(52)?.value ?? 400),
            design: (st.get(54)?.value ?? 0) === 1 ? "monospaced" : "default",
            monospacedDigits: false,
            italic: (st.get(53)?.value ?? 0) === 1,
          };
          break;
        }
        case WireElementKind.Image: {
          const src = String(n.props["source"] ?? "");
          const isSf = src.startsWith("sf:");
          kind = {
            kind: "image",
            system_name: isSf ? src.slice(3) : null,
            asset_name: isSf ? null : src,
            resizable: true,
            content_mode: n.props["resizeMode"] === "contain" || isSf ? "fit" : "fill",
            data_uri: src.startsWith("data:") ? src : null,
          };
          break;
        }
        case WireElementKind.Scroll:
          kind = {
            kind: "scrollView",
            axis: n.props["horizontal"] ? "horizontal" : "vertical",
            scroll_offset_x: n.scrollX,
            scroll_offset_y: n.scrollY,
            shows_indicators: n.props["showsIndicators"] !== false,
          };
          for (const cid of n.children) {
            const c = nodes.get(cid);
            if (c && c.visibleOnScreen && c.kind !== WireElementKind.RawText && c.kind !== WireElementKind.Sheet && c.kind !== WireElementKind.Alert) {
              children.push(toRenderNode(c, viewPath, depth + 1));
            }
          }
          break;
        case WireElementKind.List: {
          const rawItems = Array.isArray(n.props["items"]) ? (n.props["items"] as Array<Record<string, unknown>>) : [];
          const rowH = Number(n.props["rowHeight"] ?? 60);
          kind = {
            kind: "scrollView",
            axis: "vertical",
            scroll_offset_x: 0,
            scroll_offset_y: n.scrollY,
            shows_indicators: true,
          };
          const startIdx = Math.max(0, Math.floor(n.scrollY / rowH));
          const visibleCount = Math.ceil(n.absRect.height / rowH) + 2;
          const endIdx = Math.min(rawItems.length, startIdx + visibleCount);
          for (let idx = startIdx; idx < endIdx; idx++) {
            const item = rawItems[idx]!;
            const rowY = n.absRect.y + idx * rowH - n.scrollY;
            const rowNode: SimulatorRenderNode = {
              id: `${id}-row-${idx}`,
              viewPath: `${viewPath}/Row[${idx}]`,
              typeName: "ListRow",
              kind: { kind: "zStack", alignment: "leading" },
              frame: { x: n.absRect.x, y: rowY, width: n.absRect.width, height: rowH },
              contentSize: [n.absRect.width, rowH],
              style: {
                ...makeBaseStyle(),
                background: { kind: "solid", color: resolveColor({ propId: 42, tag: 7, value: 5 }, dark) ?? bgDefault },
                accessibilityId: String(item["testID"] ?? `list-item-${item["id"] ?? idx}`),
                accessibilityLabel: String(item["title"] ?? ""),
              },
              source: null,
              tapActionId: `${id}:item:${idx}`,
              longPressActionId: null,
              dragActionId: null,
              interactive: true,
              depth: depth + 1,
              children: [
                {
                  id: `${id}-row-${idx}-t`,
                  viewPath: `${viewPath}/Row[${idx}]/Title`,
                  typeName: "Text",
                  kind: { kind: "text", content: String(item["title"] ?? "") },
                  frame: { x: n.absRect.x + 16, y: rowY + 10, width: Math.max(0, n.absRect.width - 116), height: 20 },
                  contentSize: [Math.max(0, n.absRect.width - 116), 20],
                  style: {
                    ...makeBaseStyle(),
                    foreground: fgDefault,
                    font: { sizePt: 16, weight: "semibold", design: "default", monospacedDigits: false, italic: false },
                  },
                  source: null,
                  tapActionId: null,
                  longPressActionId: null,
                  dragActionId: null,
                  interactive: false,
                  depth: depth + 2,
                  children: [],
                },
              ],
            };
            children.push(rowNode);
          }
          break;
        }
        case WireElementKind.TextField:
        case WireElementKind.TextArea:
          kind = {
            kind: "textField",
            placeholder: String(n.props["placeholder"] ?? ""),
            text: String(n.props["value"] ?? ""),
            secure: Boolean(n.props["secure"]),
            multiline: n.kind === WireElementKind.TextArea,
            binding_id: `${id}:value`,
            focused: focusedSlot === n.slot,
          };
          interactive = true;
          break;
        case WireElementKind.Switch:
          kind = { kind: "toggle", label: "", is_on: Boolean(n.props["value"]), binding_id: `${id}:value` };
          interactive = true;
          break;
        case WireElementKind.Slider:
          kind = {
            kind: "slider",
            value: Number(n.props["value"] ?? 0),
            min: Number(n.props["min"] ?? 0),
            max: Number(n.props["max"] ?? 100),
            step: n.props["step"] ? Number(n.props["step"]) : null,
            binding_id: `${id}:value`,
          };
          interactive = true;
          break;
        case WireElementKind.Button: {
          const title = String(n.props["title"] ?? (n.text || collectPlainText(n)));
          kind = { kind: "button", label: title, action_id: `${id}:press`, style: String(n.props["variant"] ?? "borderedProminent"), role: n.props["role"] ?? null };
          interactive = true;
          break;
        }
        case WireElementKind.Picker: {
          const opts = Array.isArray(n.props["options"]) ? (n.props["options"] as string[]) : [];
          kind = {
            kind: "picker",
            label: "",
            selection: String(n.props["selectedIndex"] ?? 0),
            options: opts.map((label, idx) => ({ tag: String(idx), label })),
            style: "segmented",
            binding_id: `${id}:value`,
          };
          interactive = true;
          break;
        }
        case WireElementKind.DatePicker: {
          const ts = Number(n.props["value"] ?? Date.now());
          const formatted = new Date(ts).toISOString().slice(0, 10);
          kind = { kind: "text", content: formatted };
          style["foreground"] = fgDefault;
          interactive = true;
          break;
        }
        case WireElementKind.Canvas:
          kind = { kind: "canvas", commands: Array.isArray(n.props["commands"]) ? n.props["commands"] : [] };
          break;
        case WireElementKind.SearchField:
          kind = {
            kind: "textField",
            placeholder: String(n.props["placeholder"] ?? "Search"),
            text: String(n.props["value"] ?? ""),
            secure: false,
            multiline: false,
            binding_id: `${id}:value`,
            focused: focusedSlot === n.slot,
          };
          interactive = true;
          break;
        case WireElementKind.SegmentedControl: {
          const segs = Array.isArray(n.props["segments"]) ? (n.props["segments"] as string[]) : [];
          kind = {
            kind: "picker",
            label: "",
            selection: String(n.props["selectedIndex"] ?? 0),
            options: segs.map((label, idx) => ({ tag: String(idx), label })),
            style: "segmented",
            binding_id: `${id}:value`,
          };
          interactive = true;
          break;
        }
        case WireElementKind.SwiftView: {
          const swiftEval = evaluateSwiftNode(n);
          if (swiftEval) {
            for (const rn of swiftEval.renderNodes) children.push(rn);
          }
          for (const cid of n.children) {
            const c = nodes.get(cid);
            if (c && c.visibleOnScreen && c.kind !== WireElementKind.RawText && c.kind !== WireElementKind.Sheet && c.kind !== WireElementKind.Alert) {
              children.push(toRenderNode(c, viewPath, depth + 1));
            }
          }
          break;
        }
        default: {
          for (const cid of n.children) {
            const c = nodes.get(cid);
            if (c && c.visibleOnScreen && c.kind !== WireElementKind.RawText && c.kind !== WireElementKind.Sheet && c.kind !== WireElementKind.Alert) {
              children.push(toRenderNode(c, viewPath, depth + 1));
            }
          }
          break;
        }
      }

      return {
        id,
        viewPath,
        typeName,
        kind,
        frame: n.absRect,
        contentSize: [n.contentSize.width || n.absRect.width, n.contentSize.height || n.absRect.height],
        style,
        source: null,
        tapActionId: interactive ? `${id}:press` : null,
        longPressActionId: (n.eventMaskLo & (1 << 1)) !== 0 ? `${id}:long` : null,
        dragActionId: null,
        interactive,
        depth,
        children,
      };
    };

    const topChildren: SimulatorRenderNode[] = [];
    for (const n of documentOrder()) {
      if (
        n.visibleOnScreen && n.kind !== WireElementKind.Alert && n.kind !== WireElementKind.Sheet &&
        (n.parentSlot === 0 ||
          nodes.get(n.parentSlot ?? -1)?.kind === WireElementKind.NavScreen ||
          nodes.get(n.parentSlot ?? -1)?.kind === WireElementKind.TabItem)
      ) {
        topChildren.push(toRenderNode(n, "/Window", 1));
      }
    }

    // Add active Alert / Sheet overlays
    for (const n of documentOrder()) {
      if (n.kind === WireElementKind.Sheet && n.props["open"] !== false) {
        const sheetKids = n.children
          .map((cid) => nodes.get(cid))
          .filter((c): c is SimNode => Boolean(c && c.visibleOnScreen))
          .map((c) => toRenderNode(c, "/Window/Sheet", 2));
        topChildren.push({
          id: `n${n.slot}`,
          viewPath: `/Window/Sheet[${n.slot}]`,
          typeName: "Sheet",
          kind: { kind: "sheet", is_presented: true, detents: ["medium", "large"] },
          frame: n.absRect,
          contentSize: [n.absRect.width, n.absRect.height],
          style: { ...makeBaseStyle(), background: { kind: "solid", color: bgDefault } },
          source: null,
          tapActionId: null,
          longPressActionId: null,
          dragActionId: null,
          interactive: false,
          depth: 1,
          children: sheetKids,
        });
      }
      if (n.kind === WireElementKind.Alert && n.props["open"] === true) {
        const rawActions = Array.isArray(n.props["actions"])
          ? (n.props["actions"] as Array<{ title?: string; style?: string }>)
          : [{ title: "OK", style: "default" }];
        topChildren.push({
          id: `n${n.slot}`,
          viewPath: `/Window/Alert[${n.slot}]`,
          typeName: "Alert",
          kind: {
            kind: "alert",
            title: String(n.props["title"] ?? ""),
            message: String(n.props["message"] ?? ""),
            buttons: rawActions.map((a, idx) => ({
              label: a.title ?? "OK",
              role: a.style ?? "default",
              action_id: `n${n.slot}:action:${idx}`,
            })),
          },
          frame: { x: 48, y: device.height * 0.35, width: device.width - 96, height: 160 },
          contentSize: [device.width - 96, 160],
          style: makeBaseStyle(),
          source: null,
          tapActionId: null,
          longPressActionId: null,
          dragActionId: null,
          interactive: true,
          depth: 1,
          children: [],
        });
      }
    }

    const rootNode: SimulatorRenderNode = {
      id: "n0",
      viewPath: "/Window",
      typeName: "Window",
      kind: { kind: "zStack", alignment: "topLeading" },
      frame: { x: 0, y: 0, width: device.width, height: device.height },
      contentSize: [device.width, device.height],
      style: { ...makeBaseStyle(), background: { kind: "solid", color: bgDefault } },
      source: null,
      tapActionId: null,
      longPressActionId: null,
      dragActionId: null,
      interactive: false,
      depth: 0,
      children: topChildren,
    };

    return {
      schemaVersion: 2,
      frame: frameCounter,
      timestampMs: Date.now(),
      hardware,
      device: { id: device.id, widthPt: device.width, heightPt: device.height, scale: device.scale },
      root: rootNode,
    };
  };

  const evaluateSwiftNode = (n: SimNode): SimulatorSwiftEvaluation | null => {
    if (n.kind !== WireElementKind.SwiftView || !options.swiftEngine) return null;
    const src = typeof n.props["swiftSource"] === "string" ? n.props["swiftSource"] : "";
    const typeName = String(n.props["typeName"] ?? n.props["moduleName"] ?? "SwiftView");
    if (!src) return null;
    const swiftProps =
      n.props["swiftProps"] && typeof n.props["swiftProps"] === "object"
        ? (n.props["swiftProps"] as Record<string, unknown>)
        : {};
    const evaluated = options.swiftEngine.evaluateSwiftView({
      swiftSource: src,
      typeName,
      props: swiftProps,
      frame: n.absRect,
      appearance: hardware.appearance,
    });
    swiftEvals.set(n.slot, evaluated);
    return evaluated;
  };

  const activeScreen = (): SimNode | null => {
    for (const slot of rootChildren) {
      const tabs = nodes.get(slot);
      if (tabs?.kind !== WireElementKind.TabBar) continue;
      const item = nodes.get(tabs.children[Number(tabs.props.activeTab ?? 0)]!);
      const stack = nodes.get(item?.children[0] ?? -1);
      const screen = nodes.get(stack?.children.at(-1) ?? -1);
      if (screen) return screen;
    }
    for (const n of nodes.values()) {
      if (n.kind === WireElementKind.NavStack && n.children.length > 0) {
        const top = nodes.get(n.children[n.children.length - 1]!);
        if (top && typeof top.props["title"] === "string") return top;
      }
    }
    return null;
  };

  type BarButton = { id: string; title: string; disabled: boolean; items?: BarButton[] };
  let menu: SimNode | undefined;
  function barButtons(screen: SimNode | null): BarButton[] {
    const raw = screen?.props.barItems;
    if (typeof raw !== "string") return [];
    const items: BarButton[] = JSON.parse(raw);
    return menu === screen ? (items.at(-1)?.items ?? items) : items;
  }

  function* documentOrder(): Generator<SimNode> {
    const stack = rootChildren.slice().reverse();
    const overlays: SimNode[] = [];
    let next = 0;
    while (stack.length || next < overlays.length) {
      const presenting = stack.length === 0;
      const node = presenting ? overlays[next++] : nodes.get(stack.pop()!);
      if (!node) continue;
      if (!presenting && (node.kind === WireElementKind.Sheet || node.kind === WireElementKind.Alert)) {
        if (node.kind === WireElementKind.Alert ? node.props.open === true : node.props.open !== false) {
          overlays.push(node);
        }
        continue;
      }
      yield node;
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
  }

  const findTarget = (target: string | { readonly x: number; readonly y: number }): SimNode | null => {
    if (typeof target === "string") {
      // Match testID first, then accessibilityLabel / title / text / tab title
      for (const n of documentOrder()) {
        if (n.visibleOnScreen && n.props["testID"] === target) return n;
      }
      let fallback: SimNode | null = null;
      for (const n of documentOrder()) {
        // Inline links share their enclosing text view's frame.
        let owner = n;
        while (!owner.visibleOnScreen && owner.kind === WireElementKind.Text) {
          const parent = nodes.get(owner.parentSlot ?? -1);
          if (!parent || parent.kind !== WireElementKind.Text) break;
          owner = parent;
        }
        if (!owner.visibleOnScreen) continue;
        const label = String(n.props["accessibilityLabel"] ?? n.props["title"] ?? n.props["placeholder"] ?? collectPlainText(n));
        if (label !== target) continue;
        if (n.eventMaskLo & 1) return n;
        fallback ??= n;
      }
      return fallback;
    }
    let best: SimNode | null = null;
    for (const n of documentOrder()) {
      if (!n.visibleOnScreen) continue;
      const r = n.absRect;
      if (target.x >= r.x && target.x <= r.x + r.width && target.y >= r.y && target.y <= r.y + r.height) {
        best = n;
      }
    }
    return best;
  };

  return {
    pressIn(target) {
      const n = findTarget(target);
      return !!n && mounted.dispatchEvent(n.slot,n.gen,"pressIn",'{"x":0,"y":0}');
    },
    pressCancel(target) {
      const n = findTarget(target);
      return !!n && mounted.dispatchEvent(n.slot,n.gen,"pressCancel","{}");
    },
    describe(): SimulatorScreenDescription {
      const elements: SimulatorElementDescription[] = [];
      for (const n of documentOrder()) {
        if (!n.visibleOnScreen || n.kind === WireElementKind.RawText || n.kind === WireElementKind.Icon) continue;
        const kind = KIND_NAMES[n.kind] ?? "View";
        const testID = typeof n.props["testID"] === "string" ? n.props["testID"] : "";
        const label = String(
          n.props["accessibilityLabel"] ??
            n.props["title"] ??
            n.props["placeholder"] ??
            (n.kind === WireElementKind.Text || n.kind === WireElementKind.Button ? collectPlainText(n) : ""),
        );
        const { accessibilityValueNow: now, accessibilityValueMin: min, accessibilityValueMax: max } = n.props;
        const value = typeof n.props.accessibilityValue === "string" ? n.props.accessibilityValue :
          typeof now === "number" ? (typeof min === "number" && typeof max === "number" && max > min
            ? Math.round((now - min) / (max - min) * 100) + "%" : String(now)) :
          n.kind === WireElementKind.TextField || n.kind === WireElementKind.TextArea || n.kind === WireElementKind.SearchField
            ? String(n.props["value"] ?? "")
            : n.kind === WireElementKind.Switch
              ? (n.props["value"] ? "on" : "off")
              : n.kind === WireElementKind.Slider || n.kind === WireElementKind.Stepper || n.kind === WireElementKind.ProgressView || n.kind === WireElementKind.Gauge
                ? String(n.props["value"] ?? 0)
                : n.kind === WireElementKind.ColorPicker
                  ? String(n.props["value"] ?? "")
                  : null;
        const interactive =
          (n.eventMaskLo & ((1 << 0) | (1 << 2) | (1 << 10) | (1 << 13))) !== 0 ||
          n.kind === WireElementKind.Button ||
          n.kind === WireElementKind.Switch ||
          n.kind === WireElementKind.Slider ||
          n.kind === WireElementKind.TextField ||
          n.kind === WireElementKind.TextArea ||
          n.kind === WireElementKind.Picker ||
          n.kind === WireElementKind.SegmentedControl ||
          n.kind === WireElementKind.Stepper ||
          n.kind === WireElementKind.Menu ||
          n.kind === WireElementKind.Toolbar ||
          n.kind === WireElementKind.SearchField ||
          n.kind === WireElementKind.ColorPicker ||
          n.kind === WireElementKind.ShareLink;
        elements.push({
          slot: n.slot,
          kind,
          role: String(n.props["accessibilityRole"] ?? kind.toLowerCase()),
          testID,
          label,
          value,
          interactive,
          frame: n.absRect,
        });
        if (n.kind === WireElementKind.SwiftView) {
          const swiftEval = evaluateSwiftNode(n);
          if (swiftEval) {
            for (const se of swiftEval.elements) {
              elements.push({
                slot: n.slot,
                kind: se.kind,
                role: se.role,
                testID: "",
                label: se.label,
                value: null,
                interactive: se.interactive,
                frame: se.frame,
              });
            }
          }
        }
      }
      const screen = activeScreen();
      const title = typeof screen?.props.title === "string" ? screen.props.title : null;
      if (screen)
        for (const item of barButtons(screen))
          elements.push({
            slot: screen.slot,
            kind: "Button",
            role: "button",
            place: "bar",
            label: item.title,
            testID: item.id,
            interactive: !item.disabled,
            value: null,
            frame: { x: 0, y: 0, width: 0, height: 0 },
          });
      const summary = [
        title ? `Screen: ${title}` : "Screen",
        ...elements
          .filter((e) => e.label || e.testID)
          .map((e) => `${e.kind}${e.testID ? `#${e.testID}` : ""} "${e.label}"${e.value !== null ? ` (${e.value})` : ""}`),
      ].join("\n");
      return {
        title,
        appearance: hardware.appearance,
        size: { width: device.width, height: device.height },
        elements,
        summary,
      };
    },

    tap(target): SimulatorActionResult {
      const screen = activeScreen();
      const button = barButtons(screen).find((b) => b.title === target || b.id === target);
      if (screen && button && !button.disabled) {
        menu = button.items ? screen : undefined;
        if (!menu) mounted.dispatchEvent(screen.slot, screen.gen, "change", JSON.stringify({ id: button.id }));
        runLayout();
        return { ok: true, targetSlot: screen.slot };
      }
      // Check tab target like "tab-catalog" or tab title
      if (typeof target === "string") {
        for (const n of documentOrder()) {
          if (n.kind === WireElementKind.TabBar) {
            for (let i = 0; i < n.children.length; i++) {
              const tab = nodes.get(n.children[i]!);
              if (tab && (tab.props["testID"] === target || tab.props["title"] === target)) {
                mounted.dispatchEvent(n.slot, n.gen, "tabSelect", JSON.stringify({ index: i }));
                runLayout();
                return { ok: true, targetSlot: n.slot };
              }
            }
          }
          if (n.visibleOnScreen && n.kind === WireElementKind.List) {
            const rawItems = Array.isArray(n.props["items"]) ? (n.props["items"] as Array<Record<string, unknown>>) : [];
            const idx = rawItems.findIndex(
              (item, i) => item["testID"] === target || `list-item-${item["id"] ?? i}` === target || item["title"] === target,
            );
            if (idx >= 0) {
              const item = rawItems[idx]!;
              mounted.dispatchEvent(n.slot, n.gen, "itemPress", JSON.stringify({ index: idx, id: String(item["id"] ?? idx) }));
              runLayout();
              return { ok: true, targetSlot: n.slot };
            }
          }
          if (n.kind === WireElementKind.Alert && n.props["open"] === true) {
            const acts = Array.isArray(n.props["actions"]) ? (n.props["actions"] as Array<{ title?: string }>) : [{ title: "OK" }];
            const idx = acts.findIndex((a) => a.title === target);
            if (idx >= 0) {
              mounted.dispatchEvent(n.slot, n.gen, "action", JSON.stringify({ index: idx, title: acts[idx]!.title ?? "OK" }));
              mounted.dispatchEvent(n.slot, n.gen, "dismiss", "{}");
              runLayout();
              return { ok: true, targetSlot: n.slot };
            }
          }
          if (n.kind === WireElementKind.SwiftView && n.visibleOnScreen) {
            const swiftEval = evaluateSwiftNode(n);
            const matched = swiftEval?.elements.find((se) => se.interactive && se.label === target);
            if (matched?.actionEvent) {
              mounted.dispatchEvent(
                n.slot,
                n.gen,
                "swiftEvent",
                JSON.stringify({ name: matched.actionEvent.name, args: matched.actionEvent.args }),
              );
              runLayout();
              return { ok: true, targetSlot: n.slot };
            }
          }
        }
      }

      const n = findTarget(target);
      if (!n) return { ok: false, targetSlot: null, reason: `No element matching ${JSON.stringify(target)}` };
      if (n.kind === WireElementKind.TextField || n.kind === WireElementKind.TextArea || n.kind === WireElementKind.SearchField) {
        if (n.props.disabled) return { ok:false, targetSlot:null, reason:"Disabled field" };
        const previous = focusedSlot === null ? undefined : nodes.get(focusedSlot);
        if (previous && previous !== n) mounted.dispatchEvent(previous.slot,previous.gen,"blur","{}");
        focusedSlot = n.slot;
        if (previous !== n) mounted.dispatchEvent(n.slot, n.gen, "focus", "{}");
      } else if (n.kind === WireElementKind.Switch) {
        const nextVal = !Boolean(n.props["value"]);
        mounted.dispatchEvent(n.slot, n.gen, "change", JSON.stringify({ value: nextVal }));
      } else if (n.kind === WireElementKind.Picker) {
        const opts = Array.isArray(n.props["options"]) ? (n.props["options"] as string[]) : [];
        const cur = Number(n.props["selectedIndex"] ?? 0);
        const next = opts.length > 0 ? (cur + 1) % opts.length : 0;
        mounted.dispatchEvent(n.slot, n.gen, "change", JSON.stringify({ index: next, value: opts[next] ?? "" }));
      } else if (n.kind === WireElementKind.SegmentedControl) {
        const segs = Array.isArray(n.props["segments"]) ? (n.props["segments"] as string[]) : [];
        const cur = Number(n.props["selectedIndex"] ?? 0);
        const next = segs.length > 0 ? (cur + 1) % segs.length : 0;
        mounted.dispatchEvent(n.slot, n.gen, "change", JSON.stringify({ index: next, value: segs[next] ?? "" }));
      } else if (n.kind === WireElementKind.Stepper) {
        const cur = Number(n.props["value"] ?? 0);
        const step = Number(n.props["step"] ?? 1);
        const max = Number(n.props["max"] ?? 100);
        const next = Math.min(max, cur + step);
        mounted.dispatchEvent(n.slot, n.gen, "change", JSON.stringify({ value: next }));
      } else if (n.kind === WireElementKind.Menu || n.kind === WireElementKind.ContextMenu || n.kind === WireElementKind.Toolbar) {
        const items = Array.isArray(n.props["items"]) ? (n.props["items"] as Array<{ id?: string; title?: string; kind?: string }>) : [];
        const first = items.find((it) => it.kind !== "flexibleSpace" && it.kind !== "fixedSpace");
        if (first) {
          mounted.dispatchEvent(n.slot, n.gen, "action", JSON.stringify({ id: first.id ?? "0", title: first.title ?? "", index: 0 }));
        }
      } else if (n.kind === WireElementKind.ShareLink) {
        mounted.dispatchEvent(n.slot, n.gen, "action", JSON.stringify({ completed: true, activityType: "simulator" }));
      } else {
        mounted.dispatchEvent(n.slot, n.gen, "press", "{}");
      }
      runLayout();
      return { ok: true, targetSlot: n.slot };
    },

    enter(): SimulatorActionResult {
      const field = focusedSlot === null ? undefined : nodes.get(focusedSlot);
      if (!field) return { ok:false, targetSlot:null, reason:"No focused field" };
      mounted.dispatchEvent(field.slot,field.gen,"submit","{}");
      runLayout();
      return { ok:true, targetSlot:field.slot };
    },

    type(text, target): SimulatorActionResult {
      const n = target ? findTarget(target) : focusedSlot !== null ? nodes.get(focusedSlot) ?? null : null;
      if (
        !n ||
        (n.kind !== WireElementKind.TextField &&
          n.kind !== WireElementKind.TextArea &&
          n.kind !== WireElementKind.SearchField)
      ) {
        return { ok: false, targetSlot: null, reason: `No editable field matching ${target ?? "(focused)"}` };
      }
      focusedSlot = n.slot;
      n.props["value"] = text;
      mounted.dispatchEvent(n.slot, n.gen, "change", JSON.stringify({ value: text }));
      runLayout();
      return { ok: true, targetSlot: n.slot };
    },

    scroll(deltaY, opts): SimulatorActionResult {
      const deltaX = opts?.deltaX ?? 0;
      let targetNode: SimNode | null = opts?.target ? findTarget(opts.target) : null;
      if (!targetNode) {
        for (const n of nodes.values()) {
          if (n.visibleOnScreen && (n.kind === WireElementKind.Scroll || n.kind === WireElementKind.List)) {
            targetNode = n;
            break;
          }
        }
      }
      if (!targetNode) return { ok: false, targetSlot: null, reason: "No scrollable container found" };
      const maxY =
        targetNode.kind === WireElementKind.List
          ? Math.max(
              0,
              (Array.isArray(targetNode.props["items"]) ? targetNode.props["items"].length : 0) *
                Number(targetNode.props["rowHeight"] ?? 60) -
                targetNode.absRect.height,
            )
          : Math.max(0, targetNode.contentSize.height - targetNode.absRect.height);
      targetNode.scrollY = Math.max(0, Math.min(maxY, targetNode.scrollY + deltaY));
      targetNode.scrollX = Math.max(0, targetNode.scrollX + deltaX);
      mounted.dispatchEvent(
        targetNode.slot,
        targetNode.gen,
        "scroll",
        JSON.stringify({ x: targetNode.scrollX, y: targetNode.scrollY, contentHeight: maxY + targetNode.absRect.height }),
      );
      runLayout();
      return { ok: true, targetSlot: targetNode.slot };
    },

    picture(scale = device.scale): Uint8Array {
      if (!painter.paintTree) {
        throw new Error("No simulator painter attached to render PNG picture(). Pass `painter.paintTree` in options.");
      }
      return painter.paintTree(buildRenderTree(), hardware, scale);
    },

    frames(): SimulatorFrameEntry[] {
      const out: SimulatorFrameEntry[] = [];
      for (const slot of Array.from(nodes.keys()).sort((a, b) => a - b)) {
        const n = nodes.get(slot)!;
        if (!n.visibleOnScreen || n.kind === WireElementKind.RawText || n.kind === WireElementKind.Icon) continue;
        const testID = typeof n.props["testID"] === "string" ? n.props["testID"] : "";
        const label = String(
          n.props["accessibilityLabel"] ??
            n.props["title"] ??
            (n.kind === WireElementKind.Text || n.kind === WireElementKind.Button ? collectPlainText(n) : ""),
        );
        out.push({
          slot,
          kind: KIND_NAMES[n.kind] ?? "View",
          testID,
          label,
          x: n.absRect.x,
          y: n.absRect.y,
          width: n.absRect.width,
          height: n.absRect.height,
        });
      }
      return out;
    },

    renderTree: buildRenderTree,

    setHardware(patch): void {
      hardware = { ...hardware, ...patch };
      syncEnv();
      runLayout();
    },

    update(nextEl): void {
      mounted.update(nextEl);
      runLayout();
    },

    destroy(): void {
      mounted.unmount();
      layout.destroy();
    },
  };
}

interface GenericSimulatorWasmExports {
  memory: WebAssembly.Memory;
  sim_alloc?: (len: number) => number;
  sim_free?: (ptr: number, len: number) => void;
  sim_set_font?: (slot: number, ptr: number, len: number) => number;
  sim_measure_text?: (jsonPtr: number, jsonLen: number) => bigint;
  sim_paint_tree?: (jsonPtr: number, jsonLen: number) => bigint;
}

const textEncoder = new TextEncoder();
const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10] as const;

function unpackPtrLen(packed: bigint): { ptr: number; len: number } {
  const u = BigInt.asUintN(64, packed);
  return {
    ptr: Number((u >> 32n) & 0xffff_ffffn),
    len: Number(u & 0xffff_ffffn),
  };
}

/**
 * Product-agnostic adapter connecting any simulator WASM exposing the
 * `sim_alloc`/`sim_free`/`sim_measure_text`/`sim_paint_tree`/`sim_set_font` ABI
 * to `createSimulatorSession`.
 */
export async function createWasmSimulatorPainter(
  wasmBytes: Uint8Array,
  fonts?: ReadonlyArray<{ readonly slot: number; readonly bytes: Uint8Array }>,
): Promise<SimulatorPainter & { readonly hasMeasureText: boolean; readonly hasPaintTree: boolean }> {
  const copy = new Uint8Array(wasmBytes.byteLength);
  copy.set(wasmBytes);
  const { instance } = await WebAssembly.instantiate(copy, {});
  const ex = instance.exports as unknown as GenericSimulatorWasmExports;

  const withBytes = <T>(bytes: Uint8Array, fn: (ptr: number, len: number) => T): T => {
    if (!ex.sim_alloc || !ex.sim_free) throw new Error("Simulator WASM missing sim_alloc/sim_free");
    const ptr = ex.sim_alloc(bytes.byteLength);
    try {
      new Uint8Array(ex.memory.buffer, ptr, bytes.byteLength).set(bytes);
      return fn(ptr, bytes.byteLength);
    } finally {
      ex.sim_free(ptr, bytes.byteLength);
    }
  };

  const readPackedBytes = (packed: bigint): Uint8Array => {
    const { ptr, len } = unpackPtrLen(packed);
    if (ptr === 0 || len === 0) return new Uint8Array(0);
    const out = new Uint8Array(len);
    out.set(new Uint8Array(ex.memory.buffer, ptr, len));
    ex.sim_free?.(ptr, len);
    return out;
  };

  if (fonts && typeof ex.sim_set_font === "function") {
    for (const f of fonts) {
      withBytes(f.bytes, (ptr, len) => ex.sim_set_font!(f.slot >>> 0, ptr, len));
    }
  }

  const hasMeasureText = typeof ex.sim_measure_text === "function";
  const hasPaintTree = typeof ex.sim_paint_tree === "function";

  return {
    hasMeasureText,
    hasPaintTree,
    measureText: hasMeasureText
      ? (req) => {
          const jsonBytes = textEncoder.encode(JSON.stringify(req));
          const packed = withBytes(jsonBytes, (ptr, len) => ex.sim_measure_text!(ptr, len));
          const outBytes = readPackedBytes(packed);
          const parsed = JSON.parse(textDecoder.decode(outBytes)) as SimulatorTextMeasureResult & { error?: string };
          if (parsed.error) throw new Error(parsed.error);
          return parsed;
        }
      : undefined,
    paintTree: hasPaintTree
      ? (tree, hardware, scale) => {
          const jsonBytes = textEncoder.encode(JSON.stringify({ tree, hardware, scale, prelaid: true }));
          const packed = withBytes(jsonBytes, (ptr, len) => ex.sim_paint_tree!(ptr, len));
          const outBytes = readPackedBytes(packed);
          if (outBytes.byteLength < 8 || PNG_MAGIC.some((b, i) => outBytes[i] !== b)) {
            throw new Error(`Simulator WASM paintTree did not return PNG (${outBytes.byteLength} bytes)`);
          }
          return outBytes;
        }
      : undefined,
  };
}

// Pure-TS uncompressed-DEFLATE PNG encoder used as a zero-dep fallback painter when no external WASM painter is attached.
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffff_ffff;
  for (let i = 0; i < bytes.byteLength; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffff_ffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.byteLength, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  dv.setUint32(8 + data.byteLength, crc32(out.subarray(4, 8 + data.byteLength)), false);
  return out;
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const rowBytes = width * 4 + 1;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowBytes] = 0; // filter None
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowBytes + 1);
  }

  // Zlib stream with stored (uncompressed) DEFLATE blocks (max 65535 bytes each)
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  let off = 0;
  while (off < raw.byteLength) {
    const chunkLen = Math.min(65535, raw.byteLength - off);
    const isFinal = off + chunkLen >= raw.byteLength ? 1 : 0;
    const hdr = new Uint8Array(5);
    hdr[0] = isFinal;
    hdr[1] = chunkLen & 0xff;
    hdr[2] = (chunkLen >>> 8) & 0xff;
    const nlen = ~chunkLen & 0xffff;
    hdr[3] = nlen & 0xff;
    hdr[4] = (nlen >>> 8) & 0xff;
    blocks.push(hdr, raw.subarray(off, off + chunkLen));
    off += chunkLen;
  }
  const adler = new Uint8Array(4);
  new DataView(adler.buffer).setUint32(0, adler32(raw), false);
  blocks.push(adler);

  let zLen = 0;
  for (const b of blocks) zLen += b.byteLength;
  const zlib = new Uint8Array(zLen);
  let cur = 0;
  for (const b of blocks) {
    zlib.set(b, cur);
    cur += b.byteLength;
  }

  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false);
  idv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = new Uint8Array(PNG_MAGIC);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", zlib);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.byteLength + c1.byteLength + c2.byteLength + c3.byteLength);
  out.set(sig, 0);
  out.set(c1, sig.byteLength);
  out.set(c2, sig.byteLength + c1.byteLength);
  out.set(c3, sig.byteLength + c1.byteLength + c2.byteLength);
  return out;
}

/**
 * Pure-TS software rasterizer fallback so `picture()` always produces a valid PNG of the laid-out
 * tree even when no external simulator WASM painter is attached.
 */
export function createSoftwarePngPainter(): Required<Pick<SimulatorPainter, "paintTree">> {
  return {
    paintTree(tree, hardware, scale) {
      const s = Math.max(1, Math.min(2, Math.round(scale)));
      const w = Math.max(1, Math.round(tree.device.widthPt * s));
      const h = Math.max(1, Math.round(tree.device.heightPt * s));
      const buf = new Uint8Array(w * h * 4);
      const dark = hardware.appearance === "dark";

      const fillRect = (rx: number, ry: number, rw: number, rh: number, c: SimulatorColor): void => {
        const x0 = Math.max(0, Math.floor(rx * s));
        const y0 = Math.max(0, Math.floor(ry * s));
        const x1 = Math.min(w, Math.ceil((rx + rw) * s));
        const y1 = Math.min(h, Math.ceil((ry + rh) * s));
        const r = Math.round(c.r * 255);
        const g = Math.round(c.g * 255);
        const b = Math.round(c.b * 255);
        const a = Math.max(0, Math.min(1, c.a));
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            const idx = (py * w + px) * 4;
            if (a >= 0.999) {
              buf[idx] = r;
              buf[idx + 1] = g;
              buf[idx + 2] = b;
              buf[idx + 3] = 255;
            } else {
              const inv = 1 - a;
              buf[idx] = Math.round(r * a + buf[idx]! * inv);
              buf[idx + 1] = Math.round(g * a + buf[idx + 1]! * inv);
              buf[idx + 2] = Math.round(b * a + buf[idx + 2]! * inv);
              buf[idx + 3] = 255;
            }
          }
        }
      };

      const paintNode = (node: SimulatorRenderNode): void => {
        const bgObj = node.style["background"] as { color?: SimulatorColor } | null | undefined;
        if (bgObj?.color) {
          fillRect(node.frame.x, node.frame.y, node.frame.width, node.frame.height, bgObj.color);
        }
        const k = String(node.kind["kind"] ?? "");
        if (k === "button") {
          fillRect(node.frame.x, node.frame.y, node.frame.width, node.frame.height, {
            r: 0,
            g: 0.478,
            b: 1,
            a: 1,
          });
        } else if (k === "textField") {
          fillRect(node.frame.x, node.frame.y, node.frame.width, node.frame.height, {
            r: dark ? 0.17 : 0.94,
            g: dark ? 0.17 : 0.94,
            b: dark ? 0.18 : 0.96,
            a: 1,
          });
        } else if (k === "toggle") {
          const isOn = Boolean(node.kind["is_on"]);
          fillRect(node.frame.x, node.frame.y, node.frame.width, node.frame.height, isOn
            ? { r: 0.2, g: 0.78, b: 0.35, a: 1 }
            : { r: 0.55, g: 0.55, b: 0.58, a: 1 });
        } else if (k === "canvas") {
          const cmds = Array.isArray(node.kind["commands"])
            ? (node.kind["commands"] as Array<{ op?: string; args?: number[]; color?: string }>)
            : [];
          let curFill: SimulatorColor = { r: 0, g: 0.478, b: 1, a: 1 };
          for (const cmd of cmds) {
            if (cmd.op === "setFillStyle" && typeof cmd.color === "string" && cmd.color.startsWith("#") && cmd.color.length >= 7) {
              const r = parseInt(cmd.color.slice(1, 3), 16) / 255;
              const g = parseInt(cmd.color.slice(3, 5), 16) / 255;
              const b = parseInt(cmd.color.slice(5, 7), 16) / 255;
              if (Number.isFinite(r + g + b)) curFill = { r, g, b, a: 1 };
            } else if (cmd.op === "fillRect" && Array.isArray(cmd.args) && cmd.args.length >= 4) {
              fillRect(
                node.frame.x + cmd.args[0]!,
                node.frame.y + cmd.args[1]!,
                cmd.args[2]!,
                cmd.args[3]!,
                curFill,
              );
            }
          }
        } else if (k === "text") {
          const fg = (node.style["foreground"] as SimulatorColor | undefined) ?? {
            r: dark ? 1 : 0,
            g: dark ? 1 : 0,
            b: dark ? 1 : 0,
            a: 1,
          };
          const barH = Math.max(4, Math.min(node.frame.height, 10));
          fillRect(node.frame.x, node.frame.y + (node.frame.height - barH) * 0.5, node.frame.width, barH, {
            ...fg,
            a: fg.a * 0.75,
          });
        }
        for (const c of node.children) paintNode(c);
      };

      paintNode(tree.root);
      return encodeRgbaPng(w, h, buf);
    },
  };
}
