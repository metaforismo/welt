import { execSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  CommitBuilder,
  ElementKind,
  INDEX_APPEND,
  ProtocolState,
  ROOT_HANDLE,
  StylePropId,
  StyleValueTag,
} from "../../packages/protocol/dist/index.js";
import { buildPhoneBundle } from "../../test/phone/build-bundle.mjs";
import {
  buildSimulatorApp,
  deleteSimulator,
  ensureWeltTestSimulator,
  getUptimeLoad,
  httpJson,
  launchWeltApp,
  repoRoot,
  waitForReady,
} from "./common.mjs";

const ROWS = 1000;
const PORT = Number(process.env.WELT_DIAG_PORT ?? 19423);

// 1. Measure TS protocol encode + decode + validate of 1,000 rows (each row = container + title Text = 2,001 nodes)
function build1kCommit(seq) {
  const b = new CommitBuilder(seq).setReset();
  const listH = { slot: 1, gen: 1 };
  b.create(listH, ElementKind.View);
  b.setNodeStyle(listH, [
    { propId: StylePropId.flexDirection, tag: StyleValueTag.Enum, value: 2 },
    { propId: StylePropId.width, tag: StyleValueTag.Px, value: 393 },
  ]);
  b.insert(listH, ROOT_HANDLE, INDEX_APPEND);

  for (let i = 0; i < ROWS; i++) {
    const rowH = { slot: 2 + i * 2, gen: 1 };
    const txtH = { slot: 3 + i * 2, gen: 1 };
    b.create(rowH, ElementKind.View, { props: { testID: `r-${i}` } });
    b.setNodeStyle(rowH, [
      { propId: StylePropId.height, tag: StyleValueTag.Px, value: 60 },
      { propId: StylePropId.paddingLeft, tag: StyleValueTag.Px, value: 16 },
    ]);
    b.insert(rowH, listH, INDEX_APPEND);
    b.create(txtH, ElementKind.Text);
    b.setText(txtH, `Row #${i + 1} — benchmark payload`);
    b.insert(txtH, rowH, INDEX_APPEND);
  }
  return b.finish();
}

const tEnc0 = performance.now();
const buf = build1kCommit(1);
const encodeMs = performance.now() - tEnc0;

const tDec0 = performance.now();
const state = new ProtocolState();
const applyRes = state.applyBuffer(buf);
const decodeAndValidateMs = performance.now() - tDec0;
if (!applyRes.ok) throw new Error(`TS apply failed: ${applyRes.error.reason}`);

// 2. Measure Rust WASM Flexbox layout of 1,000 rows
const wasmBytes = readFileSync(resolve(repoRoot, "crates/layout/dist/welt_layout.wasm"));
const { instance } = await WebAssembly.instantiate(wasmBytes, {
  env: {
    welt_measure_leaf(_lo, _hi, mw, _wm, _mh, _hm, outPtr) {
      const f = new Float32Array(instance.exports.memory.buffer, outPtr, 2);
      f[0] = Math.min(200, Number.isFinite(mw) ? mw : 200);
      f[1] = 20;
    },
  },
});
const ex = instance.exports;
const treePtr = ex.welt_layout_tree_new();
const stylePtr = ex.welt_alloc(212);
const childBuf = ex.welt_alloc((ROWS + 2) * 4);
const tLay0 = performance.now();
const dv = new DataView(ex.memory.buffer, stylePtr, 212);
dv.setUint8(2, 2); // column
dv.setUint8(32, 1); dv.setFloat32(36, 393, true);
const rootLid = ex.welt_layout_add_node(treePtr, 1n, stylePtr, 0);
const kids = [];
dv.setUint8(32, 0); dv.setFloat32(36, 0, true);
dv.setUint8(40, 1); dv.setFloat32(44, 60, true);
for (let i = 0; i < ROWS; i++) {
  kids.push(ex.welt_layout_add_node(treePtr, BigInt(2 + i), stylePtr, 0));
}
new Uint32Array(ex.memory.buffer, childBuf, kids.length).set(kids);
ex.welt_layout_set_children(treePtr, rootLid, childBuf, kids.length);
ex.welt_layout_compute_wasm(treePtr, rootLid, 393, 852);
const wasmLayout1kMs = performance.now() - tLay0;
ex.welt_free(stylePtr, 212);
ex.welt_free(childBuf, (ROWS + 2) * 4);
ex.welt_layout_tree_free(treePtr);

// 3. Measure full iOS Simulator commit of 1,000 rows (JSC -> binary buffer -> Swift UIKit + Rust layout)
let iosBench = null;
if (!process.env.WELT_SKIP_IOS) {
  const bundleOut = resolve(repoRoot, "test/phone/dist/bundle.min.js");
  buildPhoneBundle({ minify: true, outfile: bundleOut });
  const sim = ensureWeltTestSimulator();
  try {
    const appPath = buildSimulatorApp();
    execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });
    launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: bundleOut });
    await waitForReady(PORT);

    const b64 = Buffer.from(buf).toString("base64");
    const evalScript = `(() => {
      const bin = "${b64}";
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      const lookup = new Uint8Array(256);
      for (let i = 0; i < alphabet.length; i++) lookup[alphabet.charCodeAt(i)] = i;
      const clean = bin.replace(/=+$/, "");
      const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
      let p = 0;
      for (let i = 0; i < clean.length; i += 4) {
        const a = lookup[clean.charCodeAt(i)];
        const b = lookup[clean.charCodeAt(i + 1)];
        const c = i + 2 < clean.length ? lookup[clean.charCodeAt(i + 2)] : 0;
        const d = i + 3 < clean.length ? lookup[clean.charCodeAt(i + 3)] : 0;
        out[p++] = (a << 2) | (b >> 4);
        if (i + 2 < clean.length) out[p++] = ((b & 15) << 4) | (c >> 2);
        if (i + 3 < clean.length) out[p++] = ((c & 3) << 6) | d;
      }
      const t0 = performance.now();
      const err = __weltCommit(out);
      const dt = performance.now() - t0;
      return JSON.stringify({ dtMs: dt, error: err || null, bytes: out.byteLength });
    })()`;

    const resp = await httpJson(PORT, "/bench/eval", "POST", evalScript);
    const healthAfter = await httpJson(PORT, "/health");
    iosBench = {
      evalResult: resp.data && resp.data.result ? JSON.parse(resp.data.result) : resp.data,
      swiftApplyAndLayoutMs: Number((healthAfter.data?.lastCommitApplyMs ?? 0).toFixed(2)),
      breakdown: healthAfter.data?.lastCommitBreakdown ?? null,
      nodeCount: healthAfter.data?.nodeCount ?? 0,
    };
    spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });
  } finally {
    if (sim.created) deleteSimulator(sim.udid);
  }
}

console.log(
  JSON.stringify(
    {
      benchmark: "commit-1000-rows",
      rows: ROWS,
      nodesInCommit: ROWS * 2 + 1,
      wireBytes: buf.byteLength,
      tsEncodeMs: Number(encodeMs.toFixed(2)),
      tsDecodeAndValidateMs: Number(decodeAndValidateMs.toFixed(2)),
      rustWasmLayout1kMs: Number(wasmLayout1kMs.toFixed(2)),
      iosSimulatorCommit: iosBench,
      uptime: getUptimeLoad(),
    },
    null,
    2,
  ),
);
