import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveWeltConfig } from "welt/config";
import { startDevServer } from "welt/vite";
import { launchChrome } from "../../test/web/chrome.mjs";
import { createThreeRouteBenchApp, machineInfo } from "./fixture.mjs";

const dir = createThreeRouteBenchApp();
const chrome = await launchChrome();

try {
  const dev = await startDevServer(resolveWeltConfig(dir), { port: 0 });
  try {
    const page = await chrome.openPage(`${dev.url}/`);
    try {
      await page.waitFor(
        () =>
          document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
          Boolean(document.querySelector('[data-testid="count"]')),
      );
      for (let i = 0; i < 5; i++) {
        await page.clickText("Increment");
      }
      assert.equal(
        await page.evaluate(() => document.querySelector('[data-testid="count"]')?.textContent),
        "5",
      );
      await page.evaluate(() => {
        window.__BENCH_ALIVE__ = true;
      });

      const routeFile = join(dir, "app/index+server.tsx");
      const baseSrc = readFileSync(routeFile, "utf8");

      async function measureOneEdit(version) {
        const expected = `Bench Home v${version}`;
        // Register in-browser MutationObserver + rAF resolver BEFORE writing to disk!
        const waitPromise = page.evaluate((target) => {
          return new Promise((resolveDone) => {
            const check = () => {
              const h1 = document.querySelector('[data-testid="heading"]');
              if (h1 && h1.textContent === target) {
                requestAnimationFrame(() => resolveDone(performance.now()));
                return true;
              }
              return false;
            };
            if (check()) return;
            const obs = new MutationObserver(() => {
              if (check()) obs.disconnect();
            });
            obs.observe(document.body, { childList: true, subtree: true, characterData: true });
          });
        }, expected);

        // Give the evaluate microtask a moment to arm the MutationObserver.
        await new Promise((r) => setTimeout(r, 15));
        const t0 = performance.now();
        writeFileSync(routeFile, baseSrc.replace("v0", `v${version}`), "utf8");
        await waitPromise;
        const elapsedMs = performance.now() - t0;

        const checkState = await page.evaluate(() => ({
          count: document.querySelector('[data-testid="count"]')?.textContent,
          alive: window.__BENCH_ALIVE__,
        }));
        assert.equal(checkState.alive, true, "HMR reloaded page");
        assert.equal(checkState.count, "5", "HMR lost React state");
        return Math.round(elapsedMs * 100) / 100;
      }

      // 2 warmup saves + 10 measured saves
      await measureOneEdit(1);
      await measureOneEdit(2);
      const samples = [];
      for (let i = 3; i <= 12; i++) {
        samples.push(await measureOneEdit(i));
      }
      const sorted = [...samples].sort((a, b) => a - b);
      const medianMs = sorted[Math.floor(sorted.length / 2)];

      const result = {
        benchmark: "hmr-save-to-screen-web",
        goalMs: 40,
        stateKept: true,
        samplesMs: samples,
        medianMs,
        minMs: sorted[0],
        maxMs: sorted[sorted.length - 1],
        machine: machineInfo(),
      };
      console.log(JSON.stringify(result, null, 2));
    } finally {
      await page.close();
    }
  } finally {
    await dev.close();
  }
} finally {
  await chrome.close();
  rmSync(dir, { recursive: true, force: true });
}
