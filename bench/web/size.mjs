import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { resolveWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { buildProject } from "welt/vite";
import { launchChrome } from "../../test/web/chrome.mjs";
import { createThreeRouteBenchApp, machineInfo } from "./fixture.mjs";

const dir = createThreeRouteBenchApp();
const chrome = await launchChrome();

try {
  const cfg = resolveWeltConfig(dir, { web: { adapter: "node", skewProtection: false } });
  await buildProject(cfg);

  const srv = await startBuiltServer(cfg, { port: 0 });
  try {
    const page = await chrome.openPage();
    const loadedJsUrls = new Set();
    await page.cdp("Network.enable");

    // Track every JS response actually fetched by Chrome when loading `/`!
    const origListener = page.cdp;
    const reqUrls = new Map();
    const clientDir = join(dir, "dist/client");

    await page.goto(`${srv.url}/`);
    await page.waitFor(() => Boolean(document.querySelector('[data-testid="count"]')));

    // Collect every JS asset loaded by `/` via PerformanceResourceTiming in the browser!
    const resourcePaths = await page.evaluate(() => {
      return performance
        .getEntriesByType("resource")
        .filter((e) => e.name.endsWith(".js") || e.name.endsWith(".mjs"))
        .map((e) => new URL(e.name).pathname);
    });
    for (const p of resourcePaths) loadedJsUrls.add(p);

    // Also count any inline <script> bytes on `/`.
    const inlineBytes = await page.evaluate(() => {
      return [...document.querySelectorAll("script:not([src])")].reduce(
        (sum, el) => sum + new TextEncoder().encode(el.textContent ?? "").byteLength,
        0,
      );
    });

    await page.close();

    const files = [];
    let totalRaw = inlineBytes;
    let totalGzip = inlineBytes > 0 ? gzipSync(Buffer.alloc(inlineBytes)).byteLength : 0;
    // Actually measure real gzip of exact inline script text!
    const resHtml = await (await fetch(`${srv.url}/`)).text();
    const inlineTexts = [...resHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
      .filter((m) => !/\bsrc=/.test(m[0]))
      .map((m) => m[1]);
    const inlineBuf = Buffer.from(inlineTexts.join("\n"), "utf8");
    totalRaw = inlineBuf.byteLength;
    totalGzip = inlineBuf.byteLength > 0 ? gzipSync(inlineBuf, { level: 9 }).byteLength : 0;

    for (const rel of [...loadedJsUrls].sort()) {
      const buf = readFileSync(join(clientDir, rel.replace(/^\/+/, "")));
      const gz = gzipSync(buf, { level: 9 }).byteLength;
      totalRaw += buf.byteLength;
      totalGzip += gz;
      files.push({ file: rel, rawBytes: buf.byteLength, gzipBytes: gz });
    }

    const result = {
      benchmark: "js-for-root-3-routes",
      goalKbGzip: 65,
      totalRawBytes: totalRaw,
      totalGzipBytes: totalGzip,
      totalKbGzip: Number((totalGzip / 1024).toFixed(2)),
      inlineRawBytes: inlineBuf.byteLength,
      inlineGzipBytes: inlineBuf.byteLength > 0 ? gzipSync(inlineBuf, { level: 9 }).byteLength : 0,
      files,
      machine: machineInfo(),
    };
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await srv.close();
  }
} finally {
  await chrome.close();
  rmSync(dir, { recursive: true, force: true });
}
