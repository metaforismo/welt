import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bundleNodeRunner } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const layoutWasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");

test("protocol accepts all 15 extended ElementKinds (22..36) and rejects kind 37", async () => {
  const { CommitBuilder, ElementKind, EventBit, ProtocolState } = await import(
    "../../packages/protocol/dist/index.js"
  );

  const expectedKinds = [
    ["Canvas", 22],
    ["WebView", 23],
    ["Map", 24],
    ["Video", 25],
    ["SegmentedControl", 26],
    ["Stepper", 27],
    ["Menu", 28],
    ["ContextMenu", 29],
    ["Toolbar", 30],
    ["SearchField", 31],
    ["ProgressView", 32],
    ["ColorPicker", 33],
    ["ShareLink", 34],
    ["Gauge", 35],
    ["Icon", 36],
  ];

  const b = new CommitBuilder(1);
  let slot = 1;
  for (const [name, id] of expectedKinds) {
    assert.equal(ElementKind[name], id, `ElementKind.${name} must equal ${id}`);
    b.create({ slot, gen: 1 }, id);
    slot++;
  }
  const extraEvents = EventBit.load | EventBit.error | EventBit.message | EventBit.cancel;
  b.registerEvents({ slot: 2, gen: 1 }, extraEvents);

  const state = new ProtocolState();
  const res = state.applyBuffer(b.finish());
  assert.equal(res.ok, true);
  assert.equal(state.nodes.size, 15);

  const badBuf = new CommitBuilder(2).create({ slot: 50, gen: 1 }, 37).finish();
  const badRes = state.applyBuffer(badBuf);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error.code, "UNKNOWN_ELEMENT_KIND");
});

