import {
  FLAG_RESET,
  HEADER_SIZE,
  INDEX_APPEND,
  MAX_PAYLOAD_BYTES,
  MAX_ROWS,
  Opcode,
  PROTOCOL_MAGIC,
  PROTOCOL_VERSION,
  REMOVE_FLAG_DESTROY,
  ROW_STRIDE,
  TEXT_FLAG_SELECTABLE,
  type ElementKindValue,
  type OpcodeValue,
} from "./constants.js";
import type { Handle } from "./handles.js";
import { encodeProps, type PropMap } from "./props.js";
import { encodeStyleRecords, type StyleRecord } from "./style.js";

const textEncoder = new TextEncoder();

interface PendingRow {
  opcode: OpcodeValue;
  targetSlot: number;
  targetGen: number;
  argA: number;
  argB: number;
  argC: number;
  payloadOff: number;
  payloadLen: number;
}

/**
 * Encodes one atomic React commit into a single binary buffer:
 * [Header (32B)] [Rows (N x 32B)] [Payload Area].
 */
export class CommitBuilder {
  private readonly rows: PendingRow[] = [];
  private readonly payloadChunks: Uint8Array[] = [];
  private payloadLength = 0;
  private flags = 0;

  constructor(private readonly commitSeq: number) {}

  setReset(): this {
    this.flags |= FLAG_RESET;
    return this;
  }

  get rowCount(): number {
    return this.rows.length;
  }

  private pushPayload(bytes: Uint8Array): { off: number; len: number } {
    if (bytes.byteLength === 0) return { off: 0, len: 0 };
    const off = this.payloadLength;
    this.payloadChunks.push(bytes);
    this.payloadLength += bytes.byteLength;
    if (this.payloadLength > MAX_PAYLOAD_BYTES) {
      throw new Error(`Commit payload exceeds ${MAX_PAYLOAD_BYTES} bytes`);
    }
    return { off, len: bytes.byteLength };
  }

  private pushRow(
    opcode: OpcodeValue,
    targetSlot: number,
    targetGen: number,
    argA: number,
    argB: number,
    argC: number,
    payload: Uint8Array = new Uint8Array(0),
  ): this {
    if (this.rows.length >= MAX_ROWS) {
      throw new Error(`Commit row count exceeds ${MAX_ROWS}`);
    }
    const { off, len } = this.pushPayload(payload);
    this.rows.push({
      opcode,
      targetSlot: targetSlot >>> 0,
      targetGen: targetGen >>> 0,
      argA: argA >>> 0,
      argB: argB >>> 0,
      argC: argC >>> 0,
      payloadOff: off >>> 0,
      payloadLen: len >>> 0,
    });
    return this;
  }

  create(handle: Handle, kind: ElementKindValue, options?: { styleId?: number; props?: PropMap }): this {
    const payload = options?.props ? encodeProps(options.props) : new Uint8Array(0);
    return this.pushRow(Opcode.CREATE, handle.slot, handle.gen, kind, options?.styleId ?? 0, 0, payload);
  }

  updateProps(handle: Handle, props?: PropMap, styleIdAction = 0): this {
    const payload = props ? encodeProps(props) : new Uint8Array(0);
    return this.pushRow(Opcode.UPDATE_PROPS, handle.slot, handle.gen, 0, styleIdAction, 0, payload);
  }

  insert(child: Handle, parent: Handle, index: number = INDEX_APPEND): this {
    return this.pushRow(Opcode.INSERT, child.slot, child.gen, parent.slot, parent.gen, index);
  }

  remove(handle: Handle, destroy = true): this {
    return this.pushRow(Opcode.REMOVE, handle.slot, handle.gen, destroy ? REMOVE_FLAG_DESTROY : 0, 0, 0);
  }

  move(child: Handle, newParent: Handle, newIndex: number = INDEX_APPEND): this {
    return this.pushRow(Opcode.MOVE, child.slot, child.gen, newParent.slot, newParent.gen, newIndex);
  }

  setText(handle: Handle, text: string, selectable = false): this {
    const payload = textEncoder.encode(text);
    return this.pushRow(Opcode.TEXT, handle.slot, handle.gen, selectable ? TEXT_FLAG_SELECTABLE : 0, 0, 0, payload);
  }

  defineStyleTable(styleId: number, records: readonly StyleRecord[]): this {
    const payload = encodeStyleRecords(records);
    return this.pushRow(Opcode.STYLE_TABLE, 0, 0, styleId, 0, 0, payload);
  }

  setNodeStyle(
    handle: Handle,
    records: readonly StyleRecord[],
    options?: { baseStyleId?: number; patch?: boolean },
  ): this {
    const payload = encodeStyleRecords(records);
    return this.pushRow(
      Opcode.STYLE_TABLE,
      handle.slot,
      handle.gen,
      options?.baseStyleId ?? 0,
      options?.patch ? 1 : 0,
      0,
      payload,
    );
  }

  registerEvents(handle: Handle, eventMaskLo: number, eventMaskHi = 0): this {
    return this.pushRow(Opcode.EVENT_REG, handle.slot, handle.gen, eventMaskLo, eventMaskHi, 0);
  }

  finish(): Uint8Array {
    const payloadOffset = HEADER_SIZE + this.rows.length * ROW_STRIDE;
    const totalLength = payloadOffset + this.payloadLength;
    const out = new Uint8Array(totalLength);
    const dv = new DataView(out.buffer);

    // Header (32 bytes)
    dv.setUint32(0, PROTOCOL_MAGIC, true);
    dv.setUint32(4, PROTOCOL_VERSION, true);
    dv.setUint32(8, this.commitSeq >>> 0, true);
    dv.setUint32(12, this.flags >>> 0, true);
    dv.setUint32(16, this.rows.length >>> 0, true);
    dv.setUint32(20, ROW_STRIDE, true);
    dv.setUint32(24, payloadOffset >>> 0, true);
    dv.setUint32(28, this.payloadLength >>> 0, true);

    // Fixed-width rows (32 bytes each)
    for (let i = 0; i < this.rows.length; i++) {
      const r = this.rows[i]!;
      const off = HEADER_SIZE + i * ROW_STRIDE;
      dv.setUint32(off, r.opcode, true);
      dv.setUint32(off + 4, r.targetSlot, true);
      dv.setUint32(off + 8, r.targetGen, true);
      dv.setUint32(off + 12, r.argA, true);
      dv.setUint32(off + 16, r.argB, true);
      dv.setUint32(off + 20, r.argC, true);
      dv.setUint32(off + 24, r.payloadOff, true);
      dv.setUint32(off + 28, r.payloadLen, true);
    }

    // Payload area
    let cur = payloadOffset;
    for (const chunk of this.payloadChunks) {
      out.set(chunk, cur);
      cur += chunk.byteLength;
    }
    return out;
  }
}
