import type { WireStyleRecord } from "./wire.js";

export interface LayoutRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LayoutSize {
  readonly width: number;
  readonly height: number;
}

export type LeafMeasureCallback = (
  nodeTag: number,
  maxWidth: number,
  widthMode: number,
  maxHeight: number,
  heightMode: number,
) => LayoutSize;

interface LayoutWasmExports {
  memory: WebAssembly.Memory;
  welt_alloc(len: number): number;
  welt_free(ptr: number, len: number): void;
  welt_style_byte_size(): number;
  welt_write_default_style(outPtr: number): void;
  welt_layout_tree_new(): number;
  welt_layout_tree_free(treePtr: number): void;
  welt_layout_tree_clear(treePtr: number): void;
  welt_layout_add_node(treePtr: number, tag: bigint, stylePtr: number, hasMeasure: number): number;
  welt_layout_set_children(treePtr: number, parentId: number, childrenPtr: number, count: number): number;
  welt_layout_compute_wasm(treePtr: number, rootId: number, availW: number, availH: number): number;
  welt_layout_read_rect(treePtr: number, nodeId: number, outPtr: number): void;
  welt_layout_read_abs_rect(treePtr: number, nodeId: number, outPtr: number): void;
  welt_layout_read_content_size(treePtr: number, nodeId: number, outPtr: number): void;
}

/**
 * Loads the compiled Rust CSS Flexbox layout engine (`crates/layout/dist/welt_layout.wasm`)
 * so the simulator runs the exact same layout engine that the iOS host links as a C library.
 */
export class WasmLayoutEngine {
  private readonly ex: LayoutWasmExports;
  private readonly treePtr: number;
  private readonly stylePtr: number;
  private readonly rectPtr: number;
  private childBufPtr: number;
  private childBufCap: number;
  private activeMeasure: LeafMeasureCallback | null = null;
  private destroyed = false;

  private constructor(ex: LayoutWasmExports, setCallback: (cb: LeafMeasureCallback | null) => void) {
    this.ex = ex;
    this.treePtr = ex.welt_layout_tree_new();
    this.stylePtr = ex.welt_alloc(212);
    this.rectPtr = ex.welt_alloc(16);
    this.childBufCap = 256;
    this.childBufPtr = ex.welt_alloc(this.childBufCap * 4);
    this.setExternalMeasure = setCallback;
  }

  private readonly setExternalMeasure: (cb: LeafMeasureCallback | null) => void;

  static async create(wasmBytes: Uint8Array): Promise<WasmLayoutEngine> {
    let callback: LeafMeasureCallback | null = null;
    let memRef: WebAssembly.Memory | null = null;

    const { instance } = await WebAssembly.instantiate(wasmBytes, {
      env: {
        welt_measure_leaf(
          tagLo: number,
          tagHi: number,
          maxW: number,
          wMode: number,
          maxH: number,
          hMode: number,
          outPtr: number,
        ): void {
          const out = new Float32Array(memRef!.buffer, outPtr, 2);
          if (!callback) {
            out[0] = 0;
            out[1] = 0;
            return;
          }
          const tag = (tagHi >>> 0) * 4_294_967_296 + (tagLo >>> 0);
          const sz = callback(tag, maxW, wMode, maxH, hMode);
          out[0] = Number.isFinite(sz.width) && sz.width > 0 ? sz.width : 0;
          out[1] = Number.isFinite(sz.height) && sz.height > 0 ? sz.height : 0;
        },
      },
    });

    const ex = instance.exports as unknown as LayoutWasmExports;
    memRef = ex.memory;
    if (ex.welt_style_byte_size() !== 212) {
      throw new Error(`WeltStyle byte size mismatch: expected 212, got ${ex.welt_style_byte_size()}`);
    }
    return new WasmLayoutEngine(ex, (cb) => {
      callback = cb;
    });
  }

  clear(): void {
    this.ex.welt_layout_tree_clear(this.treePtr);
  }

