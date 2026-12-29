/**
 * Self-contained binary commit wire encoder for the Welt phone runtime.
 * Byte-for-byte identical to `@welt/protocol` (`docs/protocol.md`).
 */

export const WIRE_MAGIC = 0x574c5443;
export const WIRE_VERSION = 1;
export const WIRE_HEADER_SIZE = 32;
export const WIRE_ROW_STRIDE = 32;
export const WIRE_INDEX_APPEND = 0xffff_ffff;
export const WIRE_FLAG_RESET = 1 << 0;
export const WIRE_REMOVE_DESTROY = 1 << 0;
export const WIRE_TEXT_SELECTABLE = 1 << 0;

export const WireOpcode = {
  CREATE: 1,
  UPDATE_PROPS: 2,
  INSERT: 3,
  REMOVE: 4,
  MOVE: 5,
  TEXT: 6,
  STYLE_TABLE: 7,
  EVENT_REG: 8,
} as const;

export const WireElementKind = {
  View: 1,
  Text: 2,
  Image: 3,
  Scroll: 4,
  List: 5,
  TextField: 6,
  TextArea: 7,
  Pressable: 8,
  Switch: 9,
  Slider: 10,
  Button: 11,
  Picker: 12,
  DatePicker: 13,
  Alert: 14,
  Sheet: 15,
  NavStack: 16,
  NavScreen: 17,
  TabBar: 18,
  TabItem: 19,
  RawText: 20,
  SwiftView: 21,
  Canvas: 22,
  WebView: 23,
  Map: 24,
  Video: 25,
  SegmentedControl: 26,
  Stepper: 27,
  Menu: 28,
  ContextMenu: 29,
  Toolbar: 30,
  SearchField: 31,
  ProgressView: 32,
  ColorPicker: 33,
  ShareLink: 34,
  Gauge: 35,
  Icon: 36,
} as const;

export type WireElementKindValue = (typeof WireElementKind)[keyof typeof WireElementKind];

export const WireEventBit = {
  press: 1 << 0,
  longPress: 1 << 1,
  change: 1 << 2,
  submit: 1 << 3,
  focus: 1 << 4,
  blur: 1 << 5,
  scroll: 1 << 6,
  layout: 1 << 7,
  refresh: 1 << 8,
  dismiss: 1 << 9,
  action: 1 << 10,
  navPop: 1 << 11,
  tabSelect: 1 << 12,
  itemPress: 1 << 13,
  endReached: 1 << 14,
  pan: 1 << 15,
  pinch: 1 << 16,
  rotate: 1 << 17,
  hover: 1 << 18,
  drag: 1 << 19,
  drop: 1 << 20,
  swiftEvent: 1 << 21,
  load: 1 << 22,
  error: 1 << 23,
  message: 1 << 24,
  cancel: 1 << 25,
  pressIn: 1 << 26,
  pressCancel: 1 << 27,
} as const;

export interface WireHandle {
  readonly slot: number;
  readonly gen: number;
}

export const WIRE_ROOT: WireHandle = Object.freeze({ slot: 0, gen: 0 });

export interface WireStyleRecord {
  readonly propId: number;
  readonly tag: number;
  readonly value: number;
}

export type WeltStyleObject = Record<string, string | number | undefined | null>;

const SEMANTIC_COLORS: Readonly<Record<string, number>> = {
  label: 1,
  secondaryLabel: 2,
  tertiaryLabel: 3,
  systemBackground: 4,
  secondarySystemBackground: 5,
  tertiarySystemBackground: 6,
  separator: 7,
  systemBlue: 8,
  systemRed: 9,
  systemGreen: 10,
  systemOrange: 11,
  systemGray: 12,
  systemFill: 13,
  secondarySystemFill: 14,
};

const NAMED_COLORS: Readonly<Record<string, number>> = {
  transparent: 0x00000000,
  black: 0x000000ff,
  white: 0xffffffff,
  red: 0xff3b30ff,
  green: 0x34c759ff,
  blue: 0x007affff,
  orange: 0xff9500ff,
  yellow: 0xffcc00ff,
  purple: 0xaf52deff,
  gray: 0x8e8e93ff,
  grey: 0x8e8e93ff,
  lightgray: 0xd1d1d6ff,
  darkgray: 0x48484aff,
};

