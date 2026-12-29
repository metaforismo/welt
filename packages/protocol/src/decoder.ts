import {
  ELEMENT_KIND_MAX,
  ELEMENT_KIND_MIN,
  FLAG_RESET,
  HEADER_SIZE,
  INDEX_APPEND,
  MAX_GEN,
  MAX_PAYLOAD_BYTES,
  MAX_ROWS,
  MAX_SLOTS,
  MAX_STYLE_ID,
  Opcode,
  PROTOCOL_MAGIC,
  PROTOCOL_VERSION,
  REMOVE_FLAG_DESTROY,
  ROW_STRIDE,
  STYLE_ID_CLEAR,
  TEXT_FLAG_SELECTABLE,
  VALID_EVENT_MASK_LO,
  VALID_HEADER_FLAGS,
  VALID_REMOVE_FLAGS,
  VALID_TEXT_FLAGS,
  type ElementKindValue,
  type ProtocolError,
} from "./constants.js";
import { isRootHandle } from "./handles.js";
import { decodeProps, decodeStrictUtf8 } from "./props.js";
import { decodeStyleRecords, type StyleRecord } from "./style.js";

export interface DecodedHeader {
  readonly magic: number;
  readonly version: number;
  readonly commitSeq: number;
  readonly flags: number;
  readonly rowCount: number;
  readonly rowStride: number;
  readonly payloadOffset: number;
  readonly payloadLength: number;
}

export type DecodedOp =
  | { readonly opcode: 1; readonly slot: number; readonly gen: number; readonly kind: ElementKindValue; readonly styleId: number; readonly props: Record<string, unknown> }
  | { readonly opcode: 2; readonly slot: number; readonly gen: number; readonly styleIdAction: number; readonly props: Record<string, unknown> }
  | { readonly opcode: 3; readonly slot: number; readonly gen: number; readonly parentSlot: number; readonly parentGen: number; readonly index: number }
  | { readonly opcode: 4; readonly slot: number; readonly gen: number; readonly destroy: boolean }
  | { readonly opcode: 5; readonly slot: number; readonly gen: number; readonly parentSlot: number; readonly parentGen: number; readonly newIndex: number }
  | { readonly opcode: 6; readonly slot: number; readonly gen: number; readonly selectable: boolean; readonly text: string }
  | { readonly opcode: 7; readonly mode: "table"; readonly styleId: number; readonly records: StyleRecord[] }
  | { readonly opcode: 7; readonly mode: "node"; readonly slot: number; readonly gen: number; readonly baseStyleId: number; readonly patch: boolean; readonly records: StyleRecord[] }
  | { readonly opcode: 8; readonly slot: number; readonly gen: number; readonly eventMaskLo: number; readonly eventMaskHi: number };

export interface DecodedCommit {
  readonly header: DecodedHeader;
  readonly ops: DecodedOp[];
}

export type DecodeResult =
  | { readonly ok: true; readonly commit: DecodedCommit }
  | { readonly ok: false; readonly error: ProtocolError };

function fail(code: ProtocolError["code"], rowIndex: number, reason: string): DecodeResult {
  return { ok: false, error: { code, rowIndex, reason } };
}

/**
 * Stateless structural decoder and per-row format validator.
 * Never throws on arbitrary untrusted byte arrays.
 */
