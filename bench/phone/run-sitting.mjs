import { execSync, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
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

const DERIVED = "/tmp/welt-sitting-dd";
const PORT = Number(process.env.WELT_DIAG_PORT ?? 19430);

function listBootedSimulators() {
  const out = execSync("xcrun simctl list devices booted -j", { encoding: "utf8" });
  const parsed = JSON.parse(out);
  const booted = [];
  for (const devs of Object.values(parsed.devices ?? {})) {
    for (const d of devs) {
      if (d.state === "Booted") booted.push({ udid: d.udid, name: d.name });
    }
  }
  return booted;
}

async function waitUntilNoOtherSimulatorBooted(timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const booted = listBootedSimulators();
    if (booted.length === 0) return;
    console.error(`[sitting] Waiting for other simulator to shut down: ${booted.map((b) => b.name).join(", ")}`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("Timed out waiting for another booted iOS Simulator to shut down.");
}

async function waitForLowLoad(maxLoad = 6.0, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const u = getUptimeLoad();
    if (u.load1 !== null && u.load1 < maxLoad) return u;
    console.error(`[sitting] Waiting for load1 < ${maxLoad} (now ${u.load1})...`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  return getUptimeLoad();
}

function runNodeScript(scriptRel, extraEnv) {
  const res = spawnSync("node", [resolve(repoRoot, scriptRel)], {
    cwd: repoRoot,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`${scriptRel} failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  const text = res.stdout.trim();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function getDiskAvailGiB() {
  const out = execSync("df -k /", { encoding: "utf8" }).trim().split("\n");
  const cols = out[out.length - 1].trim().split(/\s+/);
  const availKb = Number(cols[3]);
  return Number.isFinite(availKb) ? availKb / (1024 * 1024) : 99;
}

await waitUntilNoOtherSimulatorBooted();

const availGiB = getDiskAvailGiB();
if (availGiB < 9.5) {
  console.error(`[sitting] Disk free is ${availGiB.toFixed(2)} GiB (< 10 GB threshold); refusing to run xcodebuild.`);
  process.exit(2);
}

// Build bundles up front before booting simulator
const minBundle = resolve(repoRoot, "test/phone/dist/bundle.min.js");
buildPhoneBundle({ minify: true, outfile: minBundle });
const touchBundle = resolve(repoRoot, "test/phone/dist/touch-test.js");
buildPhoneBundle({
  entry: resolve(repoRoot, "test/phone/touch-test-entry.tsx"),
  outfile: touchBundle,
  minify: false,
});

// Build WeltApp for simulator once
const appPath = buildSimulatorApp(DERIVED);

const sim = ensureWeltTestSimulator();
const report = {
  simulatorUdid: sim.udid,
  startedAt: new Date().toISOString(),
  results: {},
};

try {
  // Install freshly built WeltApp once for diagnostics & benchmarks
  execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });

  // Wait for machine load to settle (< 6) before speed measurements
  const loadBeforeBench = await waitForLowLoad(6.0, Number(process.env.WELT_LOAD_WAIT_MS ?? 60000));
  report.loadBeforeBench = loadBeforeBench;

  // 1. 60 fps native motion while JavaScriptCore is blocked for 2 seconds
  launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: minBundle });
  await waitForReady(PORT);
  const motionResp = await httpJson(PORT, "/bench/motion-blocked-js", "POST", { blockMs: 2000 });
  spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });
  report.results.motionBlockedJs = {
    ...(motionResp.data ?? {}),
    uptime: getUptimeLoad(),
  };

  const sharedEnv = {
    WELT_SIM_UDID: sim.udid,
    WELT_SIM_APP_PATH: appPath,
  };

  // 2. Commit 1,000 rows (< 60 ms at load < 6)
  report.results.commit1k = runNodeScript("bench/phone/commit-1k.mjs", sharedEnv);

  // 3. First-frame memory (< 35 MB)
  report.results.memory = runNodeScript("bench/phone/memory.mjs", sharedEnv);

  // 4. First-frame launch latency
  report.results.firstFrame = runNodeScript("bench/phone/first-frame.mjs", { ...sharedEnv, WELT_BENCH_RUNS: "3" });

  // 5. Scroll 5,000 rows
  report.results.scroll5k = runNodeScript("bench/phone/scroll-5k.mjs", sharedEnv);
} finally {
  if (sim.created) deleteSimulator(sim.udid);
  rmSync(DERIVED, { recursive: true, force: true });
}

console.log(JSON.stringify(report, null, 2));
