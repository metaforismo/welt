import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { build as viteBuild } from "vite";
import { getCapability } from "welt/capabilities";
import { resolveWeltConfig } from "welt/config";
import { runCheck } from "../../packages/welt/dist/cli/check.js";
import { compileFromFiles } from "welt/router/core";
import { createWeltPlugins } from "welt/vite";

test("ios config validates permission keys, rejects empty text, and merges into Info.plist", async () => {
  const ok = resolveWeltConfig("/tmp/welt-ios-cfg", {
    ios: {
      permissions: {
        camera: "Scan product barcodes.",
        NSPhotoLibraryUsageDescription: "Attach photos to notes.",
      },
      backgroundTaskIdentifiers: ["com.example.sync"],
    },
  });
  assert.equal(ok.ios.permissions.camera, "Scan product barcodes.");
  assert.equal(ok.ios.permissions.NSPhotoLibraryUsageDescription, "Attach photos to notes.");
  assert.deepEqual(ok.ios.backgroundTaskIdentifiers, ["com.example.sync"]);

  assert.throws(
    () =>
      resolveWeltConfig("/tmp/welt-ios-cfg", {
        ios: { permissions: { notARealKey: "Need it." } },
      }),
    /WELT_ERR_CONFIG.*notARealKey/,
  );

  assert.throws(
    () =>
      resolveWeltConfig("/tmp/welt-ios-cfg", {
        ios: { permissions: { camera: "   " } },
      }),
    /WELT_ERR_CONFIG.*camera/i,
  );

  assert.throws(
    () =>
      resolveWeltConfig("/tmp/welt-ios-cfg", {
        ios: { backgroundTaskIdentifiers: [""] },
      }),
    /WELT_ERR_CONFIG.*backgroundTaskIdentifiers/i,
  );

  const cliIos = await import("../../packages/welt/dist/native/cli-ios.js");
  assert.equal(typeof cliIos.mergeInfoPlistEntries, "function");
  const basePlist = readFileSync(
    resolve(import.meta.dirname, "../../hosts/ios/App/WeltApp/Info.plist"),
    "utf8",
  );
  const merged = cliIos.mergeInfoPlistEntries(
    basePlist,
    {
      NSCameraUsageDescription: 'Scan "QR" & barcodes <now>.',
      NSPhotoLibraryUsageDescription: "Pick photos.",
    },
    ["com.example.refresh", "com.example.sync"],
  );
  assert.match(merged, /<key>NSCameraUsageDescription<\/key>\s*<string>Scan &quot;QR&quot; &amp; barcodes &lt;now&gt;\.<\/string>/);
  assert.match(merged, /<key>NSPhotoLibraryUsageDescription<\/key>\s*<string>Pick photos\.<\/string>/);
  assert.match(merged, /<key>BGTaskSchedulerPermittedIdentifiers<\/key>\s*<array>\s*<string>com\.example\.refresh<\/string>\s*<string>com\.example\.sync<\/string>\s*<\/array>/);

  // Re-applying replaces existing key instead of duplicating it.
  const mergedAgain = cliIos.mergeInfoPlistEntries(merged, { NSCameraUsageDescription: "Updated." }, []);
  assert.equal((mergedAgain.match(/NSCameraUsageDescription/g) ?? []).length, 1);
  assert.match(mergedAgain, /<string>Updated\.<\/string>/);
});