function packRgba(r: number, g: number, b: number, a: number): number {
  const rb = Math.max(0, Math.min(255, Math.round(r))) & 0xff;
  const gb = Math.max(0, Math.min(255, Math.round(g))) & 0xff;
  const bb = Math.max(0, Math.min(255, Math.round(b))) & 0xff;
  const ab = Math.max(0, Math.min(255, Math.round(a))) & 0xff;
  return (((rb << 24) | (gb << 16) | (bb << 8) | ab) >>> 0);
}

export function parseColorRecord(propId: number, raw: string | number): WireStyleRecord | null {
  if (typeof raw === "number") {
    return { propId, tag: 4, value: raw >>> 0 };
  }
  const s = raw.trim();
  const sem = SEMANTIC_COLORS[s];
  if (sem !== undefined) {
    return { propId, tag: 7, value: sem };
  }
  const named = NAMED_COLORS[s.toLowerCase()];
  if (named !== undefined) {
    return { propId, tag: 4, value: named };
  }
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      const r = parseInt(hex[0]! + hex[0]!, 16);
      const g = parseInt(hex[1]! + hex[1]!, 16);
      const b = parseInt(hex[2]! + hex[2]!, 16);
      if (!Number.isNaN(r + g + b)) return { propId, tag: 4, value: packRgba(r, g, b, 255) };
    } else if (hex.length === 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r + g + b)) return { propId, tag: 4, value: packRgba(r, g, b, 255) };
    } else if (hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = parseInt(hex.slice(6, 8), 16);
      if (!Number.isNaN(r + g + b + a)) return { propId, tag: 4, value: packRgba(r, g, b, a) };
    }
  }
  const rgbaMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(s);
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) * 255 : 255;
    if (Number.isFinite(r + g + b + a)) {
      return { propId, tag: 4, value: packRgba(r, g, b, a) };
    }
  }
  return null;
}

function parseDim(propId: number, val: string | number): WireStyleRecord | null {
  if (typeof val === "number") {
    return Number.isFinite(val) ? { propId, tag: 1, value: val } : null;
  }
  const s = val.trim();
  if (s === "auto" || s === "none") return { propId, tag: 0, value: 0 };
  if (s.endsWith("%")) {
    const n = Number(s.slice(0, -1));
    return Number.isFinite(n) ? { propId, tag: 2, value: n } : null;
  }
  const n = Number(s.endsWith("px") ? s.slice(0, -2) : s);
  return Number.isFinite(n) ? { propId, tag: 1, value: n } : null;
}

const DISPLAY_ENUM: Readonly<Record<string, number>> = { flex: 0, block: 1, none: 2 };
const POS_ENUM: Readonly<Record<string, number>> = { relative: 0, absolute: 1 };
const DIR_ENUM: Readonly<Record<string, number>> = {
  row: 0,
  "row-reverse": 1,
  column: 2,
  "column-reverse": 3,
};
const WRAP_ENUM: Readonly<Record<string, number>> = { nowrap: 0, wrap: 1, "wrap-reverse": 2 };
const JUSTIFY_ENUM: Readonly<Record<string, number>> = {
  "flex-start": 0,
  start: 0,
  "flex-end": 1,
  end: 1,
  center: 2,
  "space-between": 3,
  "space-around": 4,
  "space-evenly": 5,
};
const ALIGN_ENUM: Readonly<Record<string, number>> = {
  auto: 0,
  stretch: 1,
  "flex-start": 2,
  start: 2,
  "flex-end": 3,
  end: 3,
  center: 4,
  baseline: 5,
};
const ALIGN_CONTENT_ENUM: Readonly<Record<string, number>> = {
  stretch: 0,
  "flex-start": 1,
  "flex-end": 2,
  center: 3,
  "space-between": 4,
  "space-around": 5,
  "space-evenly": 6,
};
const OVERFLOW_ENUM: Readonly<Record<string, number>> = { visible: 0, hidden: 1, scroll: 2 };
const TEXT_ALIGN_ENUM: Readonly<Record<string, number>> = { auto: 0, natural: 0, center: 1, right: 2, left: 3 };
const FONT_WEIGHT_MAP: Readonly<Record<string, number>> = {
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  heavy: 800,
  black: 900,
};

