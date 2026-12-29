import { execSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { layoutWasmSkipReason, xcodeSimulatorSkipReason } from "../env.mjs";
import {
  buildSimulatorApp,
  deleteSimulator,
  ensureWeltTestSimulator,
  getUptimeLoad,
  httpJson,
  launchWeltApp,
  repoRoot,
  waitForReady,
} from "../../bench/phone/common.mjs";
import { buildPhoneBundle, bundleNodeRunner } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.WELT_DIAG_PORT ?? 19420);
const LIMIT_PT = 1.0;
const SCREENSHOT_DIR = process.env.WELT_SCREENSHOT_DIR ? resolve(process.env.WELT_SCREENSHOT_DIR) : null;

async function buildSimRunner() {
  const distDir = resolve(__dirname, "dist");
  mkdirSync(distDir, { recursive: true });

  const runnerSrc = resolve(distDir, "compare-sim-src.tsx");
  const runnerOut = resolve(distDir, "compare-sim.mjs");
  writeFileSync(
    runnerSrc,
    `
import { createElement } from "react";
import { readFileSync } from "node:fs";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "../../../packages/welt/src/native/index.js";
import { WeltPhoneApp } from "../app/App.js";

export async function createAppSimSession(wasmPath, deviceSpec) {
  const wasmBytes = new Uint8Array(readFileSync(wasmPath));
  return createSimulatorSession(createElement(WeltPhoneApp, { initialSignedIn: false }), {
    wasmBytes,
    reconcilerFactory: Reconciler,
    device: deviceSpec,
  });
}
`,
    "utf8",
  );
  bundleNodeRunner(runnerSrc, runnerOut);
  return import(runnerOut);
}

function compareFrameSets(screenName, iosFrames, simFrames) {
  const iosById = new Map();
  for (const f of iosFrames) {
    if (f.testID) iosById.set(f.testID, f);
  }
  const simById = new Map();
  for (const f of simFrames) {
    if (f.testID) simById.set(f.testID, f);
  }

  const matched = [];
  const over1pt = [];
  const missingInSim = [];
  const missingInIos = [];
  let maxDiff = 0;

  for (const [id, iosF] of iosById) {
    const simF = simById.get(id);
    if (!simF) {
      missingInSim.push(id);
      continue;
    }
    const dx = Math.abs(iosF.x - simF.x);
    const dy = Math.abs(iosF.y - simF.y);
    const dw = Math.abs(iosF.width - simF.width);
    const dh = Math.abs(iosF.height - simF.height);
    const d = Math.max(dx, dy, dw, dh);
    if (d > maxDiff) maxDiff = d;
    const entry = {
      testID: id,
      kind: iosF.kind,
      maxDiffPt: Number(d.toFixed(2)),
      dx: Number(dx.toFixed(2)),
      dy: Number(dy.toFixed(2)),
      dw: Number(dw.toFixed(2)),
      dh: Number(dh.toFixed(2)),
      ios: [iosF.x, iosF.y, iosF.width, iosF.height].map((v) => Number(v.toFixed(2))),
      sim: [simF.x, simF.y, simF.width, simF.height].map((v) => Number(v.toFixed(2))),
    };
    matched.push(entry);
    if (d >= LIMIT_PT) over1pt.push(entry);
  }
  for (const id of simById.keys()) {
    if (!iosById.has(id)) missingInIos.push(id);
  }

  return {
    screen: screenName,
    matchedCount: matched.length,
    over1ptCount: over1pt.length,
    maxDiffPt: Number(maxDiff.toFixed(2)),
    over1pt,
    missingInSim,
    missingInIos,
  };
}

const skipReason = xcodeSimulatorSkipReason() || layoutWasmSkipReason();
if (skipReason) {
  console.log(`SKIPPED: ${skipReason}`);
  process.exit(0);
}

const bundleOut = resolve(repoRoot, "test/phone/dist/bundle.js");
buildPhoneBundle({ outfile: bundleOut, minify: false });

const sim = ensureWeltTestSimulator();
const wasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");
const { createAppSimSession } = await buildSimRunner();