export function decodeCommit(bytes: Uint8Array): DecodeResult {
  if (bytes.byteLength < HEADER_SIZE) {
    return fail("BUFFER_TOO_SHORT", -1, `Buffer length ${bytes.byteLength} < ${HEADER_SIZE}`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== PROTOCOL_MAGIC) {
    return fail("BAD_MAGIC", -1, `Expected magic 0x${PROTOCOL_MAGIC.toString(16)}, got 0x${magic.toString(16)}`);
  }
  const version = dv.getUint32(4, true);
  if (version !== PROTOCOL_VERSION) {
    return fail("UNSUPPORTED_VERSION", -1, `Unsupported protocol version ${version}`);
  }
  const commitSeq = dv.getUint32(8, true);
  const flags = dv.getUint32(12, true);
  const rowCount = dv.getUint32(16, true);
  const rowStride = dv.getUint32(20, true);
  const payloadOffset = dv.getUint32(24, true);
  const payloadLength = dv.getUint32(28, true);

  if (commitSeq === 0) {
    return fail("NON_MONOTONIC_SEQ", -1, "commitSeq must be >= 1");
  }
  if ((flags & ~VALID_HEADER_FLAGS) !== 0) {
    return fail("INVALID_FLAGS", -1, `Unknown header flags 0x${flags.toString(16)}`);
  }
  if (rowStride !== ROW_STRIDE) {
    return fail("INVALID_HEADER", -1, `Expected rowStride ${ROW_STRIDE}, got ${rowStride}`);
  }
  if (rowCount > MAX_ROWS) {
    return fail("INVALID_HEADER", -1, `rowCount ${rowCount} exceeds ${MAX_ROWS}`);
  }
  const expectedPayloadOffset = HEADER_SIZE + rowCount * ROW_STRIDE;
  if (payloadOffset !== expectedPayloadOffset) {
    return fail("INVALID_HEADER", -1, `payloadOffset ${payloadOffset} != expected ${expectedPayloadOffset}`);
  }
  if (payloadLength > MAX_PAYLOAD_BYTES) {
    return fail("INVALID_HEADER", -1, `payloadLength ${payloadLength} exceeds ${MAX_PAYLOAD_BYTES}`);
  }
  if (payloadOffset + payloadLength !== bytes.byteLength) {
    return fail(
      "INVALID_HEADER",
      -1,
      `Buffer length ${bytes.byteLength} != payloadOffset(${payloadOffset}) + payloadLength(${payloadLength})`,
    );
  }

  const ops: DecodedOp[] = [];
  for (let i = 0; i < rowCount; i++) {
    const off = HEADER_SIZE + i * ROW_STRIDE;
    const opcode = dv.getUint32(off, true);
    const targetSlot = dv.getUint32(off + 4, true);
    const targetGen = dv.getUint32(off + 8, true);
    const argA = dv.getUint32(off + 12, true);
    const argB = dv.getUint32(off + 16, true);
    const argC = dv.getUint32(off + 20, true);
    const payloadOff = dv.getUint32(off + 24, true);
    const payloadLen = dv.getUint32(off + 28, true);

    if (payloadLen === 0 && payloadOff !== 0) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", i, `Non-zero payloadOff ${payloadOff} with zero payloadLen`);
    }
    if (payloadOff > payloadLength || payloadLen > payloadLength - payloadOff) {
      return fail("PAYLOAD_OUT_OF_BOUNDS", i, `Payload [${payloadOff}..${payloadOff + payloadLen}] exceeds ${payloadLength}`);
    }
    const payload =
      payloadLen === 0
        ? new Uint8Array(0)
        : bytes.subarray(payloadOffset + payloadOff, payloadOffset + payloadOff + payloadLen);

    switch (opcode) {
      case Opcode.CREATE: {
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid CREATE handle (${targetSlot}:${targetGen})`);
        }
        if (argA < ELEMENT_KIND_MIN || argA > ELEMENT_KIND_MAX) {
          return fail("UNKNOWN_ELEMENT_KIND", i, `Unknown element kind ${argA}`);
        }
        if (argB > MAX_STYLE_ID || argC !== 0) {
          return fail("UNKNOWN_STYLE_ID", i, `Invalid CREATE styleId=${argB} argC=${argC}`);
        }
        const pr = decodeProps(payload, i);
        if (!pr.ok) return pr;
        ops.push({
          opcode: 1,
          slot: targetSlot,
          gen: targetGen,
          kind: argA as ElementKindValue,
          styleId: argB,
          props: pr.props,
        });
        break;
      }
      case Opcode.UPDATE_PROPS: {
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid UPDATE_PROPS handle (${targetSlot}:${targetGen})`);
        }
        if (argA !== 0 || argC !== 0) {
          return fail("INVALID_PROP_PAYLOAD", i, `Invalid UPDATE_PROPS format argA=${argA} argC=${argC}`);
        }
        if (argB !== 0 && argB !== STYLE_ID_CLEAR && argB > MAX_STYLE_ID) {
          return fail("UNKNOWN_STYLE_ID", i, `Invalid styleIdAction ${argB}`);
        }
        const pr = decodeProps(payload, i);
        if (!pr.ok) return pr;
        ops.push({ opcode: 2, slot: targetSlot, gen: targetGen, styleIdAction: argB, props: pr.props });
        break;
      }
      case Opcode.INSERT: {
        if (payloadLen !== 0) {
          return fail("PAYLOAD_OUT_OF_BOUNDS", i, "INSERT must not carry a payload");
        }
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid INSERT child handle (${targetSlot}:${targetGen})`);
        }
        const parentValid =
          isRootHandle(argA, argB) || (argA >= 1 && argA <= MAX_SLOTS && argB >= 1 && argB <= MAX_GEN);
        if (!parentValid) {
          return fail("INVALID_HANDLE", i, `Invalid INSERT parent handle (${argA}:${argB})`);
        }
        ops.push({ opcode: 3, slot: targetSlot, gen: targetGen, parentSlot: argA, parentGen: argB, index: argC });
        break;
      }
      case Opcode.REMOVE: {
        if (payloadLen !== 0) {
          return fail("PAYLOAD_OUT_OF_BOUNDS", i, "REMOVE must not carry a payload");
        }
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid REMOVE handle (${targetSlot}:${targetGen})`);
        }
        if ((argA & ~VALID_REMOVE_FLAGS) !== 0 || argB !== 0 || argC !== 0) {
          return fail("INVALID_FLAGS", i, `Invalid REMOVE flags 0x${argA.toString(16)}`);
        }
        ops.push({ opcode: 4, slot: targetSlot, gen: targetGen, destroy: (argA & REMOVE_FLAG_DESTROY) !== 0 });
        break;
      }
      case Opcode.MOVE: {
        if (payloadLen !== 0) {
          return fail("PAYLOAD_OUT_OF_BOUNDS", i, "MOVE must not carry a payload");
        }
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid MOVE child handle (${targetSlot}:${targetGen})`);
        }
        const parentValid =
          isRootHandle(argA, argB) || (argA >= 1 && argA <= MAX_SLOTS && argB >= 1 && argB <= MAX_GEN);
        if (!parentValid) {
          return fail("INVALID_HANDLE", i, `Invalid MOVE parent handle (${argA}:${argB})`);
        }
        ops.push({ opcode: 5, slot: targetSlot, gen: targetGen, parentSlot: argA, parentGen: argB, newIndex: argC });
        break;
      }
      case Opcode.TEXT: {
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid TEXT handle (${targetSlot}:${targetGen})`);
        }
        if ((argA & ~VALID_TEXT_FLAGS) !== 0 || argB !== 0 || argC !== 0) {
          return fail("INVALID_FLAGS", i, `Invalid TEXT flags 0x${argA.toString(16)}`);
        }
        const text = decodeStrictUtf8(payload);
        if (text === null) {
          return fail("INVALID_UTF8", i, "Invalid UTF-8 in TEXT payload");
        }
        ops.push({
          opcode: 6,
          slot: targetSlot,
          gen: targetGen,
          selectable: (argA & TEXT_FLAG_SELECTABLE) !== 0,
          text,
        });
        break;
      }
      case Opcode.STYLE_TABLE: {
        const sr = decodeStyleRecords(payload, i);
        if (!sr.ok) return sr;
        if (argC !== 0) {
          return fail("INVALID_STYLE_RECORD", i, `Non-zero argC ${argC} on STYLE_TABLE`);
        }
        if (targetSlot === 0 && targetGen === 0) {
          if (argA < 1 || argA > MAX_STYLE_ID || argB !== 0) {
            return fail("UNKNOWN_STYLE_ID", i, `Invalid style table id ${argA}`);
          }
          ops.push({ opcode: 7, mode: "table", styleId: argA, records: sr.records });
        } else {
          if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
            return fail("INVALID_HANDLE", i, `Invalid STYLE_TABLE target handle (${targetSlot}:${targetGen})`);
          }
          if (argA !== 0 && argA !== STYLE_ID_CLEAR && argA > MAX_STYLE_ID) {
            return fail("UNKNOWN_STYLE_ID", i, `Invalid baseStyleId ${argA}`);
          }
          if (argB !== 0 && argB !== 1) {
            return fail("INVALID_FLAGS", i, `Invalid node style mode ${argB}`);
          }
          ops.push({
            opcode: 7,
            mode: "node",
            slot: targetSlot,
            gen: targetGen,
            baseStyleId: argA,
            patch: argB === 1,
            records: sr.records,
          });
        }
        break;
      }
      case Opcode.EVENT_REG: {
        if (payloadLen !== 0) {
          return fail("PAYLOAD_OUT_OF_BOUNDS", i, "EVENT_REG must not carry a payload");
        }
        if (targetSlot < 1 || targetSlot > MAX_SLOTS || targetGen < 1 || targetGen > MAX_GEN) {
          return fail("INVALID_HANDLE", i, `Invalid EVENT_REG handle (${targetSlot}:${targetGen})`);
        }
        if ((argA & ~VALID_EVENT_MASK_LO) !== 0 || argB !== 0 || argC !== 0) {
          return fail("INVALID_EVENT_MASK", i, `Invalid event mask lo=0x${argA.toString(16)} hi=0x${argB.toString(16)}`);
        }
        ops.push({ opcode: 8, slot: targetSlot, gen: targetGen, eventMaskLo: argA, eventMaskHi: argB });
        break;
      }
      default:
        return fail("UNKNOWN_OPCODE", i, `Unknown opcode ${opcode}`);
    }
  }

  return {
    ok: true,
    commit: {
      header: { magic, version, commitSeq, flags, rowCount, rowStride, payloadOffset, payloadLength },
      ops,
    },
  };
}

