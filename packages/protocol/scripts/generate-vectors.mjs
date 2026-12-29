import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CommitBuilder,
  ElementKind,
  EventBit,
  INDEX_APPEND,
  PROTOCOL_MAGIC,
  PROTOCOL_VERSION,
  ProtocolState,
  ROOT_HANDLE,
  STYLE_ID_CLEAR,
  StylePropId,
  StyleValueTag,
  packRgba32,
} from "../dist/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(__dirname, "../vectors/vectors.json");

function toBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

function makeMutated(bytes, mutate) {
  const copy = new Uint8Array(bytes);
  mutate(copy, new DataView(copy.buffer));
  return copy;
}

const vectors = [];

// 1. Valid sequence: initial commit with style table, view, nested selectable text, props, events
{
  const b = new CommitBuilder(1);
  b.defineStyleTable(1, [
    { propId: StylePropId.display, tag: StyleValueTag.Enum, value: 1 },
    { propId: StylePropId.flexDirection, tag: StyleValueTag.Enum, value: 2 },
    { propId: StylePropId.paddingTop, tag: StyleValueTag.Px, value: 16 },
    { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(255, 255, 255, 255) },
  ]);
  b.create({ slot: 1, gen: 1 }, ElementKind.View, {
    styleId: 1,
    props: { testID: "root-view", enabled: true, count: 42, ratio: 1.5, tags: ["a", "b"], meta: { __json: { k: 1 } } },
  });
  b.create({ slot: 2, gen: 1 }, ElementKind.Text);
  b.setText({ slot: 2, gen: 1 }, "Hello Welt 🌍 مرحبا", true);
  b.setNodeStyle(
    { slot: 2, gen: 1 },
    [{ propId: StylePropId.fontSize, tag: StyleValueTag.Px, value: 17 }],
    { baseStyleId: 0, patch: false },
  );
  b.registerEvents({ slot: 1, gen: 1 }, EventBit.press | EventBit.layout);
  b.insert({ slot: 1, gen: 1 }, ROOT_HANDLE, INDEX_APPEND);
  b.insert({ slot: 2, gen: 1 }, { slot: 1, gen: 1 }, 0);
  const bytes = b.finish();
  vectors.push({
    name: "valid_initial_tree",
    sequence: "main",
    bytesBase64: toBase64(bytes),
    expectOk: true,
    expectedRootChildren: [1],
    expectedNodeCount: 2,
    expectedTextSlot2: "Hello Welt 🌍 مرحبا",
    expectedSelectableSlot2: true,
  });
}

// 2. Valid second commit in same sequence: update props, add child, move child, detach+destroy+reuse slot with gen 2
{
  const b = new CommitBuilder(2);
  b.create({ slot: 3, gen: 1 }, ElementKind.Button, { props: { title: "Save", disabled: false } });
  b.insert({ slot: 3, gen: 1 }, { slot: 1, gen: 1 }, 0); // before slot 2 -> [3, 2]
  b.move({ slot: 3, gen: 1 }, { slot: 1, gen: 1 }, 1); // after slot 2 -> [2, 3]
  b.updateProps({ slot: 1, gen: 1 }, { count: 99, enabled: null }, STYLE_ID_CLEAR);
  b.remove({ slot: 3, gen: 1 }, true); // retire 3:1
  b.create({ slot: 3, gen: 2 }, ElementKind.Switch, { props: { value: true } }); // reuse slot 3 with gen 2
  b.insert({ slot: 3, gen: 2 }, { slot: 1, gen: 1 }, INDEX_APPEND);
  const bytes = b.finish();
  vectors.push({
    name: "valid_update_move_retire_reuse",
    sequence: "main",
    bytesBase64: toBase64(bytes),
    expectOk: true,
    expectedRootChildren: [1],
    expectedNodeCount: 3,
    expectedSlot1Children: [2, 3],
  });
}

// 3. Invalid commit on same sequence: stale generation (3:1 instead of 3:2) after valid op -> atomic rollback!
{
  const b = new CommitBuilder(3);
  b.create({ slot: 4, gen: 1 }, ElementKind.View);
  b.insert({ slot: 4, gen: 1 }, ROOT_HANDLE);
  b.setText({ slot: 3, gen: 1 }, "stale"); // 3:1 was retired!
  const bytes = b.finish();
  vectors.push({
    name: "invalid_stale_handle_atomic_rollback",
    sequence: "main",
    bytesBase64: toBase64(bytes),
    expectOk: false,
    expectedErrorCode: "STALE_HANDLE",
    expectedRowIndex: 2,
    expectedNodeCountAfter: 3, // slot 4 must NOT exist
  });
}

// 4. Valid empty commit with FLAG_RESET
{
  const b = new CommitBuilder(1).setReset();
  const bytes = b.finish();
  vectors.push({
    name: "valid_reset_empty",
    sequence: "main",
    bytesBase64: toBase64(bytes),
    expectOk: true,
    expectedRootChildren: [],
    expectedNodeCount: 0,
  });
}

// Standalone invalid vectors (each run on a fresh ProtocolState)
const baseValid = (() => {
  const b = new CommitBuilder(1);
  b.create({ slot: 1, gen: 1 }, ElementKind.View);
  b.insert({ slot: 1, gen: 1 }, ROOT_HANDLE);
  return b.finish();
})();

