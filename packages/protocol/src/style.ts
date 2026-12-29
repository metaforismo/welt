import {
  STYLE_PROP_ID_MAX,
  STYLE_RECORD_SIZE,
  StyleValueTag,
  type ProtocolError,
  type StylePropIdValue,
  type StyleValueTagValue,
} from "./constants.js";

export interface StyleRecord {
  readonly propId: StylePropIdValue;
  readonly tag: StyleValueTagValue;
  readonly value: number;
}

export function encodeStyleRecords(records: readonly StyleRecord[]): Uint8Array {
  const out = new Uint8Array(records.length * STYLE_RECORD_SIZE);
  const view = new DataView(out.buffer);
  for (let i = 0; i < records.length; i++) {
    const r = records[i]!;
    const off = i * STYLE_RECORD_SIZE;
    view.setUint16(off, r.propId, true);
    view.setUint8(off + 2, r.tag);
    view.setUint8(off + 3, 0);
    switch (r.tag) {
      case StyleValueTag.Auto:
        view.setUint32(off + 4, 0, true);
        break;
      case StyleValueTag.Px:
      case StyleValueTag.Percent:
      case StyleValueTag.Float:
        if (!Number.isFinite(r.value)) {
          throw new Error(`Non-finite float value for style prop ${r.propId}`);
        }
        view.setFloat32(off + 4, r.value, true);
        break;
      case StyleValueTag.Int:
        view.setInt32(off + 4, r.value | 0, true);
        break;
      case StyleValueTag.Enum:
      case StyleValueTag.ColorRgba32:
      case StyleValueTag.SemanticColor:
        view.setUint32(off + 4, r.value >>> 0, true);
        break;
    }
  }
  return out;
}

export type StyleDecodeResult =
  | { readonly ok: true; readonly records: StyleRecord[] }
  | { readonly ok: false; readonly error: ProtocolError };

export function decodeStyleRecords(
  bytes: Uint8Array,
  rowIndex: number,
): StyleDecodeResult {
  if (bytes.byteLength % STYLE_RECORD_SIZE !== 0) {
    return {
      ok: false,
      error: {
        code: "INVALID_STYLE_RECORD",
        rowIndex,
        reason: `Style payload length ${bytes.byteLength} is not a multiple of ${STYLE_RECORD_SIZE}`,
      },
    };
  }
  const count = bytes.byteLength / STYLE_RECORD_SIZE;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records: StyleRecord[] = [];
  for (let i = 0; i < count; i++) {
    const off = i * STYLE_RECORD_SIZE;
    const propId = view.getUint16(off, true);
    const tag = view.getUint8(off + 2);
    const flags = view.getUint8(off + 3);
    if (propId < 1 || propId > STYLE_PROP_ID_MAX) {
      return {
        ok: false,
        error: {
          code: "INVALID_STYLE_RECORD",
          rowIndex,
          reason: `Unknown style propId ${propId} at record ${i}`,
        },
      };
    }
    if (flags !== 0) {
      return {
        ok: false,
        error: {
          code: "INVALID_STYLE_RECORD",
          rowIndex,
          reason: `Non-zero style record flags ${flags} at record ${i}`,
        },
      };
    }
    let value: number;
    switch (tag) {
      case StyleValueTag.Auto: {
        const raw = view.getUint32(off + 4, true);
        if (raw !== 0) {
          return {
            ok: false,
            error: {
              code: "INVALID_STYLE_RECORD",
              rowIndex,
              reason: `Auto style record must have value 0, got ${raw}`,
            },
          };
        }
        value = 0;
        break;
      }
      case StyleValueTag.Px:
      case StyleValueTag.Percent:
      case StyleValueTag.Float: {
        const f = view.getFloat32(off + 4, true);
        if (!Number.isFinite(f)) {
          return {
            ok: false,
            error: {
              code: "INVALID_STYLE_RECORD",
              rowIndex,
              reason: `Non-finite float value in style record ${i} for propId ${propId}`,
            },
          };
        }
        value = f;
        break;
      }
      case StyleValueTag.Int:
        value = view.getInt32(off + 4, true);
        break;
      case StyleValueTag.Enum:
      case StyleValueTag.ColorRgba32:
      case StyleValueTag.SemanticColor:
        value = view.getUint32(off + 4, true);
        break;
      default:
        return {
          ok: false,
          error: {
            code: "INVALID_STYLE_RECORD",
            rowIndex,
            reason: `Unknown style value tag ${tag} at record ${i}`,
          },
        };
    }
    records.push({
      propId: propId as StylePropIdValue,
      tag: tag as StyleValueTagValue,
      value,
    });
  }
  return { ok: true, records };
}

export function packRgba32(r: number, g: number, b: number, a = 255): number {
  const rb = Math.max(0, Math.min(255, Math.round(r))) & 0xff;
  const gb = Math.max(0, Math.min(255, Math.round(g))) & 0xff;
  const bb = Math.max(0, Math.min(255, Math.round(b))) & 0xff;
  const ab = Math.max(0, Math.min(255, Math.round(a))) & 0xff;
  return (((rb << 24) | (gb << 16) | (bb << 8) | ab) >>> 0);
}
