import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bundleNodeRunner } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

const SAMPLE_SWIFTUI_CARD = `import SwiftUI

public struct Card<Content: View>: View {
    public let title: String
    public var badgeCount: Int = 0
    public var highlighted: Bool = false
    public var onApprove: ((String) -> Void)?
    @ViewBuilder public var content: () -> Content

    public var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                    .font(.headline)
                Spacer()
                Text("\\(badgeCount)")
            }
            Button("Approve") {
                onApprove?(title)
            }
        }
        .padding(16)
    }
}
`;

const SAMPLE_UIKIT_BADGE = `import UIKit

public final class StatusBadge: UIView {
    public var label: String = ""
    public var level: Int = 1
    public var onTap: (() -> Void)?
    public var childrenContainer: UIView?
}
`;

const SAMPLE_NATIVE_TS = `"use native";

export async function deriveDigest(input: string, rounds: number): Promise<string> {
  return \`native:\${input}:\${rounds}\`;
}

export async function failWithLine(reason: string): Promise<void> {
  throw new Error(reason);
}
`;

test("Swift file analyzer types SwiftUI & UIKit props, events, children, and emits strict .d.ts + Swift host glue", async () => {
  const native = await import("../../packages/welt/dist/native/index.js");
  assert.equal(typeof native.parseSwiftFile, "function");
  assert.equal(typeof native.generateSwiftDts, "function");
  assert.equal(typeof native.generateSwiftHostGlue, "function");
  assert.equal(typeof native.transformUseNativeModule, "function");

  const card = native.parseSwiftFile(SAMPLE_SWIFTUI_CARD, "components/Card.swift");
  assert.equal(card.primaryView?.name, "Card");
  assert.equal(card.primaryView?.kind, "swiftui");
  assert.equal(card.primaryView?.acceptsChildren, true);
  assert.deepEqual(
    card.primaryView?.props.map((p) => [p.name, p.tsType, p.optional]),
    [
      ["title", "string", false],
      ["badgeCount", "number", true],
      ["highlighted", "boolean", true],
    ],
  );
  assert.deepEqual(
    card.primaryView?.events.map((e) => [e.name, e.argTypes]),
    [["onApprove", ["string"]]],
  );

  const dts = native.generateSwiftDts(card);
  assert.match(dts, /export interface CardProps/);
  assert.match(dts, /readonly title: string;/);
  assert.match(dts, /readonly badgeCount\?: number;/);
  assert.match(dts, /readonly onApprove\?: \(arg0: string\) => void;/);
  assert.match(dts, /readonly children\?: ReactNode;/);
  assert.doesNotMatch(dts, /\bany\b/);

  const badge = native.parseSwiftFile(SAMPLE_UIKIT_BADGE, "components/StatusBadge.swift");
  assert.equal(badge.primaryView?.name, "StatusBadge");
  assert.equal(badge.primaryView?.kind, "uikit");
  assert.equal(badge.primaryView?.acceptsChildren, true);
  assert.equal(badge.primaryView?.events[0]?.name, "onTap");

  const glue = native.generateSwiftHostGlue([card, badge]);
  assert.match(glue, /WeltSwiftRegistry\.shared\.registerSwiftUIView\(name: "Card"/);
  assert.match(glue, /WeltSwiftRegistry\.shared\.registerUIKitView\(name: "StatusBadge"/);

  // Verify literal `import Card from "./Card.swift"` JS stub generation
  const jsStub = native.generateSwiftJsStub(card, SAMPLE_SWIFTUI_CARD, "../../../packages/welt/dist/native/index.js");
  assert.match(jsStub, /export default function Card\(props\)/);
  assert.match(jsStub, /viewKind: "swiftui"/);

  // Transform "use native" TS module
  const transformed = native.transformUseNativeModule(SAMPLE_NATIVE_TS, "lib/crypto.native.ts");
  assert.equal(transformed.isNative, true);
  assert.deepEqual(transformed.exportedFunctions, ["deriveDigest", "failWithLine"]);
  assert.match(transformed.code, /invokeNativeFunction\("lib\/crypto\.native\.ts#deriveDigest"/);
});

// The SwiftUI engine is a separate project. Without its WebAssembly file this test has nothing to run on.
const simulatorWasm = process.env.WELT_SIMULATOR_WASM ?? "";
const layoutWasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");
const swiftSkipReason = !simulatorWasm
  ? "set WELT_SIMULATOR_WASM to the SwiftUI engine wasm file"
  : !existsSync(layoutWasmPath)
    ? "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout"
    : false;
test("import Card from './Card.swift' runs through our simulator's SwiftUI engine with props, children, events, and 'use native' errors keeping file & line", { skip: swiftSkipReason }, async () => {
  const distDir = resolve(__dirname, "dist");
  mkdirSync(distDir, { recursive: true });
  const cardPath = resolve(distDir, "Card.swift");
  writeFileSync(cardPath, SAMPLE_SWIFTUI_CARD, "utf8");

  // Emit an actual ES module for `./Card.swift` via our Swift bridge plugin/stub generator and import it literally!
  const nativeDist = await import("../../packages/welt/dist/native/index.js");
  const cardAnalysis = nativeDist.parseSwiftFile(SAMPLE_SWIFTUI_CARD, cardPath);
  const cardModulePath = resolve(distDir, "Card.swift.mjs");
  writeFileSync(
    cardModulePath,
    nativeDist.generateSwiftJsStub(cardAnalysis, SAMPLE_SWIFTUI_CARD, "../../../packages/welt/src/native/index.js"),
    "utf8",
  );

  const runnerSrc = resolve(distDir, "swift-sim-src.tsx");
  const runnerOut = resolve(distDir, "swift-sim.mjs");

  writeFileSync(
    runnerSrc,
    `
import { createElement, useState } from "react";
import { readFileSync, existsSync } from "node:fs";
import Reconciler from "react-reconciler";
import Card from "./Card.swift.mjs";
import {
  Text,
  View,
  WeltNativeError,
  createSimulatorSession,
  createWasmSwiftEngine,
  invokeNativeFunction,
  registerSimulatorNativeFunction,
} from "../../../packages/welt/src/native/index.js";

export async function runSwiftSimTest(layoutWasmPath, swiftEngineWasmPath) {
  let swiftEngine;
  let usedWasmSwiftEngine = false;
  if (swiftEngineWasmPath && existsSync(swiftEngineWasmPath)) {
    swiftEngine = await createWasmSwiftEngine(new Uint8Array(readFileSync(swiftEngineWasmPath)));
    usedWasmSwiftEngine = true;
  }

  // Register "use native" simulator functions: one async success, one error preserving file & line
  registerSimulatorNativeFunction("lib/crypto.native.ts#deriveDigest", async (input, rounds) => {
    return \`sha256:\${String(input)}:\${Number(rounds)}\`;
  });
  registerSimulatorNativeFunction("lib/crypto.native.ts#failWithLine", async (reason) => {
    throw new WeltNativeError(String(reason), {
      file: "Sources/CryptoNative.swift",
      line: 42,
      column: 9,
      code: "CRYPTO_REJECTED",
    });
  });

  const digest = await invokeNativeFunction("lib/crypto.native.ts#deriveDigest", ["welt", 12]);

  let caughtErr = null;
  try {
    await invokeNativeFunction("lib/crypto.native.ts#failWithLine", ["bad key length"]);
  } catch (e) {
    if (e instanceof WeltNativeError) {
      caughtErr = { message: e.message, file: e.file, line: e.line, column: e.column, code: e.code };
    }
  }

  // Missing native function must reject cleanly with code
  let missingErr = null;
  try {
    await invokeNativeFunction("nonexistent#fn", []);
  } catch (e) {
    if (e instanceof WeltNativeError) {
      missingErr = { code: e.code, message: e.message };
    }
  }

  const approvedTitles = [];
  function App() {
    const [count, setCount] = useState(3);
    return createElement(
      View,
      { testID: "root", style: { flex: 1, padding: 16 } },
      createElement(
        Card,
        {
          testID: "swift-card",
          title: "Release Candidate",
          badgeCount: count,
          highlighted: true,
          onApprove: (approvedTitle) => {
            approvedTitles.push(String(approvedTitle));
            setCount((c) => c + 1);
          },
          style: { width: 361, height: 140 },
        },
        createElement(Text, { testID: "swift-child-note" }, "Child from React"),
      ),
    );
  }

  const session = await createSimulatorSession(createElement(App), {
    wasmBytes: new Uint8Array(readFileSync(layoutWasmPath)),
    reconcilerFactory: Reconciler,
    swiftEngine,
  });

  const descBefore = session.describe();
  const tapRes = session.tap("Approve");
  const descAfter = session.describe();
  const png = session.picture(1);
  session.destroy();

  return {
    usedWasmSwiftEngine,
    digest,
    caughtErr,
    missingErr,
    descBeforeSummary: descBefore.summary,
    hasSwiftTitle: descBefore.elements.some((e) => e.label.includes("Release Candidate")),
    hasReactChild: descBefore.elements.some((e) => e.testID === "swift-child-note"),
    tapOk: tapRes.ok,
    approvedTitles,
    hasUpdatedBadge: descAfter.elements.some((e) => e.label === "4"),
    isPng: png[0] === 137 && png[1] === 80 && png[2] === 78 && png[3] === 71,
  };
}
`,
    "utf8",
  );

  bundleNodeRunner(runnerSrc, runnerOut);
  const { runSwiftSimTest } = await import(runnerOut);
  const res = await runSwiftSimTest(
    resolve(repoRoot, "crates/layout/dist/welt_layout.wasm"),
    simulatorWasm,
  );

  // Also verify createSwiftEsbuildPlugin handles literal `import Card from "./Card.swift"`
  const nativeMod = await import("../../packages/welt/dist/native/index.js");
  const plugin = nativeMod.createSwiftEsbuildPlugin("../../../packages/welt/dist/native/index.js");
  let loadedStub = null;
  plugin.setup({
    onLoad(_opts, cb) {
      loadedStub = cb({ path: cardPath });
    },
  });
  const resolvedStub = await loadedStub;
  assert.ok(resolvedStub && resolvedStub.contents.includes("export default function Card(props)"));
  assert.equal(resolvedStub.loader, "js");

  assert.equal(res.usedWasmSwiftEngine, true, "Expected the SwiftUI engine to execute Card.swift");
  assert.equal(res.digest, "sha256:welt:12");
  assert.deepEqual(res.caughtErr, {
    message: "bad key length",
    file: "Sources/CryptoNative.swift",
    line: 42,
    column: 9,
    code: "CRYPTO_REJECTED",
  });
  assert.equal(res.missingErr?.code, "UNKNOWN_NATIVE_FUNCTION");
  assert.equal(res.hasSwiftTitle, true, `Expected SwiftUI 'Release Candidate' in simulator tree: ${res.descBeforeSummary}`);
  assert.equal(res.hasReactChild, true);
  assert.equal(res.tapOk, true);
  assert.deepEqual(res.approvedTitles, ["Release Candidate"]);
  assert.equal(res.hasUpdatedBadge, true, "Expected tapped SwiftUI Approve button to update React state -> badgeCount=4");
  assert.equal(res.isPng, true);
});
