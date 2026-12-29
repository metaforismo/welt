import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CommitBuilder,
  ElementKind,
  EventBit,
  HandleAllocator,
  MAX_GEN,
  ProtocolState,
  ROOT_HANDLE,
  StylePropId,
  StyleValueTag,
  decodeCommit,
  packHandle,
  packRgba32,
  unpackHandle,
} from "../dist/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const vectorsPath = resolve(__dirname, "../vectors/vectors.json");

describe("welt commit protocol", () => {
  it("packs and unpacks generational handles within 53-bit JS safe integer range", () => {
    const samples = [
      { slot: 0, gen: 0 },
      { slot: 1, gen: 1 },
      { slot: 1_048_576, gen: MAX_GEN },
      { slot: 42_000, gen: 123_456 },
    ];
    for (const h of samples) {
      const packed = packHandle(h.slot, h.gen);
      assert.equal(Number.isSafeInteger(packed), true);
      assert.deepEqual(unpackHandle(packed), h);
    }
  });

  it("allocates, reuses with incremented generation, and rejects double-retire", () => {
    const alloc = new HandleAllocator();
    const h1 = alloc.alloc();
    assert.deepEqual(h1, { slot: 1, gen: 1 });
    assert.equal(alloc.isAlive(h1), true);
    assert.equal(alloc.retire(h1), true);
    assert.equal(alloc.retire(h1), false);
    assert.equal(alloc.isAlive(h1), false);
    const h2 = alloc.alloc();
    assert.deepEqual(h2, { slot: 1, gen: 2 });
    assert.equal(alloc.isAlive(h1), false);
    assert.equal(alloc.isAlive(h2), true);
  });

  it("passes all shared cross-language test vectors", () => {
    const doc = JSON.parse(readFileSync(vectorsPath, "utf8"));
    const mainState = new ProtocolState();
    let count = 0;

    for (const v of doc.vectors) {
      const bytes = Uint8Array.from(Buffer.from(v.bytesBase64, "base64"));
      const state = v.sequence === "main" ? mainState : new ProtocolState();
      const res = state.applyBuffer(bytes);
      count++;

      if (v.expectOk) {
        assert.equal(res.ok, true, `vector ${v.name} should succeed, got ${JSON.stringify(res)}`);
        if (v.expectedRootChildren) {
          assert.deepEqual(state.rootChildren, v.expectedRootChildren, v.name);
        }
        if (v.expectedNodeCount !== undefined) {
          assert.equal(state.nodes.size, v.expectedNodeCount, v.name);
        }
        if (v.expectedTextSlot2 !== undefined) {
          assert.equal(state.nodes.get(2)?.text, v.expectedTextSlot2, v.name);
        }
        if (v.expectedSelectableSlot2 !== undefined) {
          assert.equal(state.nodes.get(2)?.selectable, v.expectedSelectableSlot2, v.name);
        }
        if (v.expectedSlot1Children !== undefined) {
          assert.deepEqual(state.nodes.get(1)?.children, v.expectedSlot1Children, v.name);
        }
      } else {
        assert.equal(res.ok, false, `vector ${v.name} should fail`);
        assert.equal(res.error.code, v.expectedErrorCode, v.name);
        assert.equal(res.error.rowIndex, v.expectedRowIndex, v.name);
        if (v.expectedNodeCountAfter !== undefined) {
          assert.equal(state.nodes.size, v.expectedNodeCountAfter, v.name);
        }
      }
    }
    assert.ok(count >= 18);
  });

  it("enforces non-monotonic commitSeq refusal without modifying live state", () => {
    const state = new ProtocolState();
    const c1 = new CommitBuilder(5).create({ slot: 1, gen: 1 }, ElementKind.View).insert({ slot: 1, gen: 1 }, ROOT_HANDLE).finish();
    assert.equal(state.applyBuffer(c1).ok, true);

    const c2 = new CommitBuilder(5).create({ slot: 2, gen: 1 }, ElementKind.View).finish();
    const r2 = state.applyBuffer(c2);
    assert.equal(r2.ok, false);
    assert.equal(r2.error.code, "NON_MONOTONIC_SEQ");
    assert.equal(state.nodes.size, 1);
  });

  it("survives 5,000 fuzzed random and mutated commit buffers without throwing or corrupting state", () => {
    // Seeded xorshift32 PRNG for deterministic fuzzing
    let seed = 0x574c5443;
    const nextU32 = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed >>> 0;
    };

    const seedState = new ProtocolState();
    const validBuf = new CommitBuilder(1)
      .defineStyleTable(1, [
        { propId: StylePropId.width, tag: StyleValueTag.Px, value: 120 },
        { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(10, 20, 30, 255) },
      ])
      .create({ slot: 1, gen: 1 }, ElementKind.View, { styleId: 1, props: { title: "root", active: true } })
      .create({ slot: 2, gen: 1 }, ElementKind.Text)
      .setText({ slot: 2, gen: 1 }, "hello")
      .registerEvents({ slot: 1, gen: 1 }, EventBit.press)
      .insert({ slot: 1, gen: 1 }, ROOT_HANDLE)
      .insert({ slot: 2, gen: 1 }, { slot: 1, gen: 1 })
      .finish();

    assert.equal(seedState.applyBuffer(validBuf).ok, true);
    const snapshotRoot = [...seedState.rootChildren];
    const snapshotCount = seedState.nodes.size;

    let rejected = 0;
    for (let i = 0; i < 5_000; i++) {
      let buf;
      if (i % 2 === 0) {
        // Pure random bytes (0..256 bytes)
        const len = nextU32() % 257;
        buf = new Uint8Array(len);
        for (let j = 0; j < len; j++) buf[j] = nextU32() & 0xff;
      } else {
        // Mutated copy of a valid buffer (flip 1..4 bytes or truncate/extend)
        const mode = nextU32() % 4;
        if (mode === 0 && validBuf.byteLength > 1) {
          buf = validBuf.slice(0, nextU32() % validBuf.byteLength);
        } else if (mode === 1) {
          buf = new Uint8Array(validBuf.byteLength + 1 + (nextU32() % 16));
          buf.set(validBuf);
        } else {
          buf = new Uint8Array(validBuf);
          const flips = 1 + (nextU32() % 4);
          for (let f = 0; f < flips; f++) {
            const idx = nextU32() % buf.byteLength;
            buf[idx] ^= 1 << (nextU32() % 8);
          }
        }
      }

      // Neither decodeCommit nor applyBuffer may ever throw
      const dec = decodeCommit(buf);
      if (!dec.ok) {
        assert.ok(typeof dec.error.code === "string" && dec.error.reason.length > 0);
      }

      const fresh = new ProtocolState();
      const apply = fresh.applyBuffer(buf);
      if (!apply.ok) {
        rejected++;
        assert.equal(fresh.nodes.size, 0, "failed commit must leave fresh state untouched");
        assert.equal(fresh.lastCommitSeq, 0);
      }

      // Also test against already-populated state with seq=1 (must never corrupt or throw)
      const beforeSeq = seedState.lastCommitSeq;
      const r = seedState.applyBuffer(buf);
      if (!r.ok) {
        assert.equal(seedState.lastCommitSeq, beforeSeq);
        assert.deepEqual(seedState.rootChildren, snapshotRoot);
        assert.equal(seedState.nodes.size, snapshotCount);
      } else {
        // If a random mutation happened to produce a valid reset or seq>1 commit, restore baseline
        const reset = new CommitBuilder(1).setReset().finish();
        seedState.applyBuffer(reset);
        const reinit = new CommitBuilder(2)
          .defineStyleTable(1, [
            { propId: StylePropId.width, tag: StyleValueTag.Px, value: 120 },
            { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(10, 20, 30, 255) },
          ])
          .create({ slot: 1, gen: 1 }, ElementKind.View, { styleId: 1, props: { title: "root", active: true } })
          .create({ slot: 2, gen: 1 }, ElementKind.Text)
          .setText({ slot: 2, gen: 1 }, "hello")
          .registerEvents({ slot: 1, gen: 1 }, EventBit.press)
          .insert({ slot: 1, gen: 1 }, ROOT_HANDLE)
          .insert({ slot: 2, gen: 1 }, { slot: 1, gen: 1 })
          .finish();
        seedState.applyBuffer(reinit);
      }
    }
    assert.ok(rejected > 4_900, `Expected >4900 rejected fuzzed buffers, got ${rejected}`);
  });
});