export interface LiveNode {
  readonly slot: number;
  readonly gen: number;
  readonly kind: ElementKindValue;
  parentSlot: number | null;
  children: number[];
  styleId: number;
  inlineStyles: Map<number, StyleRecord>;
  props: Record<string, unknown>;
  text: string;
  selectable: boolean;
  eventMaskLo: number;
}

export type ApplyResult =
  | { readonly ok: true; readonly commit: DecodedCommit }
  | { readonly ok: false; readonly error: ProtocolError };

interface StagedNode {
  slot: number;
  gen: number;
  kind: ElementKindValue;
  parentSlot: number | null;
  children: number[];
  styleId: number;
}

/**
 * Transactional commit validator and state store.
 * Every commit is validated in full against a staging overlay before any live state changes.
 */
export class ProtocolState {
  lastCommitSeq = 0;
  readonly rootChildren: number[] = [];
  readonly nodes = new Map<number, LiveNode>();
  readonly retiredGen = new Map<number, number>();
  readonly styleTable = new Map<number, StyleRecord[]>();

  applyBuffer(bytes: Uint8Array): ApplyResult {
    const decoded = decodeCommit(bytes);
    if (!decoded.ok) return decoded;
    return this.applyDecoded(decoded.commit);
  }

  applyDecoded(commit: DecodedCommit): ApplyResult {
    const isReset = (commit.header.flags & FLAG_RESET) !== 0;
    if (!isReset && commit.header.commitSeq <= this.lastCommitSeq) {
      return {
        ok: false,
        error: {
          code: "NON_MONOTONIC_SEQ",
          rowIndex: -1,
          reason: `commitSeq ${commit.header.commitSeq} <= lastCommitSeq ${this.lastCommitSeq}`,
        },
      };
    }

    // Build staging overlay (only topology, generations, and style IDs need full validation)
    const stagedRootChildren = isReset ? [] : [...this.rootChildren];
    const stagedNodes = new Map<number, StagedNode>();
    const stagedRetired = isReset ? new Map<number, number>() : new Map(this.retiredGen);
    const stagedStyleIds = isReset ? new Set<number>() : new Set<number>(this.styleTable.keys());

    if (!isReset) {
      for (const [slot, node] of this.nodes) {
        stagedNodes.set(slot, {
          slot: node.slot,
          gen: node.gen,
          kind: node.kind,
          parentSlot: node.parentSlot,
          children: [...node.children],
          styleId: node.styleId,
        });
      }
    }

    const getLive = (slot: number, gen: number): StagedNode | null => {
      const n = stagedNodes.get(slot);
      return n && n.gen === gen ? n : null;
    };

    const getChildrenOf = (parentSlot: number, parentGen: number): number[] | null => {
      if (isRootHandle(parentSlot, parentGen)) return stagedRootChildren;
      const p = getLive(parentSlot, parentGen);
      return p ? p.children : null;
    };

    const wouldCreateCycle = (childSlot: number, parentSlot: number): boolean => {
      let cur: number | null = parentSlot;
      while (cur !== null && cur !== 0) {
        if (cur === childSlot) return true;
        const n = stagedNodes.get(cur);
        cur = n ? n.parentSlot : null;
      }
      return false;
    };

    const destroySubtree = (slot: number): void => {
      const stack = [slot];
      while (stack.length > 0) {
        const curSlot = stack.pop()!;
        const node = stagedNodes.get(curSlot);
        if (!node) continue;
        for (const c of node.children) stack.push(c);
        stagedNodes.delete(curSlot);
        const prev = stagedRetired.get(curSlot) ?? 0;
        if (node.gen > prev) stagedRetired.set(curSlot, node.gen);
      }
    };

    // Phase 1: Validate every row atomically on the staging overlay
    for (let i = 0; i < commit.ops.length; i++) {
      const op = commit.ops[i]!;
      switch (op.opcode) {
        case Opcode.CREATE: {
          if (stagedNodes.has(op.slot)) {
            return { ok: false, error: { code: "SLOT_ALREADY_ALIVE", rowIndex: i, reason: `Slot ${op.slot} is already alive` } };
          }
          const lastGen = stagedRetired.get(op.slot) ?? 0;
          if (op.gen <= lastGen) {
            return { ok: false, error: { code: "NON_MONOTONIC_GEN", rowIndex: i, reason: `Slot ${op.slot} gen ${op.gen} <= retired ${lastGen}` } };
          }
          if (op.styleId !== 0 && !stagedStyleIds.has(op.styleId)) {
            return { ok: false, error: { code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: `Style ID ${op.styleId} not defined` } };
          }
          stagedNodes.set(op.slot, {
            slot: op.slot,
            gen: op.gen,
            kind: op.kind,
            parentSlot: null,
            children: [],
            styleId: op.styleId,
          });
          break;
        }
        case Opcode.UPDATE_PROPS: {
          const n = getLive(op.slot, op.gen);
          if (!n) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale handle (${op.slot}:${op.gen}) on UPDATE_PROPS` } };
          }
          if (op.styleIdAction !== 0 && op.styleIdAction !== STYLE_ID_CLEAR && !stagedStyleIds.has(op.styleIdAction)) {
            return { ok: false, error: { code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: `Style ID ${op.styleIdAction} not defined` } };
          }
          if (op.styleIdAction === STYLE_ID_CLEAR) n.styleId = 0;
          else if (op.styleIdAction !== 0) n.styleId = op.styleIdAction;
          break;
        }
        case Opcode.INSERT: {
          const child = getLive(op.slot, op.gen);
          if (!child) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale child (${op.slot}:${op.gen}) on INSERT` } };
          }
          if (child.parentSlot !== null) {
            return { ok: false, error: { code: "ALREADY_ATTACHED", rowIndex: i, reason: `Child ${op.slot} already attached to parent ${child.parentSlot}` } };
          }
          const parentKids = getChildrenOf(op.parentSlot, op.parentGen);
          if (!parentKids) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale parent (${op.parentSlot}:${op.parentGen}) on INSERT` } };
          }
          if (op.parentSlot !== 0 && wouldCreateCycle(op.slot, op.parentSlot)) {
            return { ok: false, error: { code: "CYCLE_DETECTED", rowIndex: i, reason: `INSERT of ${op.slot} into ${op.parentSlot} creates cycle` } };
          }
          const idx = op.index === INDEX_APPEND ? parentKids.length : op.index;
          if (idx > parentKids.length) {
            return { ok: false, error: { code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: `INSERT index ${idx} > childCount ${parentKids.length}` } };
          }
          parentKids.splice(idx, 0, op.slot);
          child.parentSlot = op.parentSlot;
          break;
        }
        case Opcode.REMOVE: {
          const node = getLive(op.slot, op.gen);
          if (!node) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale handle (${op.slot}:${op.gen}) on REMOVE` } };
          }
          if (node.parentSlot !== null) {
            const pKids = node.parentSlot === 0 ? stagedRootChildren : stagedNodes.get(node.parentSlot)?.children;
            if (pKids) {
              const at = pKids.indexOf(op.slot);
              if (at >= 0) pKids.splice(at, 1);
            }
            node.parentSlot = null;
          }
          if (op.destroy) {
            destroySubtree(op.slot);
          }
          break;
        }
        case Opcode.MOVE: {
          const child = getLive(op.slot, op.gen);
          if (!child) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale child (${op.slot}:${op.gen}) on MOVE` } };
          }
          const newParentKids = getChildrenOf(op.parentSlot, op.parentGen);
          if (!newParentKids) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale parent (${op.parentSlot}:${op.parentGen}) on MOVE` } };
          }
          if (op.parentSlot !== 0 && wouldCreateCycle(op.slot, op.parentSlot)) {
            return { ok: false, error: { code: "CYCLE_DETECTED", rowIndex: i, reason: `MOVE of ${op.slot} into ${op.parentSlot} creates cycle` } };
          }
          if (child.parentSlot !== null) {
            const oldKids = child.parentSlot === 0 ? stagedRootChildren : stagedNodes.get(child.parentSlot)?.children;
            if (oldKids) {
              const at = oldKids.indexOf(op.slot);
              if (at >= 0) oldKids.splice(at, 1);
            }
          }
          const idx = op.newIndex === INDEX_APPEND ? newParentKids.length : op.newIndex;
          if (idx > newParentKids.length) {
            return { ok: false, error: { code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: `MOVE index ${idx} > childCount ${newParentKids.length}` } };
          }
          newParentKids.splice(idx, 0, op.slot);
          child.parentSlot = op.parentSlot;
          break;
        }
        case Opcode.TEXT: {
          if (!getLive(op.slot, op.gen)) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale handle (${op.slot}:${op.gen}) on TEXT` } };
          }
          break;
        }
        case Opcode.STYLE_TABLE: {
          if (op.mode === "table") {
            stagedStyleIds.add(op.styleId);
          } else {
            const n = getLive(op.slot, op.gen);
            if (!n) {
              return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale handle (${op.slot}:${op.gen}) on STYLE_TABLE` } };
            }
            if (op.baseStyleId !== 0 && op.baseStyleId !== STYLE_ID_CLEAR && !stagedStyleIds.has(op.baseStyleId)) {
              return { ok: false, error: { code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: `Base style ID ${op.baseStyleId} not defined` } };
            }
            if (op.baseStyleId === STYLE_ID_CLEAR) n.styleId = 0;
            else if (op.baseStyleId !== 0) n.styleId = op.baseStyleId;
          }
          break;
        }
        case Opcode.EVENT_REG: {
          if (!getLive(op.slot, op.gen)) {
            return { ok: false, error: { code: "STALE_HANDLE", rowIndex: i, reason: `Stale handle (${op.slot}:${op.gen}) on EVENT_REG` } };
          }
          break;
        }
      }
    }

    // Phase 2: All checks passed -> apply atomically to live state
    if (isReset) {
      this.rootChildren.length = 0;
      this.nodes.clear();
      this.retiredGen.clear();
      this.styleTable.clear();
    }
    this.lastCommitSeq = commit.header.commitSeq;

    for (const op of commit.ops) {
      switch (op.opcode) {
        case Opcode.CREATE: {
          const propsCopy: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
          for (const [k, v] of Object.entries(op.props)) {
            if (v !== null) propsCopy[k] = v;
          }
          this.nodes.set(op.slot, {
            slot: op.slot,
            gen: op.gen,
            kind: op.kind,
            parentSlot: null,
            children: [],
            styleId: op.styleId,
            inlineStyles: new Map(),
            props: propsCopy,
            text: "",
            selectable: false,
            eventMaskLo: 0,
          });
          break;
        }
        case Opcode.UPDATE_PROPS: {
          const n = this.nodes.get(op.slot)!;
          if (op.styleIdAction === STYLE_ID_CLEAR) n.styleId = 0;
          else if (op.styleIdAction !== 0) n.styleId = op.styleIdAction;
          for (const [k, v] of Object.entries(op.props)) {
            if (v === null) delete n.props[k];
            else n.props[k] = v;
          }
          break;
        }
        case Opcode.INSERT: {
          const child = this.nodes.get(op.slot)!;
          const pKids = op.parentSlot === 0 ? this.rootChildren : this.nodes.get(op.parentSlot)!.children;
          const idx = op.index === INDEX_APPEND ? pKids.length : op.index;
          pKids.splice(idx, 0, op.slot);
          child.parentSlot = op.parentSlot;
          break;
        }
        case Opcode.REMOVE: {
          const node = this.nodes.get(op.slot)!;
          if (node.parentSlot !== null) {
            const pKids = node.parentSlot === 0 ? this.rootChildren : this.nodes.get(node.parentSlot)?.children;
            if (pKids) {
              const at = pKids.indexOf(op.slot);
              if (at >= 0) pKids.splice(at, 1);
            }
            node.parentSlot = null;
          }
          if (op.destroy) {
            const stack = [op.slot];
            while (stack.length > 0) {
              const cur = stack.pop()!;
              const target = this.nodes.get(cur);
              if (!target) continue;
              for (const c of target.children) stack.push(c);
              this.nodes.delete(cur);
              const prev = this.retiredGen.get(cur) ?? 0;
              if (target.gen > prev) this.retiredGen.set(cur, target.gen);
            }
          }
          break;
        }
        case Opcode.MOVE: {
          const child = this.nodes.get(op.slot)!;
          if (child.parentSlot !== null) {
            const oldKids = child.parentSlot === 0 ? this.rootChildren : this.nodes.get(child.parentSlot)?.children;
            if (oldKids) {
              const at = oldKids.indexOf(op.slot);
              if (at >= 0) oldKids.splice(at, 1);
            }
          }
          const newKids = op.parentSlot === 0 ? this.rootChildren : this.nodes.get(op.parentSlot)!.children;
          const idx = op.newIndex === INDEX_APPEND ? newKids.length : op.newIndex;
          newKids.splice(idx, 0, op.slot);
          child.parentSlot = op.parentSlot;
          break;
        }
        case Opcode.TEXT: {
          const n = this.nodes.get(op.slot)!;
          n.text = op.text;
          n.selectable = op.selectable;
          break;
        }
        case Opcode.STYLE_TABLE: {
          if (op.mode === "table") {
            this.styleTable.set(op.styleId, [...op.records]);
          } else {
            const n = this.nodes.get(op.slot)!;
            if (op.baseStyleId === STYLE_ID_CLEAR) n.styleId = 0;
            else if (op.baseStyleId !== 0) n.styleId = op.baseStyleId;
            if (!op.patch) n.inlineStyles.clear();
            for (const r of op.records) {
              n.inlineStyles.set(r.propId, r);
            }
          }
          break;
        }
        case Opcode.EVENT_REG: {
          const n = this.nodes.get(op.slot)!;
          n.eventMaskLo = op.eventMaskLo;
          break;
        }
      }
    }

    return { ok: true, commit };
  }
}
