import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { existsSync } from "node:fs";
import http from "node:http";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Bundle TS sources on the fly via Node's native TS stripping or test the bundled module via esbuild
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const layoutWasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");

test(
  "dev-server streams bundle over HTTP and fast_refresh preserves React state over local WebSocket",
  {
    skip: existsSync(layoutWasmPath)
      ? false
      : "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout",
  },
  async () => {
  // Build a tiny self-contained Node ESM test bundle with esbuild so TSX/React 19/react-reconciler work in Node directly
  const { bundleNodeRunner } = await import("./build-bundle.mjs");
  const tmpEntry = resolve(__dirname, "dist/fast-refresh-runner.mjs");
  const { writeFileSync, mkdirSync } = await import("node:fs");

  const runnerSrc = resolve(__dirname, "dist/fast-refresh-src.tsx");
  mkdirSync(resolve(__dirname, "dist"), { recursive: true });

  writeFileSync(
    runnerSrc,
    `
import { createElement, useState } from "react";
import Reconciler from "react-reconciler";
import { createDevServer } from "../../../packages/welt/src/native/dev-server.js";
import {
  Button,
  Text,
  View,
  createSimulatorSession,
  installFastRefreshRuntime,
  registerRefreshComponent,
} from "../../../packages/welt/src/native/index.js";
import { readFileSync } from "node:fs";
import http from "node:http";
import { createHash } from "node:crypto";

installFastRefreshRuntime();

const CounterCard = registerRefreshComponent("CounterCard", function CounterCard() {
  const [count, setCount] = useState(0);
  return createElement(
    View,
    { testID: "root", style: { flex: 1, padding: 16, gap: 12 } },
    createElement(Text, { testID: "banner" }, "Version 1"),
    createElement(Text, { testID: "count" }, "Count: " + count),
    createElement(Button, { testID: "inc", title: "Increment", onPress: () => setCount((c) => c + 1) }),
  );
});

export async function runFastRefreshScenario(wasmPath) {
  const wasmBytes = readFileSync(wasmPath);
  const server = await createDevServer({ port: 0, initialBundle: "console.log('v1');" });

  try {
    // 1. Verify HTTP GET /bundle.js serves bundle
    const bundleText = await new Promise((res, rej) => {
      http.get(server.url + "/bundle.js", (resp) => {
        let data = "";
        resp.on("data", (c) => (data += c));
        resp.on("end", () => res(data));
      }).on("error", rej);
    });
    if (!String(bundleText).includes("console.log('v1')")) {
      throw new Error("Bundle fetch mismatch: " + bundleText);
    }

    // 2. Mount React 19 app in simulator and mutate state (count = 2)
    const session = await createSimulatorSession(createElement(CounterCard), {
      wasmBytes: new Uint8Array(wasmBytes),
      reconcilerFactory: Reconciler,
    });
    session.tap("inc");
    session.tap("inc");
    const before = session.describe();
    const beforeCount = before.elements.find((e) => e.testID === "count")?.label;
    const beforeBanner = before.elements.find((e) => e.testID === "banner")?.label;

    // 3. Connect raw RFC 6455 WebSocket client to /__welt_ws, broadcast fast_refresh, apply on receipt
    const received = await new Promise((resolveMsg, rejectMsg) => {
      const key = Buffer.from("welt-test-ws-key").toString("base64");
      const req = http.request({
        host: "127.0.0.1",
        port: server.port,
        path: "/__welt_ws",
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
      });
      req.on("upgrade", (_res, socket, head) => {
        const expectedAccept = createHash("sha1")
          .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
          .digest("base64");
        if (_res.headers["sec-websocket-accept"] !== expectedAccept) {
          socket.destroy();
          rejectMsg(new Error("Bad WS accept header"));
          return;
        }
        let buf = head.byteLength ? Buffer.from(head) : Buffer.alloc(0);
        socket.on("data", (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          if (buf.byteLength < 2) return;
          let len = buf[1] & 0x7f;
          let off = 2;
          if (len === 126) { len = buf.readUInt16BE(2); off = 4; }
          if (buf.byteLength >= off + len) {
            const text = buf.subarray(off, off + len).toString("utf8");
            socket.destroy();
            resolveMsg(JSON.parse(text));
          }
        });
        // Wait a tick for server socket registration, then push hot update
        setTimeout(() => {
          const hotCode = \`
            const React = globalThis.__testReact;
            const Native = globalThis.__testNative;
            exports.CounterCard = function CounterCard() {
              const [count, setCount] = React.useState(0);
              return React.createElement(
                Native.View,
                { testID: "root", style: { flex: 1, padding: 16, gap: 12 } },
                React.createElement(Native.Text, { testID: "banner" }, "Version 2 (Fast Refreshed)"),
                React.createElement(Native.Text, { testID: "count" }, "Count: " + count),
                React.createElement(Native.Button, { testID: "inc", title: "Increment", onPress: () => setCount((c) => c + 1) }),
              );
            };
          \`;
          globalThis.__testReact = { createElement, useState };
          globalThis.__testNative = { View, Text, Button };
          server.broadcastFastRefresh("CounterCard.tsx", hotCode);
        }, 25);
      });
      req.on("error", rejectMsg);
      req.end();
    });

    const applied = globalThis.__weltApplyHotUpdate(received.moduleId, received.code, received.hash);
    // Allow microtask / commit flush
    await new Promise((r) => setTimeout(r, 20));
    const after = session.describe();
    const afterCount = after.elements.find((e) => e.testID === "count")?.label;
    const afterBanner = after.elements.find((e) => e.testID === "banner")?.label;
    session.destroy();
    return { beforeBanner, beforeCount, afterBanner, afterCount, applied, wsType: received.type };
  } finally {
    await server.close();
  }
}
`,
    "utf8",
  );

  bundleNodeRunner(runnerSrc, tmpEntry);

  const { runFastRefreshScenario } = await import(tmpEntry);
  const wasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");
  const out = await runFastRefreshScenario(wasmPath);

  assert.equal(out.wsType, "fast_refresh");
  assert.equal(out.applied, true);
  assert.equal(out.beforeBanner, "Version 1");
  assert.equal(out.beforeCount, "Count: 2");
  assert.equal(out.afterBanner, "Version 2 (Fast Refreshed)");
  assert.equal(out.afterCount, "Count: 2", "React useState count MUST survive fast refresh");
});