  addNode(
    tag: number,
    records: ReadonlyMap<number, WireStyleRecord>,
    hasMeasure: boolean,
    defaultDirection = 0,
    isColumnDefault = true,
  ): number {
    this.ex.welt_write_default_style(this.stylePtr);
    const dv = new DataView(this.ex.memory.buffer, this.stylePtr, 212);
    dv.setUint8(2, isColumnDefault ? 2 : 0); // flexDirection
    dv.setUint8(10, defaultDirection);

    const writeDim = (off: number, r: WireStyleRecord): void => {
      if (r.tag === 1 || r.tag === 2) {
        dv.setUint8(off, r.tag);
        dv.setFloat32(off + 4, r.value, true);
      } else {
        dv.setUint8(off, 0);
        dv.setFloat32(off + 4, 0, true);
      }
    };

    for (const [propId, r] of records) {
      switch (propId) {
        case 1: dv.setUint8(0, r.value & 0xff); break;
        case 2: dv.setUint8(1, r.value & 0xff); break;
        case 3: dv.setUint8(2, r.value & 0xff); break;
        case 4: dv.setUint8(3, r.value & 0xff); break;
        case 5: dv.setUint8(4, r.value & 0xff); break;
        case 6: dv.setUint8(5, r.value & 0xff); break;
        case 7: dv.setUint8(6, r.value & 0xff); break;
        case 8: dv.setUint8(7, r.value & 0xff); break;
        case 9: dv.setFloat32(16, r.value, true); break;
        case 10: dv.setFloat32(20, r.value, true); break;
        case 11: writeDim(24, r); break;
        case 12: writeDim(32, r); break;
        case 13: writeDim(40, r); break;
        case 14: writeDim(48, r); break;
        case 15: writeDim(56, r); break;
        case 16: writeDim(64, r); break;
        case 17: writeDim(72, r); break;
        case 18: dv.setFloat32(80, r.value, true); break;
        case 19: writeDim(84, r); break;
        case 20: writeDim(92, r); break;
        case 21: writeDim(100, r); break;
        case 22: writeDim(108, r); break;
        case 23: writeDim(116, r); break;
        case 24: writeDim(124, r); break;
        case 25: writeDim(132, r); break;
        case 26: writeDim(140, r); break;
        case 27: dv.setFloat32(148, r.value, true); break;
        case 28: dv.setFloat32(152, r.value, true); break;
        case 29: dv.setFloat32(156, r.value, true); break;
        case 30: dv.setFloat32(160, r.value, true); break;
        case 31: writeDim(164, r); break;
        case 32: writeDim(172, r); break;
        case 33: writeDim(180, r); break;
        case 34: writeDim(188, r); break;
        case 35: writeDim(196, r); break;
        case 36: writeDim(204, r); break;
        case 37: dv.setUint8(9, r.value & 0xff); break;
        case 38: dv.setUint8(10, r.value & 0xff); break;
        case 39: dv.setUint8(8, r.value & 0xff); break;
        case 40: dv.setInt32(12, r.value | 0, true); break;
        default: break;
      }
    }

    return this.ex.welt_layout_add_node(this.treePtr, BigInt(tag), this.stylePtr, hasMeasure ? 1 : 0);
  }

  setChildren(parentId: number, children: readonly number[]): void {
    if (children.length === 0) {
      this.ex.welt_layout_set_children(this.treePtr, parentId, 0, 0);
      return;
    }
    if (children.length > this.childBufCap) {
      this.ex.welt_free(this.childBufPtr, this.childBufCap * 4);
      this.childBufCap = Math.max(children.length, this.childBufCap * 2);
      this.childBufPtr = this.ex.welt_alloc(this.childBufCap * 4);
    }
    const view = new Uint32Array(this.ex.memory.buffer, this.childBufPtr, children.length);
    for (let i = 0; i < children.length; i++) {
      view[i] = children[i]!;
    }
    this.ex.welt_layout_set_children(this.treePtr, parentId, this.childBufPtr, children.length);
  }

  compute(rootId: number, availWidth: number, availHeight: number, measure: LeafMeasureCallback): boolean {
    this.activeMeasure = measure;
    this.setExternalMeasure(measure);
    try {
      return this.ex.welt_layout_compute_wasm(this.treePtr, rootId, availWidth, availHeight) === 0;
    } finally {
      this.activeMeasure = null;
      this.setExternalMeasure(null);
    }
  }

  getRect(nodeId: number): LayoutRect {
    this.ex.welt_layout_read_rect(this.treePtr, nodeId, this.rectPtr);
    const f = new Float32Array(this.ex.memory.buffer, this.rectPtr, 4);
    return { x: f[0]!, y: f[1]!, width: f[2]!, height: f[3]! };
  }

  getAbsRect(nodeId: number): LayoutRect {
    this.ex.welt_layout_read_abs_rect(this.treePtr, nodeId, this.rectPtr);
    const f = new Float32Array(this.ex.memory.buffer, this.rectPtr, 4);
    return { x: f[0]!, y: f[1]!, width: f[2]!, height: f[3]! };
  }

  getContentSize(nodeId: number): LayoutSize {
    this.ex.welt_layout_read_content_size(this.treePtr, nodeId, this.rectPtr);
    const f = new Float32Array(this.ex.memory.buffer, this.rectPtr, 2);
    return { width: f[0]!, height: f[1]! };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ex.welt_free(this.stylePtr, 212);
    this.ex.welt_free(this.rectPtr, 16);
    this.ex.welt_free(this.childBufPtr, this.childBufCap * 4);
    this.ex.welt_layout_tree_free(this.treePtr);
  }
}
