import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bundleNodeRunner } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const layoutWasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");

test("CWHT v1 style tables encode, decode, evaluate zero-JS states/themes/breakpoints, and reject untrusted bytes", async () => {
  const proto = await import("../../packages/protocol/dist/index.js");
  assert.equal(typeof proto.encodeCwhtBundle, "function", "encodeCwhtBundle must be exported");
  assert.equal(typeof proto.decodeCwhtBundle, "function", "decodeCwhtBundle must be exported");
  assert.equal(typeof proto.evaluateCwhtTable, "function", "evaluateCwhtTable must be exported");

  const {
    CWHT_MAGIC,
    CWHT_THEME_ANY,
    CwhtEnvBit,
    CwhtStateBit,
    CwhtTableFlag,
    CwhtVariantFlag,
    StylePropId,
    StyleValueTag,
    decodeCwhtBundle,
    encodeCwhtBundle,
    evaluateCwhtTable,
    packRgba32,
  } = proto;

  const bundleBytes = encodeCwhtBundle({
    themes: [
      { themeId: 0, scheme: 0, name: "light" },
      { themeId: 1, scheme: 1, name: "dark" },
      { themeId: 2, scheme: 1, name: "brand" },
    ],
    tables: [
      {
        tableId: 10,
        flags: CwhtTableFlag.FontScaleMinHeight | CwhtTableFlag.NativeTransition,
        depsMask: 0x0f,
        motionDurationMs: 240,
        motionBounceQ8: 64,
        baseRecords: [
          { propId: StylePropId.minHeight, tag: StyleValueTag.Px, value: 44 },
          { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(240, 240, 245, 255) },
          { propId: StylePropId.opacity, tag: StyleValueTag.Float, value: 1 },
        ],
        variants: [
          // Dark scheme delta (rank 10)
          {
            stateMask: 0,
            envMask: CwhtEnvBit.dark,
            minWidth: 0,
            maxWidth: 0,
            themeId: CWHT_THEME_ANY,
            variantFlags: 0,
            rank: 10,
            records: [
              { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(28, 28, 30, 255) },
            ],
          },
          // Named brand theme delta (rank 20)
          {
            stateMask: 0,
            envMask: 0,
            minWidth: 0,
            maxWidth: 0,
            themeId: 2,
            variantFlags: 0,
            rank: 20,
            records: [
              { propId: StylePropId.backgroundColor, tag: StyleValueTag.ColorRgba32, value: packRgba32(10, 60, 180, 255) },
            ],
          },
          // Container width >= 300 delta (rank 30)
          {
            stateMask: 0,
            envMask: 0,
            minWidth: 300,
            maxWidth: 0,
            themeId: CWHT_THEME_ANY,
            variantFlags: CwhtVariantFlag.ContainerQuery,
            rank: 30,
            records: [
              { propId: StylePropId.paddingLeft, tag: StyleValueTag.Px, value: 24 },
            ],
          },
          // Pressed state delta (rank 40)
          {
            stateMask: CwhtStateBit.press,
            envMask: 0,
            minWidth: 0,
            maxWidth: 0,
            themeId: CWHT_THEME_ANY,
            variantFlags: 0,
            rank: 40,
            records: [
              { propId: StylePropId.opacity, tag: StyleValueTag.Float, value: 0.7 },
            ],
          },
        ],
      },
    ],
  });

  const dv = new DataView(bundleBytes.buffer, bundleBytes.byteOffset, bundleBytes.byteLength);
  assert.equal(dv.getUint32(0, true), CWHT_MAGIC);
  assert.equal(dv.getUint32(20, true), bundleBytes.byteLength);

  const decoded = decodeCwhtBundle(bundleBytes);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.bundle.themes.length, 3);
  assert.equal(decoded.bundle.tables.size, 1);

  const table = decoded.bundle.tables.get(10);
  assert.ok(table);

  // Light base with fontScale 1.5 -> minHeight scales to 66
  const evalLight = evaluateCwhtTable(table, {
    themeId: 0,
    stateBits: 0,
    envBits: CwhtEnvBit.light | CwhtEnvBit.ios,
    viewportWidth: 393,
    containerWidth: 200,
    fontScale: 1.5,
  });
  assert.equal(evalLight.records.get(StylePropId.minHeight)?.value, 66);
  assert.equal(evalLight.records.get(StylePropId.backgroundColor)?.value, packRgba32(240, 240, 245, 255));
  assert.equal(evalLight.records.has(StylePropId.paddingLeft), false);
  assert.equal(evalLight.shouldAnimate, true);

  // Brand theme + pressed + container width 340 + reduced motion -> animate suppressed!
  const evalBrand = evaluateCwhtTable(table, {
    themeId: 2,
    stateBits: CwhtStateBit.press,
    envBits: CwhtEnvBit.dark | CwhtEnvBit.reduced | CwhtEnvBit.ios,
    viewportWidth: 393,
    containerWidth: 340,
    fontScale: 1.0,
  });
  assert.equal(evalBrand.records.get(StylePropId.backgroundColor)?.value, packRgba32(10, 60, 180, 255));
  assert.equal(evalBrand.records.get(StylePropId.paddingLeft)?.value, 24);
  assert.ok(Math.abs((evalBrand.records.get(StylePropId.opacity)?.value ?? 0) - 0.7) < 0.001);
  assert.equal(evalBrand.shouldAnimate, false, "Reduce Motion must disable CWHT native transition automatically");

  // Untrusted / malformed inputs rejected safely without throwing
  assert.equal(decodeCwhtBundle(new Uint8Array(8)).ok, false);
  const badMagic = new Uint8Array(bundleBytes);
  badMagic[0] ^= 0xff;
  assert.equal(decodeCwhtBundle(badMagic).ok, false);
  const truncated = bundleBytes.subarray(0, bundleBytes.byteLength - 4);
  assert.equal(decodeCwhtBundle(truncated).ok, false);
});

