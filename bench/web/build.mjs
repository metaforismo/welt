import { rmSync } from "node:fs";
import { resolveWeltConfig } from "welt/config";
import { buildProject } from "welt/vite";
import { createThreeRouteBenchApp, machineInfo } from "./fixture.mjs";

const dir = createThreeRouteBenchApp();

try {
  const cfg = resolveWeltConfig(dir, { web: { adapter: "node", skewProtection: false } });
  const cold = await buildProject(cfg);
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const r = await buildProject(cfg);
    runs.push(r.durationMs);
  }
  const sorted = [...runs].sort((a, b) => a - b);
  const medianMs = sorted[Math.floor(sorted.length / 2)];

  const result = {
    benchmark: "build-3-routes",
    goalSeconds: 0.7,
    coldMs: cold.durationMs,
    runsMs: runs,
    medianMs,
    medianSeconds: Number((medianMs / 1000).toFixed(3)),
    machine: machineInfo(),
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
