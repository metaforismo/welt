import {
  STYLE_RECORD_SIZE,
  StylePropId,
  StyleValueTag,
  type ProtocolError,
} from "./constants.js";
import { decodeStrictUtf8 } from "./props.js";
import { decodeStyleRecords, encodeStyleRecords, type StyleRecord } from "./style.js";

/** Cordwain Host Style Tables (`CWHT` v1) binary contract (`cordwain/docs/host-tables.md`). */
export const CWHT_MAGIC = 0x5448_5743; // "CWHT"
export const CWHT_VERSION = 1;
export const CWHT_HEADER_SIZE = 24;
export const CWHT_TABLE_HEADER_SIZE = 16;
export const CWHT_VARIANT_HEADER_SIZE = 20;
export const CWHT_THEME_ANY = 0xffff;
export const CWHT_MOTION_EASE_OUT = -32768; // 0x8000 as int16

export const CwhtTableFlag = {
  FontScaleMinHeight: 1 << 0,
  NativeTransition: 1 << 1,
} as const;

export const CwhtVariantFlag = {
  ContainerQuery: 1 << 0,
} as const;

export const CwhtStateBit = {
  hover: 1 << 0,
  press: 1 << 1,
  focus: 1 << 2,
  disabled: 1 << 3,
  selected: 1 << 4,
  checked: 1 << 5,
  open: 1 << 6,
  invalid: 1 << 7,
  within: 1 << 8,
  groupHover: 1 << 9,
  peerHover: 1 << 10,
  peerFocus: 1 << 11,
  peerChecked: 1 << 12,
  enter: 1 << 13,
} as const;

export const CwhtEnvBit = {
  light: 1 << 0,
  dark: 1 << 1,
  rtl: 1 << 2,
  portrait: 1 << 3,
  landscape: 1 << 4,
  contrast: 1 << 5,
  reduced: 1 << 6,
  touch: 1 << 7,
  ios: 1 << 8,
  android: 1 << 9,
} as const;

export interface CwhtThemeEntry {
  readonly themeId: number;
  readonly scheme: 0 | 1; // 0 = light, 1 = dark
  readonly name: string;
}

export interface CwhtVariant {
  readonly stateMask: number;
  readonly envMask: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly themeId: number;
  readonly variantFlags: number;
  readonly rank: number;
  readonly records: readonly StyleRecord[];
}

export interface CwhtTable {
  readonly tableId: number;
  readonly flags: number;
  readonly depsMask: number;
  readonly motionDurationMs: number;
  readonly motionBounceQ8: number;
  readonly baseRecords: readonly StyleRecord[];
  readonly variants: readonly CwhtVariant[];
}

export interface CwhtBundleInput {
  readonly themes: readonly CwhtThemeEntry[];
  readonly tables: readonly CwhtTable[];
}

export interface CwhtBundle {
  readonly themes: readonly CwhtThemeEntry[];
  readonly tables: ReadonlyMap<number, CwhtTable>;
}

export type CwhtDecodeResult =
  | { readonly ok: true; readonly bundle: CwhtBundle }
  | { readonly ok: false; readonly error: ProtocolError };

export interface CwhtEvalContext {
  readonly themeId: number;
  readonly stateBits: number;
  readonly envBits: number;
  readonly viewportWidth: number;
  readonly containerWidth: number;
  readonly fontScale: number;
}

export interface CwhtEvalResult {
  readonly records: Map<number, StyleRecord>;
  readonly shouldAnimate: boolean;
  readonly motionDurationMs: number;
  readonly motionBounceQ8: number;
}

const utf8Encoder = new TextEncoder();

