import {
  MAX_PROP_ENTRIES,
  MAX_STRING_ARRAY_ITEMS,
  PropValueTag,
  type ProtocolError,
} from "./constants.js";

export type PropValue =
  | null
  | boolean
  | number
  | string
  | readonly string[]
  | { readonly __json: unknown };

export type PropMap = Record<string, PropValue>;

const textEncoder = new TextEncoder();
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

export function decodeStrictUtf8(bytes: Uint8Array): string | null {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return null;
  }
}

export function encodeProps(props: Readonly<PropMap>): Uint8Array {
  const entries = Object.entries(props);
  if (entries.length === 0) return new Uint8Array(0);
  if (entries.length > MAX_PROP_ENTRIES) {
    throw new Error(`Too many prop entries: ${entries.length} > ${MAX_PROP_ENTRIES}`);
  }

  const chunks: Uint8Array[] = [];
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint16(0, entries.length, true);
  chunks.push(header);
  let total = 4;

  for (const [key, val] of entries) {
    const keyBytes = textEncoder.encode(key);
    if (keyBytes.byteLength === 0 || keyBytes.byteLength > 128) {
      throw new Error(`Invalid prop key length for "${key}"`);
    }
    let valTag: number;
    let valBytes: Uint8Array;

    if (val === null) {
      valTag = PropValueTag.Null;
      valBytes = new Uint8Array(0);
    } else if (typeof val === "boolean") {
      valTag = PropValueTag.Bool;
      valBytes = new Uint8Array([val ? 1 : 0]);
    } else if (typeof val === "number") {
      if (!Number.isFinite(val)) {
        throw new Error(`Non-finite numeric prop "${key}"`);
      }
      if (Number.isInteger(val) && val >= -2_147_483_648 && val <= 2_147_483_647) {
        valTag = PropValueTag.Int32;
        valBytes = new Uint8Array(4);
        new DataView(valBytes.buffer).setInt32(0, val, true);
      } else {
        valTag = PropValueTag.Float64;
        valBytes = new Uint8Array(8);
        new DataView(valBytes.buffer).setFloat64(0, val, true);
      }
    } else if (typeof val === "string") {
      valTag = PropValueTag.String;
      const strBytes = textEncoder.encode(val);
      valBytes = new Uint8Array(4 + strBytes.byteLength);
      new DataView(valBytes.buffer).setUint32(0, strBytes.byteLength, true);
      valBytes.set(strBytes, 4);
    } else if (Array.isArray(val)) {
      const arr = val as readonly string[];
      if (arr.length > MAX_STRING_ARRAY_ITEMS) {
        throw new Error(`StringArray prop "${key}" exceeds max length`);
      }
      valTag = PropValueTag.StringArray;
      const encodedItems = arr.map((s) => textEncoder.encode(String(s)));
      let len = 4;
      for (const b of encodedItems) len += 4 + b.byteLength;
      valBytes = new Uint8Array(len);
      const dv = new DataView(valBytes.buffer);
      dv.setUint32(0, encodedItems.length, true);
      let cur = 4;
      for (const b of encodedItems) {
        dv.setUint32(cur, b.byteLength, true);
        cur += 4;
        valBytes.set(b, cur);
        cur += b.byteLength;
      }
    } else if (typeof val === "object" && "__json" in val) {
      valTag = PropValueTag.Json;
      const jsonStr = JSON.stringify(val.__json);
      const jsonBytes = textEncoder.encode(jsonStr);
      valBytes = new Uint8Array(4 + jsonBytes.byteLength);
      new DataView(valBytes.buffer).setUint32(0, jsonBytes.byteLength, true);
      valBytes.set(jsonBytes, 4);
    } else {
      throw new Error(`Unsupported prop value for "${key}"`);
    }

    const entryHdr = new Uint8Array(4 + keyBytes.byteLength);
    const ehv = new DataView(entryHdr.buffer);
    ehv.setUint16(0, keyBytes.byteLength, true);
    ehv.setUint8(2, valTag);
    ehv.setUint8(3, 0);
    entryHdr.set(keyBytes, 4);

    chunks.push(entryHdr);
    total += entryHdr.byteLength;
    if (valBytes.byteLength > 0) {
      chunks.push(valBytes);
      total += valBytes.byteLength;
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export type PropsDecodeResult =
  | { readonly ok: true; readonly props: Record<string, unknown> }
  | { readonly ok: false; readonly error: ProtocolError };

export function decodeProps(bytes: Uint8Array, rowIndex: number): PropsDecodeResult {
  if (bytes.byteLength === 0) return { ok: true, props: {} };
  if (bytes.byteLength < 4) {
    return {
      ok: false,
      error: {
        code: "INVALID_PROP_PAYLOAD",
        rowIndex,
        reason: `Prop payload too short (${bytes.byteLength} bytes)`,
      },
    };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entryCount = dv.getUint16(0, true);
  const reserved = dv.getUint16(2, true);
  if (reserved !== 0 || entryCount > MAX_PROP_ENTRIES) {
    return {
      ok: false,
      error: {
        code: "INVALID_PROP_PAYLOAD",
        rowIndex,
        reason: `Invalid prop header (count=${entryCount}, reserved=${reserved})`,
      },
    };
  }
  let cur = 4;
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;

  for (let i = 0; i < entryCount; i++) {
    if (cur + 4 > bytes.byteLength) {
      return {
        ok: false,
        error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated prop entry header ${i}` },
      };
    }
    const keyLen = dv.getUint16(cur, true);
    const valTag = dv.getUint8(cur + 2);
    const entryRes = dv.getUint8(cur + 3);
    cur += 4;
    if (entryRes !== 0 || keyLen === 0 || keyLen > 128 || cur + keyLen > bytes.byteLength) {
      return {
        ok: false,
        error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Invalid prop key header at entry ${i}` },
      };
    }
    const key = decodeStrictUtf8(bytes.subarray(cur, cur + keyLen));
    cur += keyLen;
    if (key === null) {
      return {
        ok: false,
        error: { code: "INVALID_UTF8", rowIndex, reason: `Invalid UTF-8 in prop key at entry ${i}` },
      };
    }
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return {
        ok: false,
        error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Forbidden prop key "${key}"` },
      };
    }

    switch (valTag) {
      case PropValueTag.Null:
        out[key] = null;
        break;
      case PropValueTag.Bool: {
        if (cur + 1 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated bool prop "${key}"` } };
        }
        const b = dv.getUint8(cur++);
        if (b !== 0 && b !== 1) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Invalid bool byte ${b} for "${key}"` } };
        }
        out[key] = b === 1;
        break;
      }
      case PropValueTag.Int32: {
        if (cur + 4 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated int32 prop "${key}"` } };
        }
        out[key] = dv.getInt32(cur, true);
        cur += 4;
        break;
      }
      case PropValueTag.Float64: {
        if (cur + 8 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated float64 prop "${key}"` } };
        }
        const f = dv.getFloat64(cur, true);
        cur += 8;
        if (!Number.isFinite(f)) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Non-finite float64 prop "${key}"` } };
        }
        out[key] = f;
        break;
      }
      case PropValueTag.String: {
        if (cur + 4 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated string length for "${key}"` } };
        }
        const len = dv.getUint32(cur, true);
        cur += 4;
        if (cur + len > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated string body for "${key}"` } };
        }
        const str = decodeStrictUtf8(bytes.subarray(cur, cur + len));
        cur += len;
        if (str === null) {
          return { ok: false, error: { code: "INVALID_UTF8", rowIndex, reason: `Invalid UTF-8 in string prop "${key}"` } };
        }
        out[key] = str;
        break;
      }
      case PropValueTag.StringArray: {
        if (cur + 4 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated string array count for "${key}"` } };
        }
        const count = dv.getUint32(cur, true);
        cur += 4;
        if (count > MAX_STRING_ARRAY_ITEMS) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `String array too large (${count}) for "${key}"` } };
        }
        const items: string[] = [];
        for (let j = 0; j < count; j++) {
          if (cur + 4 > bytes.byteLength) {
            return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated string array item len for "${key}"` } };
          }
          const len = dv.getUint32(cur, true);
          cur += 4;
          if (cur + len > bytes.byteLength) {
            return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated string array item body for "${key}"` } };
          }
          const str = decodeStrictUtf8(bytes.subarray(cur, cur + len));
          cur += len;
          if (str === null) {
            return { ok: false, error: { code: "INVALID_UTF8", rowIndex, reason: `Invalid UTF-8 in string array "${key}"[${j}]` } };
          }
          items.push(str);
        }
        out[key] = items;
        break;
      }
      case PropValueTag.Json: {
        if (cur + 4 > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated json length for "${key}"` } };
        }
        const len = dv.getUint32(cur, true);
        cur += 4;
        if (cur + len > bytes.byteLength) {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Truncated json body for "${key}"` } };
        }
        const str = decodeStrictUtf8(bytes.subarray(cur, cur + len));
        cur += len;
        if (str === null) {
          return { ok: false, error: { code: "INVALID_UTF8", rowIndex, reason: `Invalid UTF-8 in json prop "${key}"` } };
        }
        try {
          out[key] = JSON.parse(str, (k, v: unknown) => (k === "__proto__" ? undefined : v));
        } catch {
          return { ok: false, error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Invalid JSON in prop "${key}"` } };
        }
        break;
      }
      default:
        return {
          ok: false,
          error: { code: "INVALID_PROP_PAYLOAD", rowIndex, reason: `Unknown prop value tag ${valTag} for "${key}"` },
        };
    }
  }

  if (cur !== bytes.byteLength) {
    return {
      ok: false,
      error: {
        code: "INVALID_PROP_PAYLOAD",
        rowIndex,
        reason: `Trailing ${bytes.byteLength - cur} bytes in prop payload`,
      },
    };
  }
  return { ok: true, props: out };
}
