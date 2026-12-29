import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { transformWithOxc } from "vite";
import { WELT_ERROR_CATALOG } from "welt/errors";
import { launchCdpBrowser } from "welt/test";
import { verifyProject } from "welt/verify";
import { chromeSkipReason, layoutWasmSkipReason } from "../env.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const DOCS_DIR = join(REPO_ROOT, "docs");
const SITE_DIR = join(REPO_ROOT, "site");
const WELT_BIN = join(REPO_ROOT, "packages/welt/dist/cli/bin.js");

const TASK_DOCS = [
  "start.md",
  "routes.md",
  "data.md",
  "forms.md",
  "sessions.md",
  "streaming.md",
  "caching.md",
  "deploying.md",
  "testing.md",
  "verify.md",
  "drive-and-mcp.md",
  "storage-and-sync.md",
  "phone.md",
  "cli.md",
  "benchmarks.md",
  "coming-from-other-frameworks.md",
];

function extractCodeBlocks(markdown) {
  const blocks = [];
  const re = /```(tsx|ts|mjs|js)(?:\s+[^\n]*)?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(markdown)) !== null) {
    blocks.push({ lang: m[1], code: m[2] });
  }
  return blocks;
}

function runCli(args, cwd) {
  return new Promise((resolveRes, rejectRes) => {
    const child = spawn(process.execPath, [WELT_BIN, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c) => (stderr += c.toString("utf8")));
    child.once("error", rejectRes);
    child.once("exit", (status) => resolveRes({ status, stdout, stderr }));
  });
}

function collectCodesFromSource(dirOrFile, outSet) {
  if (!existsSync(dirOrFile)) return;
  const entries = readdirSync(dirOrFile, { withFileTypes: true });
  for (const e of entries) {
    const full = join(dirOrFile, e.name);
    if (e.isDirectory()) {
      collectCodesFromSource(full, outSet);
    } else if (e.isFile() && /\.(ts|tsx)$/.test(e.name)) {
      const src = readFileSync(full, "utf8");
      for (const m of src.matchAll(/\b(WELT_(?:ERR|WARN)_[A-Z0-9_]+)\b/g)) {
        outSet.add(m[1]);
      }
    }
  }
}

function startStaticFileServer(rootDir) {
  const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
  };
  return new Promise((resolveSrv, rejectSrv) => {
    const server = createServer((req, res) => {
      const pathname = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
      const clean = pathname.replace(/^\/+|\/+$/g, "");
      const candidates = clean
        ? [join(rootDir, clean), join(rootDir, clean, "index.html")]
        : [join(rootDir, "index.html")];
      let chosen = null;
      for (const c of candidates) {
        if (existsSync(c) && !readdirSyncSafe(c)) {
          chosen = c;
          break;
        }
      }
      if (!chosen) {
        res.statusCode = 404;
        res.setHeader("content-type", "text/html; charset=utf-8");
        const nf = join(rootDir, "404.html");
        res.end(existsSync(nf) ? readFileSync(nf) : "Not found");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", mimeTypes[extname(chosen)] ?? "application/octet-stream");
      res.end(readFileSync(chosen));
    });
    server.once("error", rejectSrv);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolveSrv({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

function readdirSyncSafe(p) {
  try {
    readdirSync(p);
    return true;
  } catch {
    return false;
  }
}

test("every TS/TSX/JS code block across all 16 task documentation pages executes cleanly", async (t) => {
  const wasmSkip = layoutWasmSkipReason();
  const runDir = join(REPO_ROOT, ".welt-docs-all-tmp");
  mkdirSync(runDir, { recursive: true });
  try {
    let executed = 0;
    for (const file of TASK_DOCS) {
      if (file === "phone.md" && wasmSkip) continue;
      const abs = join(DOCS_DIR, file);
      assert.ok(existsSync(abs), `Missing doc page: docs/${file}`);
      const md = readFileSync(abs, "utf8");
      const blocks = extractCodeBlocks(md);
      assert.ok(blocks.length >= 1, `Expected at least one executable code block in docs/${file}`);

      for (let idx = 0; idx < blocks.length; idx++) {
        const block = blocks[idx];
        const filename = `${file.replace(".md", "")}-${idx}.${block.lang}`;
        const lang = block.lang === "mjs" ? "js" : block.lang;
        const transformed = await transformWithOxc(block.code, filename, {
          lang,
          jsx: { runtime: "automatic", development: false },
        });
        const mjsFile = join(runDir, `${file.replace(".md", "")}-${idx}.mjs`);
        writeFileSync(mjsFile, transformed.code, "utf8");
        await import(`${pathToFileURL(mjsFile).href}?n=${executed++}`);
      }
    }
    if (wasmSkip) {
      t.skip(wasmSkip);
    } else {
      assert.ok(executed >= TASK_DOCS.length + 1, `Expected all blocks executed, ran ${executed}`);
    }
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
});

test("every stable error code has a documentation page, and AGENTS.md + llms.txt stay under 2,000 tokens", () => {
  const allCodes = new Set(WELT_ERROR_CATALOG.map((e) => e.code));
  for (const sub of ["test", "verify", "drive", "mcp", "data", "cli"]) {
    collectCodesFromSource(join(REPO_ROOT, "packages/welt/src", sub), allCodes);
  }
  assert.ok(allCodes.size >= 70, `Expected full set of Welt error codes, found ${allCodes.size}`);

  const indexMd = readFileSync(join(DOCS_DIR, "errors/index.md"), "utf8");
  for (const code of allCodes) {
    const pagePath = join(DOCS_DIR, "errors", `${code}.md`);
    assert.ok(existsSync(pagePath), `Missing error page: docs/errors/${code}.md`);
    const page = readFileSync(pagePath, "utf8");
    assert.ok(page.includes(`# ${code}`), `Error page ${code} must have heading # ${code}`);
    assert.match(page, /## Reason/, `Error page ${code} must include ## Reason`);
    assert.match(page, /## Fix/, `Error page ${code} must include ## Fix`);
    assert.ok(indexMd.includes(code), `docs/errors/index.md must link ${code}`);
  }

  for (const rel of ["AGENTS.md", "packages/welt/AGENTS.md", "llms.txt"]) {
    const abs = join(REPO_ROOT, rel);
    assert.ok(existsSync(abs), `Missing ${rel}`);
    const text = readFileSync(abs, "utf8");
    const approxTokens = Math.ceil(text.length / 4);
    assert.ok(approxTokens < 2000, `${rel} must be under 2,000 tokens, got ~${approxTokens}`);
  }

  const llmsBuf = readFileSync(join(REPO_ROOT, "llms.txt"));
  assert.ok(llmsBuf.byteLength < 6 * 1024, `llms.txt must be < 6 kB, got ${llmsBuf.byteLength} B`);
  const llmsText = llmsBuf.toString("utf8");
  for (const doc of TASK_DOCS) {
    assert.ok(llmsText.includes(`docs/${doc}`), `llms.txt must link docs/${doc}`);
  }
  assert.ok(llmsText.includes("docs/errors/index.md"), "llms.txt must link docs/errors/index.md");
});