/** Compiles a React style object into binary `WireStyleRecord`s. */
export function compileStyleObject(style: WeltStyleObject | undefined | null): WireStyleRecord[] {
  if (!style) return [];
  const map = new Map<number, WireStyleRecord>();
  const set = (r: WireStyleRecord | null): void => {
    if (r) map.set(r.propId, r);
  };
  const set4 = (ids: readonly [number, number, number, number], val: string | number): void => {
    for (const id of ids) set(parseDim(id, val));
  };

  for (const [k, raw] of Object.entries(style)) {
    if (raw === undefined || raw === null) continue;
    switch (k) {
      case "display": {
        const v = DISPLAY_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 1, tag: 3, value: v });
        break;
      }
      case "position": {
        const v = POS_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 2, tag: 3, value: v });
        break;
      }
      case "flexDirection": {
        const v = DIR_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 3, tag: 3, value: v });
        break;
      }
      case "flexWrap": {
        const v = WRAP_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 4, tag: 3, value: v });
        break;
      }
      case "justifyContent": {
        const v = JUSTIFY_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 5, tag: 3, value: v });
        break;
      }
      case "alignItems": {
        const v = ALIGN_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 6, tag: 3, value: v });
        break;
      }
      case "alignSelf": {
        const v = ALIGN_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 7, tag: 3, value: v });
        break;
      }
      case "alignContent": {
        const v = ALIGN_CONTENT_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 8, tag: 3, value: v });
        break;
      }
      case "flex": {
        const n = Number(raw);
        if (Number.isFinite(n)) {
          if (n > 0) {
            set({ propId: 9, tag: 5, value: n });
            set({ propId: 10, tag: 5, value: 1 });
            set({ propId: 11, tag: 1, value: 0 });
          } else {
            set({ propId: 9, tag: 5, value: 0 });
          }
        }
        break;
      }
      case "flexGrow": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 9, tag: 5, value: n });
        break;
      }
      case "flexShrink": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 10, tag: 5, value: n });
        break;
      }
      case "flexBasis": set(parseDim(11, raw)); break;
      case "width": set(parseDim(12, raw)); break;
      case "height": set(parseDim(13, raw)); break;
      case "minWidth": set(parseDim(14, raw)); break;
      case "minHeight": set(parseDim(15, raw)); break;
      case "maxWidth": set(parseDim(16, raw)); break;
      case "maxHeight": set(parseDim(17, raw)); break;
      case "aspectRatio": {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) set({ propId: 18, tag: 5, value: n });
        break;
      }
      case "margin": set4([19, 20, 21, 22], raw); break;
      case "marginVertical": set(parseDim(19, raw)); set(parseDim(21, raw)); break;
      case "marginHorizontal": set(parseDim(20, raw)); set(parseDim(22, raw)); break;
      case "marginTop": set(parseDim(19, raw)); break;
      case "marginRight": set(parseDim(20, raw)); break;
      case "marginBottom": set(parseDim(21, raw)); break;
      case "marginLeft": set(parseDim(22, raw)); break;
      case "padding": set4([23, 24, 25, 26], raw); break;
      case "paddingVertical": set(parseDim(23, raw)); set(parseDim(25, raw)); break;
      case "paddingHorizontal": set(parseDim(24, raw)); set(parseDim(26, raw)); break;
      case "paddingTop": set(parseDim(23, raw)); break;
      case "paddingRight": set(parseDim(24, raw)); break;
      case "paddingBottom": set(parseDim(25, raw)); break;
      case "paddingLeft": set(parseDim(26, raw)); break;
      case "borderWidth": {
        const n = Number(raw);
        if (Number.isFinite(n)) {
          for (const id of [27, 28, 29, 30]) set({ propId: id, tag: 1, value: n });
        }
        break;
      }
      case "borderTopWidth": set(parseDim(27, raw)); break;
      case "borderRightWidth": set(parseDim(28, raw)); break;
      case "borderBottomWidth": set(parseDim(29, raw)); break;
      case "borderLeftWidth": set(parseDim(30, raw)); break;
      case "top": set(parseDim(31, raw)); break;
      case "right": set(parseDim(32, raw)); break;
      case "bottom": set(parseDim(33, raw)); break;
      case "left": set(parseDim(34, raw)); break;
      case "gap": set(parseDim(35, raw)); set(parseDim(36, raw)); break;
      case "rowGap": set(parseDim(35, raw)); break;
      case "columnGap": set(parseDim(36, raw)); break;
      case "overflow": {
        const v = OVERFLOW_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 37, tag: 3, value: v });
        break;
      }
      case "direction": {
        set({ propId: 38, tag: 3, value: String(raw) === "rtl" ? 1 : 0 });
        break;
      }
      case "boxSizing": {
        set({ propId: 39, tag: 3, value: String(raw) === "content-box" ? 1 : 0 });
        break;
      }
      case "order": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 40, tag: 6, value: n | 0 });
        break;
      }
      case "zIndex": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 41, tag: 6, value: n | 0 });
        break;
      }
      case "backgroundColor": set(parseColorRecord(42, raw)); break;
      case "color": set(parseColorRecord(43, raw)); break;
      case "borderColor": set(parseColorRecord(44, raw)); break;
      case "borderRadius": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 45, tag: 1, value: n });
        break;
      }
      case "opacity": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 50, tag: 5, value: n });
        break;
      }
      case "fontSize": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 51, tag: 1, value: n });
        break;
      }
      case "fontWeight": {
        const mapped = FONT_WEIGHT_MAP[String(raw).toLowerCase()];
        const n = mapped ?? Number(raw);
        if (Number.isFinite(n)) set({ propId: 52, tag: 6, value: n | 0 });
        break;
      }
      case "fontStyle": {
        set({ propId: 53, tag: 3, value: String(raw) === "italic" ? 1 : 0 });
        break;
      }
      case "fontFamily": {
        const mono = String(raw).toLowerCase().includes("mono");
        set({ propId: 54, tag: 3, value: mono ? 1 : 0 });
        break;
      }
      case "lineHeight": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 55, tag: 1, value: n });
        break;
      }
      case "letterSpacing": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 56, tag: 1, value: n });
        break;
      }
      case "textAlign": {
        const v = TEXT_ALIGN_ENUM[String(raw)];
        if (v !== undefined) set({ propId: 57, tag: 3, value: v });
        break;
      }
      case "textDecorationLine":
      case "textDecoration": {
        const s = String(raw);
        const v = s.includes("underline") ? 1 : s.includes("line-through") ? 2 : 0;
        set({ propId: 58, tag: 3, value: v });
        break;
      }
      case "shadowColor": set(parseColorRecord(59, raw)); break;
      case "shadowOpacity": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 60, tag: 5, value: n });
        break;
      }
      case "shadowOffsetX":
      case "shadowOffsetY":
      case "shadowRadius": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: k === "shadowRadius" ? 61 : k === "shadowOffsetX" ? 62 : 63, tag: 1, value: n });
        break;
      }
      case "tintColor": set(parseColorRecord(64, raw)); break;
      case "scaleX": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 65, tag: 5, value: n });
        break;
      }
      case "scaleY": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 66, tag: 5, value: n });
        break;
      }
      case "translateX": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 67, tag: 1, value: n });
        break;
      }
      case "translateY": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 68, tag: 1, value: n });
        break;
      }
      case "rotateDeg": {
        const n = Number(raw);
        if (Number.isFinite(n)) set({ propId: 69, tag: 5, value: n });
        break;
      }
      default:
        break;
    }
  }
  return Array.from(map.values());
}