test("capabilities registers welt/device and welt check reports server-side imports", async () => {
  const entry = getCapability("welt/device");
  assert.ok(entry, "CAPABILITY_TABLE must include welt/device");
  assert.deepEqual(entry.support, {
    client: "supported",
    server: "unsupported",
    shared: "unsupported",
    ios: "supported",
    android: "supported",
  });

  const dir = mkdtempSync(join(tmpdir(), "welt-device-cap-"));
  try {
    mkdirSync(join(dir, "app/api"), { recursive: true });
    writeFileSync(
      join(dir, "app/api/buzz+api.ts"),
      `import { haptics } from "welt/device";\nexport async function GET() { return new Response(String(typeof haptics)); }\n`,
      "utf8",
    );
    writeFileSync(
      join(dir, "app/api/sub+api.ts"),
      `import { camera } from "welt/device/camera";\nexport async function GET() { return new Response(String(typeof camera)); }\n`,
      "utf8",
    );
    writeFileSync(
      join(dir, "app/bad-loader+server.tsx"),
      `import { haptics } from "welt/device";\nexport async function loader() { return { ok: Boolean(haptics) }; }\nexport default function Page() { return <h1>Hi</h1>; }\n`,
      "utf8",
    );

    const cfg = resolveWeltConfig(dir, { routesDir: "app" });
    const res = await runCheck(cfg, { types: false });
    assert.equal(res.ok, false);
    const buzzDiag = res.diagnostics.find((d) => d.file === "app/api/buzz+api.ts" && d.code === "WELT_ERR_TARGET_API");
    assert.ok(buzzDiag, `Expected WELT_ERR_TARGET_API on app/api/buzz+api.ts, got: ${JSON.stringify(res.diagnostics)}`);
    const subDiag = res.diagnostics.find((d) => d.file === "app/api/sub+api.ts" && d.code === "WELT_ERR_TARGET_API");
    assert.ok(subDiag, `Expected WELT_ERR_TARGET_API on app/api/sub+api.ts, got: ${JSON.stringify(res.diagnostics)}`);
    const loaderDiag = res.diagnostics.find((d) => d.file === "app/bad-loader+server.tsx" && d.code === "WELT_ERR_TARGET_API");
    assert.ok(loaderDiag, `Expected WELT_ERR_TARGET_API on app/bad-loader+server.tsx, got: ${JSON.stringify(res.diagnostics)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vite plugin wires createSwiftVitePlugin when target is phone or simulator", async () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-vite-swift-"));
  try {
    mkdirSync(join(dir, "app"), { recursive: true });
    symlinkSync(resolve(import.meta.dirname, "../../node_modules"), join(dir, "node_modules"), "dir");
    writeFileSync(
      join(dir, "app/Card.swift"),
      `import SwiftUI\npublic struct Card: View {\n  public let title: String\n  public var body: some View { Text(title) }\n}\n`,
      "utf8",
    );
    writeFileSync(
      join(dir, "app/index.tsx"),
      `import Card from "./Card.swift";\nexport function Screen() { return <Card title="Boot" />; }\n`,
      "utf8",
    );

    const cfg = resolveWeltConfig(dir, { routesDir: "app" });
    const tree = compileFromFiles([{ relativePath: "index.tsx", file: "app/index.tsx" }], {
      rootDir: "app",
    });

    const webPlugins = createWeltPlugins(cfg, { tree, zeroJsRouteIds: new Set() }, { command: "build" });
    assert.equal(webPlugins.some((p) => p.name === "welt:swift-files"), false);

    const simPlugins = createWeltPlugins(
      cfg,
      { tree, zeroJsRouteIds: new Set() },
      { command: "build", target: "simulator" },
    );
    assert.equal(simPlugins.some((p) => p.name === "welt:swift-files"), true);

    const phonePlugins = createWeltPlugins(
      cfg,
      { tree, zeroJsRouteIds: new Set() },
      { command: "build", target: "phone" },
    );
    assert.equal(phonePlugins.some((p) => p.name === "welt:swift-files"), true);

    const outDir = join(dir, "dist/client");
    await viteBuild({
      root: dir,
      logLevel: "silent",
      plugins: phonePlugins,
      build: {
        minify: false,
      },
    });
    const assetsDir = join(outDir, "assets");
    assert.ok(existsSync(assetsDir), "Expected Vite phone build assets directory");
    const combined = readdirSync(assetsDir)
      .filter((f) => f.endsWith(".js"))
      .map((f) => readFileSync(join(assetsDir, f), "utf8"))
      .join("\n");
    assert.match(combined, /SwiftView/);
    assert.match(combined, /struct Card: View/);
    assert.match(combined, /typeName:\s*"Card"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
