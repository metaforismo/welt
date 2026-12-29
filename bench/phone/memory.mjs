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

const PORT = Number(process.env.WELT_DIAG_PORT ?? 19422);
const bundleOut = resolve(repoRoot, "test/phone/dist/bundle.min.js");
buildPhoneBundle({ minify: true, outfile: bundleOut });

const sim = ensureWeltTestSimulator();
try {
  const appPath = buildSimulatorApp();
  execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });
  launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: bundleOut });
  const health = await waitForReady(PORT);
  spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });

  const toMB = (b) => Number((b / (1024 * 1024)).toFixed(2));
  console.log(
    JSON.stringify(
      {
        benchmark: "memory-at-first-frame",
        firstFrameMs: Number(health.firstFrameMs.toFixed(2)),
        physFootprintBytes: health.firstFramePhysFootprintBytes,
        physFootprintMB: toMB(health.firstFramePhysFootprintBytes),
        residentBytes: health.firstFrameResidentBytes,
        residentMB: toMB(health.firstFrameResidentBytes),
        nodeCount: health.nodeCount,
        uptime: getUptimeLoad(),
      },
      null,
      2,
    ),
  );
} finally {
  if (sim.created) deleteSimulator(sim.udid);
}