export function encodeCwhtBundle(input: CwhtBundleInput): Uint8Array {
  if (input.themes.length < 2) {
    throw new Error("CWHT v1 requires at least 2 themes (0=light, 1=dark)");
  }
  if (input.tables.length > 65_535) {
    throw new Error("CWHT v1 supports at most 65535 tables");
  }

  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(CWHT_HEADER_SIZE);
  chunks.push(header);
  let totalBytes = CWHT_HEADER_SIZE;

  for (let i = 0; i < input.themes.length; i++) {
    const t = input.themes[i]!;
    const nameBytes = utf8Encoder.encode(t.name);
    if (nameBytes.byteLength > 255) {
      throw new Error(`CWHT theme name too long: ${t.name}`);
    }
    const paddedLen = (4 + nameBytes.byteLength + 3) & ~3;
    const buf = new Uint8Array(paddedLen);
    const dv = new DataView(buf.buffer);
    dv.setUint16(0, t.themeId & 0xffff, true);
    dv.setUint8(2, t.scheme & 1);
    dv.setUint8(3, nameBytes.byteLength);
    buf.set(nameBytes, 4);
    chunks.push(buf);
    totalBytes += paddedLen;
  }

  for (const table of input.tables) {
    const sortedVariants = [...table.variants].sort((a, b) => a.rank - b.rank);
    const th = new Uint8Array(CWHT_TABLE_HEADER_SIZE);
    const tdv = new DataView(th.buffer);
    tdv.setUint16(0, table.tableId & 0xffff, true);
    tdv.setUint16(2, sortedVariants.length & 0xffff, true);
    tdv.setUint16(4, table.baseRecords.length & 0xffff, true);
    tdv.setUint16(6, table.flags & 0xffff, true);
    tdv.setUint32(8, table.depsMask >>> 0, true);
    tdv.setUint16(12, table.motionDurationMs & 0xffff, true);
    tdv.setInt16(14, table.motionBounceQ8, true);
    chunks.push(th);
    totalBytes += CWHT_TABLE_HEADER_SIZE;

    const baseBytes = encodeStyleRecords(table.baseRecords);
    if (baseBytes.byteLength > 0) {
      chunks.push(baseBytes);
      totalBytes += baseBytes.byteLength;
    }

    for (const v of sortedVariants) {
      const vh = new Uint8Array(CWHT_VARIANT_HEADER_SIZE);
      const vdv = new DataView(vh.buffer);
      vdv.setUint16(0, v.stateMask & 0xffff, true);
      vdv.setUint16(2, v.envMask & 0xffff, true);
      vdv.setUint16(4, v.minWidth & 0xffff, true);
      vdv.setUint16(6, v.maxWidth & 0xffff, true);
      vdv.setUint16(8, v.themeId & 0xffff, true);
      vdv.setUint16(10, v.variantFlags & 0xffff, true);
      vdv.setUint32(12, v.rank >>> 0, true);
      vdv.setUint16(16, v.records.length & 0xffff, true);
      vdv.setUint16(18, 0, true);
      chunks.push(vh);
      totalBytes += CWHT_VARIANT_HEADER_SIZE;

      const recBytes = encodeStyleRecords(v.records);
      if (recBytes.byteLength > 0) {
        chunks.push(recBytes);
        totalBytes += recBytes.byteLength;
      }
    }
  }

  const hdv = new DataView(header.buffer);
  hdv.setUint32(0, CWHT_MAGIC, true);
  hdv.setUint32(4, CWHT_VERSION, true);
  hdv.setUint32(8, 0, true);
  hdv.setUint32(12, input.themes.length >>> 0, true);
  hdv.setUint32(16, input.tables.length >>> 0, true);
  hdv.setUint32(20, totalBytes >>> 0, true);

  const out = new Uint8Array(totalBytes);
  let cur = 0;
  for (const c of chunks) {
    out.set(c, cur);
    cur += c.byteLength;
  }
  return out;
}