test("site/ builds with Welt static adapter, ships zero JS on doc pages, supports offline search, and passes welt verify", { skip: chromeSkipReason("node --test test/agents/docs-and-site.test.mjs") }, async () => {
  // 1. welt check on site/
  const checkRes = await runCli(["check", "--json"], SITE_DIR);
  assert.equal(checkRes.status, 0, `site welt check failed:\n${checkRes.stdout}\n${checkRes.stderr}`);
  const checkJson = JSON.parse(checkRes.stdout.trim());
  assert.equal(checkJson.ok, true);
  assert.equal(checkJson.diagnostics.length, 0, `site check diagnostics: ${JSON.stringify(checkJson.diagnostics)}`);

  // 2. welt build --adapter static on site/
  const buildRes = await runCli(["build", "--adapter", "static", "--json"], SITE_DIR);
  assert.equal(buildRes.status, 0, `site welt build failed:\n${buildRes.stdout}\n${buildRes.stderr}`);
  const buildJson = JSON.parse(buildRes.stdout.trim());
  assert.equal(buildJson.ok, true);
  assert.equal(buildJson.adapter, "static");

  const staticDir = join(SITE_DIR, "dist/static");
  const zeroJsPaths = [
    "index.html",
    "docs/start/index.html",
    "docs/benchmarks/index.html",
    "docs/verify/index.html",
    "errors/index.html",
    "errors/WELT_ERR_CSRF/index.html",
    "errors/WELT_ERR_VERIFY_CONTRAST/index.html",
  ];
  for (const rel of zeroJsPaths) {
    const abs = join(staticDir, rel);
    assert.ok(existsSync(abs), `Missing static HTML output: dist/static/${rel}`);
    const html = readFileSync(abs, "utf8");
    assert.equal(
      /<script\b/i.test(html),
      false,
      `Expected 0 <script> tags on zero-JS static page dist/static/${rel}`,
    );
    assert.equal(
      /gradient\(/i.test(html),
      false,
      `Expected no CSS gradients on dist/static/${rel}`,
    );
  }

  // 3. Offline search in real Chrome with network offline
  const server = await startStaticFileServer(staticDir);
  const browser = await launchCdpBrowser();
  try {
    const page = await browser.openPage({ width: 1280, height: 800 });
    try {
      await page.goto(`${server.url}/search`, { timeoutMs: 15_000 });
      await page.evaluate(`new Promise((resolve) => {
        const root = document.getElementById("welt-root");
        const check = () => root && root.hasAttribute("data-welt-hydrated");
        if (check()) return resolve(true);
        const obs = new MutationObserver(() => {
          if (check()) { obs.disconnect(); resolve(true); }
        });
        obs.observe(document.documentElement, { attributes: true, subtree: true });
        setTimeout(() => { obs.disconnect(); resolve(false); }, 5000);
      })`);

      // Shut down the HTTP server AND switch Chrome offline before searching!
      await server.close();
      await page.setNetworkThrottling("offline");
      const reqCountBefore = page.networkRequests.filter((r) => !r.url.endsWith("/favicon.ico")).length;

      // Type query into search input
      await page.evaluate(`(() => {
        const input = document.getElementById("site-search");
        input.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(input, "WELT_ERR_CSRF");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);

      const csrfText = await page.evaluate(`document.querySelector("main").innerText`);
      const guideCount = readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md")).length;
      const errorCount = readdirSync(join(DOCS_DIR, "errors")).filter((f) =>
        /^WELT_(?:ERR|WARN)_.*\.md$/.test(f),
      ).length;
      const expectedTotal = guideCount + errorCount;
      assert.ok(csrfText.includes("WELT_ERR_CSRF"), "Offline search should find WELT_ERR_CSRF");
      assert.ok(csrfText.includes("Sessions and middleware"), "Offline search should also find sessions guide mentioning WELT_ERR_CSRF");
      assert.match(
        csrfText,
        new RegExp(`Showing [1-4] of ${expectedTotal}\\b`),
        `Expected narrowed offline results out of ${expectedTotal}, got: ${csrfText.slice(0, 320)}`,
      );

      // Filter to Guides and search for "IndexedDB"
      await page.evaluate(`(() => {
        const buttons = [...document.querySelectorAll("button")];
        const guidesBtn = buttons.find((b) => b.textContent.trim() === "Guides");
        guidesBtn.click();
        const input = document.getElementById("site-search");
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
        setter.call(input, "IndexedDB");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })()`);

      const guideText = await page.evaluate(`document.querySelector("main").innerText`);
      assert.ok(
        guideText.includes("Local storage and sync"),
        `Offline search should find storage-and-sync guide, got: ${guideText.slice(0, 250)}`,
      );
      const reqCountAfter = page.networkRequests.filter((r) => !r.url.endsWith("/favicon.ico")).length;
      assert.equal(
        reqCountAfter,
        reqCountBefore,
        `Offline search must not issue any network requests (saw ${JSON.stringify(page.networkRequests.slice(reqCountBefore))})`,
      );
    } finally {
      await page.close();
    }
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }

  // 4. welt verify auto-discovers all 5 route templates (using staticPages from dist/manifest.json) across all 9 profiles -> 0 findings!
  const verifyRes = await verifyProject({ root: SITE_DIR });
  assert.equal(
    verifyRes.ok,
    true,
    `site welt verify failed:\n${JSON.stringify(verifyRes.findings, null, 2)}`,
  );
  assert.equal(verifyRes.findings.length, 0);
  assert.equal(verifyRes.routes.length, 5, `Expected 5 site route templates verified, got ${verifyRes.routes.map((r) => r.route).join(", ")}`);
});