const utf8Encoder = new TextEncoder();

export function encodeWireStyleRecords(records: readonly WireStyleRecord[]): Uint8Array {
  const out = new Uint8Array(records.length * 8);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < records.length; i++) {
    const r = records[i]!;
    const off = i * 8;
    dv.setUint16(off, r.propId, true);
    dv.setUint8(off + 2, r.tag);
    dv.setUint8(off + 3, 0);
    if (r.tag === 0) {
      dv.setUint32(off + 4, 0, true);
    } else if (r.tag === 1 || r.tag === 2 || r.tag === 5) {
      dv.setFloat32(off + 4, r.value, true);
    } else if (r.tag === 6) {
      dv.setInt32(off + 4, r.value | 0, true);
    } else {
      dv.setUint32(off + 4, r.value >>> 0, true);
    }
  }
  return out;
}

export function encodeWireProps(props: Readonly<Record<string, unknown>>): Uint8Array {
  const entries = Object.entries(props).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  const hdr = new Uint8Array(4);
  new DataView(hdr.buffer).setUint16(0, entries.length, true);
  chunks.push(hdr);
  let total = 4;

  for (const [key, val] of entries) {
    const keyBytes = utf8Encoder.encode(key);
    let tag = 0;
    let body = new Uint8Array(0);

    if (val === null) {
      tag = 0;
    } else if (typeof val === "boolean") {
      tag = 1;
      body = new Uint8Array([val ? 1 : 0]);
    } else if (typeof val === "number" && Number.isFinite(val)) {
      if (Number.isInteger(val) && val >= -2_147_483_648 && val <= 2_147_483_647) {
        tag = 2;
        body = new Uint8Array(4);
        new DataView(body.buffer).setInt32(0, val, true);
      } else {
        tag = 3;
        body = new Uint8Array(8);
        new DataView(body.buffer).setFloat64(0, val, true);
      }
    } else if (typeof val === "string") {
      tag = 4;
      const sb = utf8Encoder.encode(val);
      body = new Uint8Array(4 + sb.byteLength);
      new DataView(body.buffer).setUint32(0, sb.byteLength, true);
      body.set(sb, 4);
    } else if (Array.isArray(val) && val.every((x) => typeof x === "string")) {
      tag = 5;
      const encoded = (val as string[]).map((s) => utf8Encoder.encode(s));
      let len = 4;
      for (const b of encoded) len += 4 + b.byteLength;
      body = new Uint8Array(len);
      const dv = new DataView(body.buffer);
      dv.setUint32(0, encoded.length, true);
      let cur = 4;
      for (const b of encoded) {
        dv.setUint32(cur, b.byteLength, true);
        cur += 4;
        body.set(b, cur);
        cur += b.byteLength;
      }
    } else {
      tag = 6;
      const jb = utf8Encoder.encode(JSON.stringify(val));
      body = new Uint8Array(4 + jb.byteLength);
      new DataView(body.buffer).setUint32(0, jb.byteLength, true);
      body.set(jb, 4);
    }

    const eh = new Uint8Array(4 + keyBytes.byteLength);
    const ehv = new DataView(eh.buffer);
    ehv.setUint16(0, keyBytes.byteLength, true);
    ehv.setUint8(2, tag);
    ehv.setUint8(3, 0);
    eh.set(keyBytes, 4);
    chunks.push(eh);
    total += eh.byteLength;
    if (body.byteLength > 0) {
      chunks.push(body);
      total += body.byteLength;
    }
  }

  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

interface WireRow {
  opcode: number;
  slot: number;
  gen: number;
  argA: number;
  argB: number;
  argC: number;
  pOff: number;
  pLen: number;
}

export class WireCommitBuilder {
  private readonly rows: WireRow[] = [];
  private readonly chunks: Uint8Array[] = [];
  private payloadLen = 0;
  private flags = 0;

  constructor(private readonly seq: number) {}

  setReset(): this {
    this.flags |= WIRE_FLAG_RESET;
    return this;
  }

  get rowCount(): number {
    return this.rows.length;
  }

  private add(opcode: number, slot: number, gen: number, a: number, b: number, c: number, payload?: Uint8Array): this {
    let pOff = 0;
    let pLen = 0;
    if (payload && payload.byteLength > 0) {
      pOff = this.payloadLen;
      pLen = payload.byteLength;
      this.chunks.push(payload);
      this.payloadLen += pLen;
    }
    this.rows.push({
      opcode,
      slot: slot >>> 0,
      gen: gen >>> 0,
      argA: a >>> 0,
      argB: b >>> 0,
      argC: c >>> 0,
      pOff: pOff >>> 0,
      pLen: pLen >>> 0,
    });
    return this;
  }

  create(h: WireHandle, kind: WireElementKindValue, props?: Record<string, unknown>, styleId = 0): this {
    const p = props ? encodeWireProps(props) : undefined;
    return this.add(WireOpcode.CREATE, h.slot, h.gen, kind, styleId, 0, p);
  }

  updateProps(h: WireHandle, props: Record<string, unknown>, styleIdAction = 0): this {
    return this.add(WireOpcode.UPDATE_PROPS, h.slot, h.gen, 0, styleIdAction, 0, encodeWireProps(props));
  }

  insert(child: WireHandle, parent: WireHandle, index: number = WIRE_INDEX_APPEND): this {
    return this.add(WireOpcode.INSERT, child.slot, child.gen, parent.slot, parent.gen, index);
  }

  remove(h: WireHandle, destroy = true): this {
    return this.add(WireOpcode.REMOVE, h.slot, h.gen, destroy ? WIRE_REMOVE_DESTROY : 0, 0, 0);
  }

  move(child: WireHandle, parent: WireHandle, newIndex: number = WIRE_INDEX_APPEND): this {
    return this.add(WireOpcode.MOVE, child.slot, child.gen, parent.slot, parent.gen, newIndex);
  }

  setText(h: WireHandle, text: string, selectable = false): this {
    return this.add(
      WireOpcode.TEXT,
      h.slot,
      h.gen,
      selectable ? WIRE_TEXT_SELECTABLE : 0,
      0,
      0,
      utf8Encoder.encode(text),
    );
  }

  setStyle(h: WireHandle, records: readonly WireStyleRecord[], baseStyleId = 0, patch = false): this {
    return this.add(
      WireOpcode.STYLE_TABLE,
      h.slot,
      h.gen,
      baseStyleId,
      patch ? 1 : 0,
      0,
      encodeWireStyleRecords(records),
    );
  }

  registerEvents(h: WireHandle, maskLo: number): this {
    return this.add(WireOpcode.EVENT_REG, h.slot, h.gen, maskLo, 0, 0);
  }

  finish(): Uint8Array {
    const payloadOffset = WIRE_HEADER_SIZE + this.rows.length * WIRE_ROW_STRIDE;
    const out = new Uint8Array(payloadOffset + this.payloadLen);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, WIRE_MAGIC, true);
    dv.setUint32(4, WIRE_VERSION, true);
    dv.setUint32(8, this.seq >>> 0, true);
    dv.setUint32(12, this.flags >>> 0, true);
    dv.setUint32(16, this.rows.length >>> 0, true);
    dv.setUint32(20, WIRE_ROW_STRIDE, true);
    dv.setUint32(24, payloadOffset >>> 0, true);
    dv.setUint32(28, this.payloadLen >>> 0, true);

    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i]!;
      const off = WIRE_HEADER_SIZE + i * WIRE_ROW_STRIDE;
      dv.setUint32(off, r.opcode, true);
      dv.setUint32(off + 4, r.slot, true);
      dv.setUint32(off + 8, r.gen, true);
      dv.setUint32(off + 12, r.argA, true);
      dv.setUint32(off + 16, r.argB, true);
      dv.setUint32(off + 20, r.argC, true);
      dv.setUint32(off + 24, r.pOff, true);
      dv.setUint32(off + 28, r.pLen, true);
    }

    let cur = payloadOffset;
    for (const c of this.chunks) {
      out.set(c, cur);
      cur += c.byteLength;
    }
    return out;
  }
}
