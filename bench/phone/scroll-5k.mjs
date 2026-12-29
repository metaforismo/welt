import { execSync, spawnSync } from "node:child_process";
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

const PORT = Number(process.env.WELT_DIAG_PORT ?? 19424);
const bundleOut = resolve(repoRoot, "test/phone/dist/scroll-5k.min.js");
buildPhoneBundle({
  entry: resolve(repoRoot, "bench/phone/scroll-5k-entry.tsx"),
  outfile: bundleOut,
  minify: true,
});

const sim = ensureWeltTestSimulator();
try {
  const appPath = buildSimulatorApp();
  execSync(`xcrun simctl install "${sim.udid}" "${appPath}"`, { stdio: "ignore" });
  launchWeltApp(sim.udid, PORT, { SIMCTL_CHILD_WELT_BUNDLE_PATH: bundleOut });
  await waitForReady(PORT);

  const resp = await httpJson(PORT, "/bench/scroll", "POST", { steps: 180, stepPx: 48 });
  spawnSync("xcrun", ["simctl", "terminate", sim.udid, "dev.welt.app"], { stdio: "ignore" });

  console.log(
    JSON.stringify(
      {
        benchmark: "scroll-5000-rows",
        rows: 5000,
        steps: 180,
        stepPx: 48,
        metrics: resp.data,
        uptime: getUptimeLoad(),
      },
      null,
      2,
    ),
  );
} finally {
  if (sim.created) deleteSimulator(sim.udid);
}