vectors.push({
  name: "invalid_buffer_too_short",
  sequence: "fresh",
  bytesBase64: toBase64(new Uint8Array(12)),
  expectOk: false,
  expectedErrorCode: "BUFFER_TOO_SHORT",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_bad_magic",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(0, 0xdeadbeef, true))),
  expectOk: false,
  expectedErrorCode: "BAD_MAGIC",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_unsupported_version",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(4, 99, true))),
  expectOk: false,
  expectedErrorCode: "UNSUPPORTED_VERSION",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_zero_seq",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(8, 0, true))),
  expectOk: false,
  expectedErrorCode: "NON_MONOTONIC_SEQ",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_header_flags",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(12, 0x10, true))),
  expectOk: false,
  expectedErrorCode: "INVALID_FLAGS",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_trailing_bytes",
  sequence: "fresh",
  bytesBase64: toBase64(new Uint8Array([...baseValid, 0x00, 0x01])),
  expectOk: false,
  expectedErrorCode: "INVALID_HEADER",
  expectedRowIndex: -1,
});

vectors.push({
  name: "invalid_unknown_opcode",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(32, 99, true))),
  expectOk: false,
  expectedErrorCode: "UNKNOWN_OPCODE",
  expectedRowIndex: 0,
});

vectors.push({
  name: "invalid_payload_oob",
  sequence: "fresh",
  bytesBase64: toBase64(makeMutated(baseValid, (_b, dv) => dv.setUint32(32 + 28, 999, true))),
  expectOk: false,
  expectedErrorCode: "PAYLOAD_OUT_OF_BOUNDS",
  expectedRowIndex: 0,
});

vectors.push({
  name: "invalid_utf8_in_text",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.Text);
      b.setText({ slot: 1, gen: 1 }, "abcd");
      const raw = b.finish();
      // Overwrite payload bytes with invalid UTF-8 continuation bytes
      raw[raw.byteLength - 4] = 0xff;
      raw[raw.byteLength - 3] = 0xfe;
      return raw;
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "INVALID_UTF8",
  expectedRowIndex: 1,
});

vectors.push({
  name: "invalid_nan_in_style",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.defineStyleTable(1, [{ propId: StylePropId.width, tag: StyleValueTag.Px, value: 10 }]);
      const raw = b.finish();
      const dv = new DataView(raw.buffer);
      dv.setFloat32(raw.byteLength - 4, Number.NaN, true);
      return raw;
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "INVALID_STYLE_RECORD",
  expectedRowIndex: 0,
});

vectors.push({
  name: "invalid_cycle_insert",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.View);
      b.create({ slot: 2, gen: 1 }, ElementKind.View);
      b.insert({ slot: 2, gen: 1 }, { slot: 1, gen: 1 });
      b.insert({ slot: 1, gen: 1 }, { slot: 2, gen: 1 }); // cycle!
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "CYCLE_DETECTED",
  expectedRowIndex: 3,
});

vectors.push({
  name: "invalid_double_create",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.View);
      b.create({ slot: 1, gen: 2 }, ElementKind.View); // slot 1 already alive!
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "SLOT_ALREADY_ALIVE",
  expectedRowIndex: 1,
});

vectors.push({
  name: "invalid_non_monotonic_gen",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 2 }, ElementKind.View);
      b.remove({ slot: 1, gen: 2 }, true);
      b.create({ slot: 1, gen: 2 }, ElementKind.View); // gen not > 2!
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "NON_MONOTONIC_GEN",
  expectedRowIndex: 2,
});

vectors.push({
  name: "invalid_index_oob",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.View);
      b.insert({ slot: 1, gen: 1 }, ROOT_HANDLE, 5); // root has 0 children
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "INDEX_OUT_OF_BOUNDS",
  expectedRowIndex: 1,
});

vectors.push({
  name: "invalid_unknown_style_id",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.View, { styleId: 77 });
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "UNKNOWN_STYLE_ID",
  expectedRowIndex: 0,
});

vectors.push({
  name: "invalid_event_mask",
  sequence: "fresh",
  bytesBase64: toBase64(
    (() => {
      const b = new CommitBuilder(1);
      b.create({ slot: 1, gen: 1 }, ElementKind.View);
      b.registerEvents({ slot: 1, gen: 1 }, 0x8000_0000);
      return b.finish();
    })(),
  ),
  expectOk: false,
  expectedErrorCode: "INVALID_EVENT_MASK",
  expectedRowIndex: 1,
});

// Self-verify all vectors before writing!
const mainState = new ProtocolState();
for (const v of vectors) {
  const bytes = Uint8Array.from(Buffer.from(v.bytesBase64, "base64"));
  const state = v.sequence === "main" ? mainState : new ProtocolState();
  const res = state.applyBuffer(bytes);
  if (v.expectOk && !res.ok) {
    throw new Error(`Vector ${v.name} unexpectedly failed: ${JSON.stringify(res.error)}`);
  }
  if (!v.expectOk) {
    if (res.ok) throw new Error(`Vector ${v.name} unexpectedly succeeded`);
    if (res.error.code !== v.expectedErrorCode || res.error.rowIndex !== v.expectedRowIndex) {
      throw new Error(`Vector ${v.name} error mismatch: got ${JSON.stringify(res.error)}`);
    }
  }
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(
  outPath,
  JSON.stringify(
    {
      magic: PROTOCOL_MAGIC,
      version: PROTOCOL_VERSION,
      vectors,
    },
    null,
    2,
  ) + "\n",
);
console.log(`Generated ${vectors.length} shared protocol test vectors at ${outPath}`);
