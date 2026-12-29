import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { findBrowserExecutable } from "welt/test";

const REPO_ROOT = resolve(import.meta.dirname, "..");

export function getLayoutWasmPath() {
  return process.env.WELT_LAYOUT_WASM
    ? resolve(process.env.WELT_LAYOUT_WASM)
    : resolve(REPO_ROOT, "crates/layout/dist/welt_layout.wasm");
}

export function layoutWasmSkipReason() {
  const path = getLayoutWasmPath();
  if (existsSync(path)) return false;
  return "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout";
}

export function chromeSkipReason(runCommand = "npm run test:web:browser") {
  try {
    findBrowserExecutable();
    return false;
  } catch {
    return `Chrome or Chromium is not installed. Install Chrome/Chromium or set CHROME=/path/to/chrome, then run: ${runCommand}`;
  }
}

export function xcodeSimulatorSkipReason() {
  if (process.platform !== "darwin") {
    return "iOS simulator tests require macOS with Xcode. Run on macOS after installing Xcode.";
  }
  const xcode = spawnSync("xcodebuild", ["-version"], { stdio: "ignore" });
  if (xcode.error || xcode.status !== 0) {
    return "Xcode is not installed. Install Xcode and an iOS Simulator runtime, then run: node test/phone/compare-frames.test.mjs";
  }
  const simctl = spawnSync("xcrun", ["simctl", "list", "runtimes", "-j"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (simctl.error || simctl.status !== 0) {
    return "xcrun simctl is unavailable. Install an iOS Simulator runtime via Xcode, then run: node test/phone/compare-frames.test.mjs";
  }
  try {
    const data = JSON.parse(simctl.stdout);
    const hasIos = (data.runtimes ?? []).some(
      (r) => r.isAvailable && String(r.platform ?? r.identifier ?? "").toLowerCase().includes("ios"),
    );
    if (!hasIos) {
      return "No iOS Simulator runtime is installed. Install one in Xcode (Settings > Components), then run: node test/phone/compare-frames.test.mjs";
    }
  } catch {
    return "Could not read iOS Simulator runtimes. Run: xcrun simctl list runtimes";
  }
  return false;
}