try {
  const appPath = buildSimulatorApp();
  execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });
  launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: bundleOut });
  const health = await waitForReady(PORT);

  // Match simulator device dimensions & safe areas to the exact Apple iOS 18.6 Simulator window
  const session = await createAppSimSession(wasmPath, {
    width: health.windowWidth,
    height: health.windowHeight,
    safeTop: health.safeTop,
    safeBottom: health.safeBottom,
    navBarHeight: 44,
    tabBarHeight: 49,
  });

  const settle = () => new Promise((r) => setTimeout(r, 350));
  const reports = [];
  const pictures = [];

  if (SCREENSHOT_DIR) mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const capturePair = (screenName) => {
    if (!SCREENSHOT_DIR) return;
    const slug = screenName.toLowerCase();
    const iosPng = resolve(SCREENSHOT_DIR, `${slug}-ios.png`);
    const simPng = resolve(SCREENSHOT_DIR, `${slug}-sim.png`);
    spawnSync("xcrun", ["simctl", "io", sim.udid, "screenshot", iosPng], { stdio: "ignore" });
    writeFileSync(simPng, session.picture(2));
    pictures.push({ screen: screenName, iosPng, simPng });
  };

  // Screen 1: Sign In
  await settle();
  capturePair("SignIn");
  const iosSignIn = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("SignIn", iosSignIn, session.frames()));

  // Sign in -> Screen 2: Catalog (1,000-row List + Tabs)
  await httpJson(PORT, "/tap", "POST", { testID: "signin-submit" });
  session.tap("signin-submit");
  await settle();
  capturePair("Catalog");
  const iosCatalog = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("Catalog", iosCatalog, session.frames()));

  // Tap item #1 -> Screen 3: Detail (pushed on UINavigationController)
  await httpJson(PORT, "/tap", "POST", { itemIndex: 0 });
  session.tap("catalog-row-1");
  await settle();
  capturePair("Detail");
  const iosDetail = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("Detail", iosDetail, session.frames()));

  // Back to Catalog, switch to Form tab -> Screen 4: Form
  await httpJson(PORT, "/tap", "POST", { testID: "detail-back" });
  session.tap("detail-back");
  await settle();
  await httpJson(PORT, "/tap", "POST", { tabIndex: 1 });
  session.tap("tab-compose");
  await settle();
  capturePair("Form");
  const iosForm = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("Form", iosForm, session.frames()));

  // Switch to Settings tab -> Screen 5: Settings
  await httpJson(PORT, "/tap", "POST", { tabIndex: 2 });
  session.tap("tab-settings");
  await settle();
  capturePair("Settings");
  const iosSettings = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("Settings", iosSettings, session.frames()));

  // Switch back to Catalog & open Sheet -> Screen 6: Sheet
  await httpJson(PORT, "/tap", "POST", { tabIndex: 0 });
  session.tap("tab-catalog");
  await settle();
  await httpJson(PORT, "/tap", "POST", { testID: "catalog-quick-sheet" });
  session.tap("catalog-quick-sheet");
  await settle();
  capturePair("Sheet");
  const iosSheet = (await httpJson(PORT, "/frames")).data;
  reports.push(compareFrameSets("Sheet", iosSheet, session.frames()));

  session.destroy();
  spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });

  const totalMatched = reports.reduce((a, r) => a + r.matchedCount, 0);
  const totalOver = reports.reduce((a, r) => a + r.over1ptCount, 0);
  const overallMax = Math.max(...reports.map((r) => r.maxDiffPt));

  console.log(
    JSON.stringify(
      {
        device: {
          windowWidth: health.windowWidth,
          windowHeight: health.windowHeight,
          safeTop: health.safeTop,
          safeBottom: health.safeBottom,
        },
        totalMatchedElements: totalMatched,
        totalOver1Pt: totalOver,
        overallMaxDiffPt: overallMax,
        picturesCaptured: pictures.length,
        screens: reports,
        uptime: getUptimeLoad(),
      },
      null,
      2,
    ),
  );
} finally {
  if (sim.created) deleteSimulator(sim.udid);
}