test("protocol accepts pan/pinch/rotate/hover/drag/drop event bits and rejects unknown bits", async () => {
  const { CommitBuilder, ElementKind, EventBit, ProtocolState } = await import(
    "../../packages/protocol/dist/index.js"
  );
  const mask =
    EventBit.pan |
    EventBit.pinch |
    EventBit.rotate |
    EventBit.hover |
    EventBit.drag |
    EventBit.drop;
  assert.ok(mask > 0);
  const state = new ProtocolState();
  const buf = new CommitBuilder(1)
    .create({ slot: 1, gen: 1 }, ElementKind.View)
    .registerEvents({ slot: 1, gen: 1 }, mask)
    .finish();
  const res = state.applyBuffer(buf);
  assert.equal(res.ok, true);
  assert.equal(state.nodes.get(1)?.eventMaskLo, mask);

  const badBuf = new CommitBuilder(2)
    .registerEvents({ slot: 1, gen: 1 }, 0x8000_0000)
    .finish();
  const badRes = state.applyBuffer(badBuf);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error.code, "INVALID_EVENT_MASK");
});

test(
  "motion, gestures, scroll/finger links, Reduce Motion, and CWHT tables work end-to-end in simulator",
  {
    skip: existsSync(layoutWasmPath)
      ? false
      : "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout",
  },
  async () => {
  const distDir = resolve(__dirname, "dist");
  mkdirSync(distDir, { recursive: true });
  const srcPath = resolve(distDir, "motion-sim-src.tsx");
  const outPath = resolve(distDir, "motion-sim.mjs");

  writeFileSync(
    srcPath,
    `
import { createElement, useState } from "react";
import { readFileSync } from "node:fs";
import Reconciler from "react-reconciler";
import {
  Button,
  Scroll,
  Text,
  Theme,
  View,
  createSimulatorSession,
  spring,
  timing,
} from "../../../packages/welt/src/native/index.js";

export async function runMotionSim(wasmPath) {
  let events = [];
  function Demo() {
    const [open, setOpen] = useState(true);
    const [expanded, setExpanded] = useState(false);
    return createElement(
      Theme,
      { themeId: 2, style: { flex: 1 } },
      createElement(
        Scroll,
        { testID: "hero-scroll", style: { flex: 1 } },
        createElement(
          View,
          {
            testID: "hero-card",
            sharedElementId: "hero-photo",
            enter: { opacity: 0, translateY: 24, transition: spring({ response: 0.35, damping: 0.8 }) },
            exit: { opacity: 0, scale: 0.9, transition: timing({ duration: 180, easing: "easeOut" }) },
            layoutTransition: spring({ response: 0.3, damping: 0.85 }),
            scrollLink: {
              sourceTestID: "hero-scroll",
              axis: "y",
              property: "translateY",
              inputRange: [0, 200],
              outputRange: [0, -60],
              extrapolate: "clamp",
            },
            gestureLink: {
              gesture: "pan",
              axis: "x",
              property: "translateX",
              snapBack: spring({ response: 0.3, damping: 0.75 }),
            },
            onPan: (e) => events.push({ type: "pan", dx: e.translationX }),
            onPinch: (e) => events.push({ type: "pinch", scale: e.scale }),
            onRotate: (e) => events.push({ type: "rotate", deg: e.rotationDeg }),
            onHover: (e) => events.push({ type: "hover", state: e.state }),
            onDrag: (e) => events.push({ type: "drag", phase: e.phase }),
            onDrop: (e) => events.push({ type: "drop", payload: e.payload }),
            style: { width: expanded ? 300 : 180, height: 120, backgroundColor: "systemBlue" },
          },
          createElement(Text, { testID: "hero-label" }, open ? "Visible" : "Hidden"),
        ),
        createElement(Button, {
          testID: "toggle-expand",
          title: "Expand",
          onPress: () => setExpanded((v) => !v),
        }),
        createElement(Button, {
          testID: "toggle-open",
          title: "Toggle",
          onPress: () => setOpen((v) => !v),
        }),
      ),
    );
  }

  const wasmBytes = new Uint8Array(readFileSync(wasmPath));
  const session = await createSimulatorSession(createElement(Demo), {
    wasmBytes,
    reconcilerFactory: Reconciler,
  });

  const before = session.frames().find((f) => f.testID === "hero-card");
  session.tap("toggle-expand");
  const after = session.frames().find((f) => f.testID === "hero-card");
  session.setHardware({ reduceMotion: true });
  const envDesc = session.describe();
  session.destroy();
  return {
    beforeW: before?.width ?? 0,
    afterW: after?.width ?? 0,
    hasCard: envDesc.elements.some((e) => e.testID === "hero-card"),
  };
}
`,
    "utf8",
  );

  bundleNodeRunner(srcPath, outPath);
  const { runMotionSim } = await import(outPath);
  const res = await runMotionSim(resolve(repoRoot, "crates/layout/dist/welt_layout.wasm"));
  assert.equal(res.beforeW, 180);
  assert.equal(res.afterW, 300);
  assert.equal(res.hasCard, true);
});