test(
  "all 14 new elements render, interact, and paint Canvas 2D in simulator",
  {
    skip: existsSync(layoutWasmPath)
      ? false
      : "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout",
  },
  async () => {
  const distDir = resolve(__dirname, "dist");
  mkdirSync(distDir, { recursive: true });
  const srcPath = resolve(distDir, "elements-ext-src.tsx");
  const outPath = resolve(distDir, "elements-ext.mjs");

  writeFileSync(
    srcPath,
    `
import { createElement, useState } from "react";
import { readFileSync } from "node:fs";
import Reconciler from "react-reconciler";
import {
  Canvas,
  ColorPicker,
  ContextMenu,
  Gauge,
  Map as MapView,
  Menu,
  ProgressView,
  Scroll,
  SearchField,
  SegmentedControl,
  ShareLink,
  Stepper,
  Text,
  Toolbar,
  Video,
  View,
  WebView,
  createCanvas2DRecorder,
  createSimulatorSession,
} from "../../../packages/welt/src/native/index.js";

export async function runElementsExt(wasmPath) {
  const actions = [];

  const ctx = createCanvas2DRecorder();
  ctx.fillStyle = "#ff3b30";
  ctx.fillRect(10, 10, 120, 40);
  ctx.strokeStyle = "#007aff";
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, 120, 40);
  ctx.beginPath();
  ctx.arc(170, 30, 18, 0, Math.PI * 2);
  ctx.fillStyle = "#34c759";
  ctx.fill();
  const canvasCommands = ctx.toCommands();

  function Showcase() {
    const [seg, setSeg] = useState(0);
    const [stepVal, setStepVal] = useState(2);
    const [search, setSearch] = useState("");
    const [color, setColor] = useState("#007aff");

    return createElement(
      Scroll,
      { testID: "showcase-scroll", style: { flex: 1 } },
      createElement(
        View,
        { style: { flexDirection: "column", padding: 12, gap: 10 } },
        createElement(Canvas, { testID: "el-canvas", commands: canvasCommands, style: { width: 240, height: 64 } }),
        createElement(WebView, { testID: "el-webview", source: { uri: "https://welt.dev" }, style: { width: 240, height: 60 } }),
        createElement(MapView, {
          testID: "el-map",
          region: { latitude: 37.3346, longitude: -122.009, latitudeDelta: 0.05, longitudeDelta: 0.05 },
          annotations: [{ id: "hq", latitude: 37.3346, longitude: -122.009, title: "Cupertino" }],
          style: { width: 240, height: 60 },
        }),
        createElement(Video, { testID: "el-video", source: "https://example.com/clip.mp4", paused: true, style: { width: 240, height: 60 } }),
        createElement(SegmentedControl, {
          testID: "el-seg",
          segments: ["Day", "Week", "Month"],
          selectedIndex: seg,
          onChange: (e) => setSeg(e.index),
          style: { height: 34 },
        }),
        createElement(Stepper, {
          testID: "el-stepper",
          value: stepVal,
          min: 0,
          max: 10,
          step: 1,
          onValueChange: setStepVal,
          style: { width: 94, height: 32 },
        }),
        createElement(Menu, {
          testID: "el-menu",
          title: "Sort",
          items: [{ id: "newest", title: "Newest" }, { id: "oldest", title: "Oldest" }],
          onAction: (e) => actions.push(\`menu:\${e.id ?? e.title}\`),
          style: { width: 120, height: 36 },
        }),
        createElement(
          ContextMenu,
          {
            testID: "el-context",
            items: [{ id: "dup", title: "Duplicate" }],
            onAction: (e) => actions.push(\`ctx:\${e.id ?? e.title}\`),
            style: { height: 36 },
          },
          createElement(Text, {}, "Hold for menu"),
        ),
        createElement(Toolbar, {
          testID: "el-toolbar",
          items: [{ id: "bold", title: "Bold", icon: "bold" }, { id: "spacer", kind: "flexibleSpace" }, { id: "done", title: "Done", style: "prominent" }],
          onAction: (e) => actions.push(\`tb:\${e.id ?? e.title}\`),
          style: { height: 44 },
        }),
        createElement(SearchField, {
          testID: "el-search",
          value: search,
          placeholder: "Search records",
          onChangeText: setSearch,
          style: { height: 40 },
        }),
        createElement(ProgressView, { testID: "el-progress", value: 0.65, style: { height: 12 } }),
        createElement(ColorPicker, {
          testID: "el-color",
          value: color,
          title: "Accent",
          onValueChange: setColor,
          style: { width: 36, height: 36 },
        }),
        createElement(ShareLink, {
          testID: "el-share",
          title: "Share Link",
          url: "https://welt.dev",
          onAction: () => actions.push("share"),
          style: { width: 140, height: 40 },
        }),
        createElement(Gauge, {
          testID: "el-gauge",
          value: 72,
          min: 0,
          max: 100,
          label: "Battery",
          currentValueLabel: "72%",
          gaugeStyle: "linearCapacity",
          style: { height: 40 },
        }),
        createElement(Text, { testID: "el-state" }, \`seg=\${seg} step=\${stepVal} q=\${search} c=\${color}\`),
      ),
    );
  }

  const session = await createSimulatorSession(createElement(Showcase), {
    wasmBytes: new Uint8Array(readFileSync(wasmPath)),
    reconcilerFactory: Reconciler,
  });

  const before = session.describe();
  session.tap("el-seg");
  session.tap("el-stepper");
  session.type("glass", "el-search");
  session.tap("el-menu");
  session.tap("el-toolbar");
  session.tap("el-share");
  const after = session.describe();
  const png = session.picture(1);
  session.destroy();

  return {
    kinds: before.elements.map((e) => e.kind),
    stateAfter: after.elements.find((e) => e.testID === "el-state")?.label ?? "",
    actions,
    pngBytes: png.byteLength,
    isPng: png[0] === 137 && png[1] === 80 && png[2] === 78 && png[3] === 71,
  };
}
`,
    "utf8",
  );

  bundleNodeRunner(srcPath, outPath);
  const { runElementsExt } = await import(outPath);
  const res = await runElementsExt(resolve(repoRoot, "crates/layout/dist/welt_layout.wasm"));

  for (const kind of [
    "Canvas",
    "WebView",
    "Map",
    "Video",
    "SegmentedControl",
    "Stepper",
    "Menu",
    "ContextMenu",
    "Toolbar",
    "SearchField",
    "ProgressView",
    "ColorPicker",
    "ShareLink",
    "Gauge",
  ]) {
    assert.ok(res.kinds.includes(kind), `Expected simulator describe() to include ${kind}`);
  }
  assert.equal(res.stateAfter, "seg=1 step=3 q=glass c=#007aff");
  assert.deepEqual(res.actions, ["menu:newest", "tb:bold", "share"]);
  assert.equal(res.isPng, true);
  assert.ok(res.pngBytes > 5000);
});
