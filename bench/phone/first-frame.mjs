import { execSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { buildPhoneBundle } from "../../test/phone/build-bundle.mjs";
import {
  buildSimulatorApp,
  deleteSimulator,
  ensureWeltTestSimulator,
  getUptimeLoad,
  launchWeltApp,
  repoRoot,
  waitForReady,
} from "./common.mjs";

const RUNS = Number(process.env.WELT_BENCH_RUNS ?? 3);
const PORT = Number(process.env.WELT_DIAG_PORT ?? 19421);

const bundleOut = resolve(repoRoot, "test/phone/dist/bundle.min.js");
buildPhoneBundle({ minify: true, outfile: bundleOut });

const sim = ensureWeltTestSimulator();
try {
  const appPath = buildSimulatorApp();
  execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });

  const samples = [];
  for (let i = 0; i < RUNS; i++) {
    launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: bundleOut });
    const health = await waitForReady(PORT);
    samples.push(Number(health.firstFrameMs.toFixed(2)));
    spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];
  console.log(
    JSON.stringify(
      {
        benchmark: "first-frame-after-launch",
        runs: samples,
        medianFirstFrameMs: medianMs,
        uptime: getUptimeLoad(),
      },
      null,
      2,
    ),
  );
} finally {
  if (sim.created) deleteSimulator(sim.udid);
}
