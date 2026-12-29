import { execSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(__dirname, "../..");

export function getUptimeLoad() {
  const raw = execSync("uptime", { encoding: "utf8" }).trim();
  const match = raw.match(/load averages?:\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  return {
    raw,
    load1: match ? Number(match[1]) : null,
    load5: match ? Number(match[2]) : null,
    load15: match ? Number(match[3]) : null,
  };
}

export function httpJson(port, path, method = "GET", body = null) {
  return new Promise((resolvePromise, rejectPromise) => {
    const payload =
      body === null ? null : typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(JSON.stringify(body), "utf8");
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        headers: payload
          ? {
              "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json",
              "content-length": payload.byteLength,
            }
          : {},
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolvePromise({ status: res.statusCode ?? 0, data: JSON.parse(text) });
          } catch {
            resolvePromise({ status: res.statusCode ?? 0, data: text });
          }
        });
      },
    );
    req.on("error", rejectPromise);
    req.on("timeout", () => req.destroy(new Error(`HTTP timeout on ${method} ${path}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

export async function waitForReady(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await httpJson(port, "/health");
      if (r.status === 200 && r.data && r.data.ready && r.data.firstFrameMs > 0) {
        return r.data;
      }
    } catch {
      // app still launching
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for WeltApp diagnostics on port ${port}`);
}

export function pickSimulatorRuntimeAndType() {
  const raw = execSync("xcrun simctl list -j", { encoding: "utf8" });
  const parsed = JSON.parse(raw);
  const runtimes = parsed.runtimes.filter((r) => r.isAvailable && r.identifier.includes("iOS-18-6"));
  const runtime = runtimes[0] ?? parsed.runtimes.find((r) => r.isAvailable && r.identifier.includes("iOS"));
  if (!runtime) throw new Error("No available iOS Simulator runtime found.");

  // Prefer iPhone 16 (393x852 @ 3x) or iPhone 15 Pro / iPhone 16 Pro
  const preferredNames = ["iPhone 16", "iPhone 15", "iPhone 15 Pro", "iPhone 16 Pro", "iPhone 14"];
  let devType = null;
  for (const name of preferredNames) {
    devType = parsed.devicetypes.find((d) => d.name === name);
    if (devType) break;
  }
  if (!devType) devType = parsed.devicetypes.find((d) => d.name.startsWith("iPhone"));
  if (!devType) throw new Error("No iPhone Simulator device type found.");
  return { runtimeId: runtime.identifier, deviceTypeId: devType.identifier, deviceTypeName: devType.name };
}

export function ensureWeltTestSimulator() {
  if (process.env.WELT_SIM_UDID) {
    return { udid: process.env.WELT_SIM_UDID, created: false };
  }
  const { runtimeId, deviceTypeId } = pickSimulatorRuntimeAndType();
  const udid = execSync(`xcrun simctl create "Welt Test" "${deviceTypeId}" "${runtimeId}"`, { encoding: "utf8" }).trim();
  spawnSync("xcrun", ["simctl", "boot", udid], { stdio: "ignore" });
  execSync(`xcrun simctl bootstatus "${udid}" -b`, { stdio: "ignore" });
  return { udid, created: true };
}

export function deleteSimulator(udid) {
  spawnSync("xcrun", ["simctl", "shutdown", udid], { stdio: "ignore" });
  spawnSync("xcrun", ["simctl", "delete", udid], { stdio: "ignore" });
}

export function buildSimulatorApp(derivedDataPath = "/tmp/welt-derived-data") {
  const appPath = resolve(derivedDataPath, "Build/Products/Debug-iphonesimulator/WeltApp.app");
  if (process.env.WELT_SIM_APP_PATH && existsSync(process.env.WELT_SIM_APP_PATH)) {
    return process.env.WELT_SIM_APP_PATH;
  }
  const project = resolve(repoRoot, "hosts/ios/App/WeltApp.xcodeproj");
  const res = spawnSync(
    "xcodebuild",
    [
      "-project",
      project,
      "-target",
      "WeltApp",
      "-configuration",
      "Debug",
      "-sdk",
      "iphonesimulator",
      "ARCHS=arm64",
      "ONLY_ACTIVE_ARCH=YES",
      `SYMROOT=${derivedDataPath}/Build/Products`,
      `OBJROOT=${derivedDataPath}/Build/Intermediates`,
      "CODE_SIGNING_ALLOWED=NO",
      "CODE_SIGNING_REQUIRED=NO",
      "CODE_SIGN_IDENTITY=",
      "build",
    ],
    { encoding: "utf8" },
  );
  if (res.status !== 0) {
    throw new Error(`xcodebuild failed:\n${res.stderr || res.stdout}`);
  }
  return appPath;
}

export function launchWeltApp(udid, diagPort, extraEnv = {}) {
  spawnSync("xcrun", ["simctl", "terminate", udid, "dev.welt.app"], { stdio: "ignore" });
  const env = {
    ...process.env,
    SIMCTL_CHILD_WELT_DIAG_PORT: String(diagPort),
    SIMCTL_CHILD_WELT_DEV: "0",
    ...extraEnv,
  };
  const res = spawnSync("xcrun", ["simctl", "launch", udid, "dev.welt.app"], { encoding: "utf8", env });
  if (res.status !== 0) {
    throw new Error(`simctl launch failed: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}