export function decodeCwhtBundle(bytes: Uint8Array): CwhtDecodeResult {
  const fail = (code: ProtocolError["code"], reason: string): CwhtDecodeResult => ({
    ok: false,
    error: { code, rowIndex: -1, reason },
  });

  if (bytes.byteLength < CWHT_HEADER_SIZE) {
    return fail("BUFFER_TOO_SHORT", `CWHT buffer too short (${bytes.byteLength} < ${CWHT_HEADER_SIZE})`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== CWHT_MAGIC) {
    return fail("BAD_MAGIC", `Expected CWHT magic 0x${CWHT_MAGIC.toString(16)}, got 0x${magic.toString(16)}`);
  }
  const version = dv.getUint32(4, true);
  if (version !== CWHT_VERSION) {
    return fail("UNSUPPORTED_VERSION", `Unsupported CWHT version ${version}`);
  }
  const flags = dv.getUint32(8, true);
  if (flags !== 0) {
    return fail("INVALID_FLAGS", `Non-zero CWHT header flags 0x${flags.toString(16)}`);
  }
  const themeCount = dv.getUint32(12, true);
  const tableCount = dv.getUint32(16, true);
  const totalBytes = dv.getUint32(20, true);

  if (themeCount < 2 || themeCount > 4096) {
    return fail("INVALID_HEADER", `Invalid CWHT themeCount ${themeCount}`);
  }
  if (tableCount > 65_535) {
    return fail("INVALID_HEADER", `Invalid CWHT tableCount ${tableCount}`);
  }
  if (totalBytes !== bytes.byteLength) {
    return fail("INVALID_HEADER", `CWHT totalBytes ${totalBytes} != buffer length ${bytes.byteLength}`);
  }

  let cur = CWHT_HEADER_SIZE;
  const themes: CwhtThemeEntry[] = [];
  for (let i = 0; i < themeCount; i++) {
    if (cur + 4 > bytes.byteLength) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT theme entry ${i}`);
    }
    const themeId = dv.getUint16(cur, true);
    const scheme = dv.getUint8(cur + 2);
    const nameLen = dv.getUint8(cur + 3);
    if (scheme !== 0 && scheme !== 1) {
      return fail("INVALID_HEADER", `Invalid CWHT theme scheme ${scheme}`);
    }
    const paddedLen = (4 + nameLen + 3) & ~3;
    if (cur + paddedLen > bytes.byteLength) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT theme name ${i}`);
    }
    const name = decodeStrictUtf8(bytes.subarray(cur + 4, cur + 4 + nameLen));
    if (name === null) {
      return fail("INVALID_UTF8", `Invalid UTF-8 in CWHT theme name ${i}`);
    }
    themes.push({ themeId, scheme, name });
    cur += paddedLen;
  }

  const tables = new Map<number, CwhtTable>();
  for (let i = 0; i < tableCount; i++) {
    if (cur + CWHT_TABLE_HEADER_SIZE > bytes.byteLength) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT table header ${i}`);
    }
    const tableId = dv.getUint16(cur, true);
    const variantCount = dv.getUint16(cur + 2, true);
    const baseRecordCount = dv.getUint16(cur + 4, true);
    const tFlags = dv.getUint16(cur + 6, true);
    const depsMask = dv.getUint32(cur + 8, true);
    const motionDurationMs = dv.getUint16(cur + 12, true);
    const motionBounceQ8 = dv.getInt16(cur + 14, true);
    cur += CWHT_TABLE_HEADER_SIZE;

    if (tableId < 1) {
      return fail("UNKNOWN_STYLE_ID", `CWHT tableId must be >= 1, got ${tableId}`);
    }

    const baseLen = baseRecordCount * STYLE_RECORD_SIZE;
    if (cur + baseLen > bytes.byteLength) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT baseRecords for table ${tableId}`);
    }
    const baseRes = decodeStyleRecords(bytes.subarray(cur, cur + baseLen), i);
    if (!baseRes.ok) return baseRes;
    cur += baseLen;

    const variants: CwhtVariant[] = [];
    for (let v = 0; v < variantCount; v++) {
      if (cur + CWHT_VARIANT_HEADER_SIZE > bytes.byteLength) {
        return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT variant header ${v} in table ${tableId}`);
      }
      const stateMask = dv.getUint16(cur, true);
      const envMask = dv.getUint16(cur + 2, true);
      const minWidth = dv.getUint16(cur + 4, true);
      const maxWidth = dv.getUint16(cur + 6, true);
      const themeId = dv.getUint16(cur + 8, true);
      const variantFlags = dv.getUint16(cur + 10, true);
      const rank = dv.getUint32(cur + 12, true);
      const recordCount = dv.getUint16(cur + 16, true);
      const reserved = dv.getUint16(cur + 18, true);
      cur += CWHT_VARIANT_HEADER_SIZE;

      if (reserved !== 0) {
        return fail("INVALID_FLAGS", `Non-zero CWHT variant reserved field ${reserved}`);
      }
      const recLen = recordCount * STYLE_RECORD_SIZE;
      if (cur + recLen > bytes.byteLength) {
        return fail("PAYLOAD_OUT_OF_BOUNDS", `Truncated CWHT variant records in table ${tableId}`);
      }
      const recRes = decodeStyleRecords(bytes.subarray(cur, cur + recLen), i);
      if (!recRes.ok) return recRes;
      cur += recLen;

      variants.push({
        stateMask,
        envMask,
        minWidth,
        maxWidth,
        themeId,
        variantFlags,
        rank,
        records: recRes.records,
      });
    }

    tables.set(tableId, {
      tableId,
      flags: tFlags,
      depsMask,
      motionDurationMs,
      motionBounceQ8,
      baseRecords: baseRes.records,
      variants,
    });
  }

  if (cur !== bytes.byteLength) {
    return fail("INVALID_HEADER", `Trailing ${bytes.byteLength - cur} bytes in CWHT bundle`);
  }

  return { ok: true, bundle: { themes, tables } };
}

/** Zero-JS CWHT v1 evaluation algorithm (`cordwain/docs/host-tables.md` Section 4). */
export function evaluateCwhtTable(table: CwhtTable, ctx: CwhtEvalContext): CwhtEvalResult {
  const records = new Map<number, StyleRecord>();
  for (const r of table.baseRecords) {
    records.set(r.propId, r);
  }

  for (const v of table.variants) {
    if ((ctx.stateBits & v.stateMask) !== v.stateMask) continue;
    if ((ctx.envBits & v.envMask) !== v.envMask) continue;
    if (v.themeId !== CWHT_THEME_ANY && v.themeId !== ctx.themeId) continue;
    const w = (v.variantFlags & CwhtVariantFlag.ContainerQuery) !== 0 ? ctx.containerWidth : ctx.viewportWidth;
    if (v.minWidth !== 0 && w < v.minWidth) continue;
    if (v.maxWidth !== 0 && w >= v.maxWidth) continue;
    for (const r of v.records) {
      records.set(r.propId, r);
    }
  }

  if ((table.flags & CwhtTableFlag.FontScaleMinHeight) !== 0 && ctx.fontScale > 1.0) {
    const mh = records.get(StylePropId.minHeight);
    if (mh && mh.tag === StyleValueTag.Px) {
      records.set(StylePropId.minHeight, {
        propId: mh.propId,
        tag: mh.tag,
        value: mh.value * ctx.fontScale,
      });
    }
  }

  const shouldAnimate =
    (table.flags & CwhtTableFlag.NativeTransition) !== 0 &&
    (ctx.envBits & CwhtEnvBit.reduced) === 0;

  return {
    records,
    shouldAnimate,
    motionDurationMs: table.motionDurationMs,
    motionBounceQ8: table.motionBounceQ8,
  };
}
