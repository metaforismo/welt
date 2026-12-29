import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { resolveWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { buildProject, startDevServer } from "welt/vite";
import { launchChrome } from "../../test/web/chrome.mjs";
import { machineInfo } from "./fixture.mjs";

const SHOP_ROOT = resolve(import.meta.dirname, "../../examples/shop");
const dataDir = mkdtempSync(join(tmpdir(), "welt-bench-shop-"));
process.env.SHOP_DATA_DIR = dataDir;
process.env.SHOP_RECOMMEND_DELAY_MS = "10";

const cfg = resolveWeltConfig(SHOP_ROOT, {
  routesDir: "app",
  web: {
    defaultRenderMode: "server",
    adapter: "node",
    siteUrl: "http://127.0.0.1:3000",
    skewProtection: false,
  },
});

const chrome = await launchChrome();

try {
  // 1. Build time (cold + median of 5 runs)
  const coldBuild = await buildProject(cfg);
  const buildRuns = [];
  for (let i = 0; i < 5; i++) {
    const r = await buildProject(cfg);
    buildRuns.push(r.durationMs);
  }
  const sortedBuilds = [...buildRuns].sort((a, b) => a - b);
  const medianBuildMs = sortedBuilds[Math.floor(sortedBuilds.length / 2)];

  // 2. JS per route + TTFB on built production server
  const srv = await startBuiltServer(cfg, { port: 0 });
  const clientDir = join(SHOP_ROOT, "dist/client");
  const routesToMeasure = [
    "/en",
    "/en/products/goodyear-boot",
    "/en/search?q=boot",
    "/en/cart",
    "/en/sign-in",
    "/en/manifesto",
  ];

  const perRoute = [];
  try {
    for (const route of routesToMeasure) {
      // TTFB: 1 warmup + median of 7 requests
      await (await fetch(`${srv.url}${route}`)).text();
      const ttfbSamples = [];
      for (let i = 0; i < 7; i++) {
        const t0 = performance.now();
        const res = await fetch(`${srv.url}${route}`);
        const reader = res.body?.getReader();
        if (reader) {
          await reader.read();
          const firstByteMs = performance.now() - t0;
          ttfbSamples.push(Math.round(firstByteMs * 100) / 100);
          while (!(await reader.read()).done) {}
        } else {
          ttfbSamples.push(Math.round((performance.now() - t0) * 100) / 100);
        }
      }
      const sortedTtfb = [...ttfbSamples].sort((a, b) => a - b);
      const medianTtfbMs = sortedTtfb[Math.floor(sortedTtfb.length / 2)];

      // JS transferred for this route in Chrome
      const page = await chrome.openPage();
      let jsRawBytes = 0;
      let jsGzipBytes = 0;
      let scriptTags = 0;
      let jsFiles = [];
      try {
        await page.goto(`${srv.url}${route}`);
        await new Promise((r) => setTimeout(r, 80));
        scriptTags = await page.evaluate(() => document.querySelectorAll("script").length);
        const resourcePaths = await page.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .filter((e) => e.name.endsWith(".js") || e.name.endsWith(".mjs"))
            .map((e) => new URL(e.name).pathname),
        );
        const unique = [...new Set(resourcePaths)].sort();
        jsFiles = unique;
        for (const rel of unique) {
          const buf = readFileSync(join(clientDir, rel.replace(/^\/+/, "")));
          jsRawBytes += buf.byteLength;
          jsGzipBytes += gzipSync(buf, { level: 9 }).byteLength;
        }
        const htmlText = await (await fetch(`${srv.url}${route}`)).text();
        const inlineTexts = [...htmlText.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
          .filter((m) => !/\bsrc=/.test(m[0]))
          .map((m) => m[1]);
        const inlineBuf = Buffer.from(inlineTexts.join("\n"), "utf8");
        if (inlineBuf.byteLength > 0) {
          jsRawBytes += inlineBuf.byteLength;
          jsGzipBytes += gzipSync(inlineBuf, { level: 9 }).byteLength;
        }
      } finally {
        await page.close();
      }

      perRoute.push({
        route,
        scriptTags,
        jsRawBytes,
        jsGzipBytes,
        jsKbGzip: Number((jsGzipBytes / 1024).toFixed(2)),
        jsFiles,
        medianTtfbMs,
      });
    }
  } finally {
    await srv.close();
  }

  // 3. Save to screen (HMR) on the shop in Chrome
  const targetFile = join(SHOP_ROOT, "app/[lang]/search+server.tsx");
  const originalSource = readFileSync(targetFile, "utf8");
  let hmrResult;
  const dev = await startDevServer(cfg, { port: 0 });
  try {
    const page = await chrome.openPage(`${dev.url}/en/search`);
    try {
      await page.waitFor(
        () =>
          document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
          Boolean(document.querySelector('input[name="q"]')),
        [],
        12_000,
      );
      await page.fillInput('input[name="q"]', "kept-during-hmr");
      await page.evaluate(() => {
        window.__SHOP_HMR_ALIVE__ = true;
      });

      async function measureSave(v) {
        const marker = `Search catalog v${v}`;
        const waitPromise = page.evaluate((expected) => {
          return new Promise((resolveDone) => {
            const check = () => {
              const h1 = document.querySelector("h1");
              if (h1 && h1.textContent?.includes(expected)) {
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
        }, marker);
        await new Promise((r) => setTimeout(r, 20));
        const t0 = performance.now();
        writeFileSync(
          targetFile,
          originalSource.replace("<h1>{copy.searchHeading}</h1>", `<h1>{copy.searchHeading} v${v}</h1>`),
          "utf8",
        );
        await waitPromise;
        const elapsed = performance.now() - t0;
        const check = await page.evaluate(() => ({
          alive: window.__SHOP_HMR_ALIVE__,
          val: document.querySelector('input[name="q"]')?.value,
        }));
        assert.equal(check.alive, true, "HMR reloaded page");
        assert.equal(check.val, "kept-during-hmr", "HMR lost input state");
        return Math.round(elapsed * 100) / 100;
      }

      // 2 warmup + 7 measured saves
      await measureSave(1);
      await measureSave(2);
      const samples = [];
      for (let i = 3; i <= 9; i++) {
        samples.push(await measureSave(i));
      }
      const sorted = [...samples].sort((a, b) => a - b);
      hmrResult = {
        samplesMs: samples,
        medianMs: sorted[Math.floor(sorted.length / 2)],
        minMs: sorted[0],
        maxMs: sorted[sorted.length - 1],
      };
    } finally {
      writeFileSync(targetFile, originalSource, "utf8");
      await page.close();
    }
  } finally {
    await dev.close();
  }

  console.log(
    JSON.stringify(
      {
        benchmark: "shop-end-to-end",
        build: {
          coldMs: coldBuild.durationMs,
          runsMs: buildRuns,
          medianMs: medianBuildMs,
          medianSeconds: Number((medianBuildMs / 1000).toFixed(3)),
        },
        perRoute,
        hmr: hmrResult,
        machine: machineInfo(),
      },
      null,
      2,
    ),
  );
} finally {
  await chrome.close();
  rmSync(dataDir, { recursive: true, force: true });
}
