import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { findChromeExecutable, launchChrome } from "./chrome.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

function packPackage(pkgDir, destDir) {
  const out = execFileSync("npm", ["pack", "--pack-destination", destDir, "--silent"], {
    cwd: pkgDir,
    encoding: "utf8",
  }).trim();
  const filename = out.split(/\r?\n/).pop().trim();
  return join(destDir, filename);
}

function installPackedWelt(projectDir, weltTgz) {
  const nm = join(projectDir, "node_modules");
  mkdirSync(join(nm, ".bin"), { recursive: true });
  mkdirSync(join(nm, "welt"), { recursive: true });
  // Extract the exact packed welt tarball (verifies `files`, `exports`, `bin`, zero extra runtime deps).
  execFileSync("tar", ["-xzf", weltTgz, "--strip-components=1", "-C", join(nm, "welt")]);
  symlinkSync(join(nm, "welt/dist/cli/bin.js"), join(nm, ".bin/welt"));

  // Link peer & dev dependencies from repo root node_modules (offline, deterministic, zero network).
  const rootNm = join(REPO_ROOT, "node_modules");
  for (const dep of [
    "react",
    "react-dom",
    "vite",
    "typescript",
    "@types",
    "rolldown",
    "@rolldown",
    "postcss",
    "picomatch",
    "tinyglobby",
    "lightningcss",
    "fdir",
    "scheduler",
    "detect-libc",
  ]) {
    const src = join(rootNm, dep);
    const dst = join(nm, dep);
    if (existsSync(src) && !existsSync(dst)) {
      symlinkSync(src, dst, "dir");
    }
  }
  if (existsSync(join(rootNm, ".bin/tsc"))) {
    symlinkSync(join(rootNm, ".bin/tsc"), join(nm, ".bin/tsc"));
  }
}

function spawnJsonServer(binPath, args, cwd) {
  return new Promise((resolveSrv, rejectSrv) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      rejectSrv(new Error(`Server startup timed out. stdout=${stdout} stderr=${stderr}`));
    }, 20_000);

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
      const nl = stdout.indexOf("\n");
      if (nl >= 0) {
        clearTimeout(timer);
        const line = stdout.slice(0, nl).trim();
        try {
          const info = JSON.parse(line);
          resolveSrv({
            info,
            close: () =>
              new Promise((done) => {
                child.once("exit", () => done());
                child.kill("SIGTERM");
              }),
          });
        } catch (err) {
          child.kill();
          rejectSrv(new Error(`Invalid JSON from server: ${line} (${err.message})`));
        }
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      rejectSrv(new Error(`Server exited early (${code}): ${stderr}`));
    });
  });
}

const chromeSkip = findChromeExecutable()
  ? false
  : "Chrome or Chromium is not installed. Install Chrome/Chromium or set CHROME=/path/to/chrome, then run: npm run test:web:browser";

test("packed create-welt + packed welt: blank & tabs templates build, start, and work in Chrome, plus dev HMR keeps state", { skip: chromeSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-e2e-pack-"));
  const tarDir = join(workDir, "tarballs");
  const createExtractDir = join(workDir, "create-welt-pkg");
  mkdirSync(tarDir, { recursive: true });
  mkdirSync(createExtractDir, { recursive: true });

  const chrome = await launchChrome();

  try {
    // 1. Pack BOTH packages cleanly with `npm pack`.
    const weltTgz = packPackage(join(REPO_ROOT, "packages/welt"), tarDir);
    const createWeltTgz = packPackage(join(REPO_ROOT, "packages/create-welt"), tarDir);
    assert.ok(existsSync(weltTgz));
    assert.ok(existsSync(createWeltTgz));

    // Extract packed `create-welt` tarball to run its CLI binary directly.
    execFileSync("tar", ["-xzf", createWeltTgz, "--strip-components=1", "-C", createExtractDir]);
    const createBin = join(createExtractDir, "dist/bin.js");

    // === TEMPLATE 1: BLANK ===
    const blankDir = join(workDir, "app-blank");
    const blankCreateOut = execFileSync(
      process.execPath,
      [createBin, blankDir, "--template", "blank", "--welt-version", `file:${weltTgz}`, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(JSON.parse(blankCreateOut).code, "WELT_OK");
    installPackedWelt(blankDir, weltTgz);

    const blankWeltBin = join(blankDir, "node_modules/welt/dist/cli/bin.js");
    const blankTypes = JSON.parse(
      execFileSync(process.execPath, [blankWeltBin, "types", "--root", blankDir, "--json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(blankTypes.ok, true);

    const blankCheck = JSON.parse(
      execFileSync(process.execPath, [blankWeltBin, "check", "--root", blankDir, "--json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(blankCheck.ok, true, JSON.stringify(blankCheck.diagnostics));

    const blankBuild = JSON.parse(
      execFileSync(process.execPath, [blankWeltBin, "build", "--root", blankDir, "--json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(blankBuild.ok, true);
    assert.deepEqual(blankBuild.manifest.zeroJsPages, ["/about"]);

    const blankSrv = await spawnJsonServer(
      blankWeltBin,
      ["start", "--root", blankDir, "--port", "0", "--json"],
      blankDir,
    );
    try {
      const page = await chrome.openPage(`${blankSrv.info.url}/`);
      try {
        await page.waitFor(
          () =>
            document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
            document.querySelector("h1")?.textContent === "Welcome to Welt",
        );
        await page.clickText("Increment");
        await page.clickText("Increment");
        const count = await page.evaluate(
          () => document.querySelector('[data-testid="count"]')?.textContent,
        );
        assert.equal(count, "2");

        // Click to /notes and submit <Form>
        await page.clickText("Notes");
        await page.waitFor(() => document.querySelector("h1")?.textContent === "Notes");
        await page.fillInput('input[name="note"]', "Packed E2E note");
        await page.clickText("Save note");
        await page.waitFor(
          () =>
            document.querySelector('[data-testid="saved"]')?.textContent ===
            "Saved: Packed E2E note",
        );
        const listText = await page.evaluate(
          () => document.querySelector('[data-testid="notes-list"]')?.textContent ?? "",
        );
        assert.match(listText, /Packed E2E note/);

        // Click <Link href="/about"> from hydrated /notes -> zero-JS page must render (never blank!) with 0 scripts!
        await page.clickText("About");
        await page.waitFor(
          () =>
            window.location.pathname === "/about" &&
            document.querySelector("h1")?.textContent === "About",
        );
        const scriptCount = await page.evaluate(() => document.querySelectorAll("script").length);
        assert.equal(scriptCount, 0, "Zero-JS /about page must ship 0 script tags");

        // Verify /notes form also works WITHOUT JavaScript via plain HTTP POST
        const noJsRes = await fetch(`${blankSrv.info.url}/notes`, {
          method: "POST",
          headers: {
            origin: blankSrv.info.url,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "note=NoJsNote",
        });
        assert.equal(noJsRes.status, 200);
        assert.match(await noJsRes.text(), /NoJsNote/);

        // API route
        const health = await fetch(`${blankSrv.info.url}/api/health`);
        assert.deepEqual(await health.json(), { ok: true });

        assert.deepEqual(page.errors, [], `Chrome reported errors on blank: ${page.errors.join("; ")}`);
      } finally {
        await page.close();
      }
    } finally {
      await blankSrv.close();
    }

    // === TEMPLATE 2: TABS ===
    const tabsDir = join(workDir, "app-tabs");
    const tabsCreateOut = execFileSync(
      process.execPath,
      [createBin, tabsDir, "--template", "tabs", "--welt-version", `file:${weltTgz}`, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(JSON.parse(tabsCreateOut).code, "WELT_OK");
    installPackedWelt(tabsDir, weltTgz);

    const tabsWeltBin = join(tabsDir, "node_modules/welt/dist/cli/bin.js");
    const tabsCheck = JSON.parse(
      execFileSync(process.execPath, [tabsWeltBin, "check", "--root", tabsDir, "--json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(tabsCheck.ok, true, JSON.stringify(tabsCheck.diagnostics));

    const tabsBuild = JSON.parse(
      execFileSync(process.execPath, [tabsWeltBin, "build", "--root", tabsDir, "--json"], {
        encoding: "utf8",
      }),
    );
    assert.equal(tabsBuild.ok, true);

    const tabsSrv = await spawnJsonServer(
      tabsWeltBin,
      ["start", "--root", tabsDir, "--port", "0", "--json"],
      tabsDir,
    );
    try {
      const page = await chrome.openPage(`${tabsSrv.info.url}/`);
      try {
        await page.waitFor(
          () =>
            document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
            document.querySelector("h1")?.textContent === "Home tab",
        );
        await page.clickText("Bump home count");
        await page.clickText("Bump home count");
        assert.equal(
          await page.evaluate(() => document.querySelector('[data-testid="home-count"]')?.textContent),
          "2",
        );

        // Switch to Items tab, navigate to detail /items/2, go back
        await page.clickText("Items");
        await page.waitFor(() => window.location.pathname === "/items");
        await page.clickText("Leather welt");
        await page.waitFor(
          () =>
            window.location.pathname === "/items/2" &&
            document.body.textContent?.includes("Joins the upper to the sole."),
        );
        await page.clickText("Back to items");
        await page.waitFor(() => window.location.pathname === "/items");

        // Switch to Profile tab and submit <Form>
        await page.clickText("Profile");
        await page.waitFor(() => window.location.pathname === "/profile");
        await page.fillInput('input[name="name"]', "Grace");
        await page.clickText("Update name");
        await page.waitFor(
          () =>
            document.querySelector('[data-testid="profile-saved"]')?.textContent ===
            "Updated to Grace",
        );

        // Switch back to Home tab -> state MUST still be 2!
        await page.clickText("Home");
        await page.waitFor(() => window.location.pathname === "/");
        assert.equal(
          await page.evaluate(() => document.querySelector('[data-testid="home-count"]')?.textContent),
          "2",
          "Home tab React state must be preserved across tab switches",
        );

        // Open Settings sheet modal -> check dialog + own URL + dismiss with Escape
        await page.clickText("Settings");
        await page.waitFor(
          () =>
            window.location.pathname === "/settings" &&
            Boolean(document.querySelector('dialog[data-welt-sheet="true"]')),
        );
        await page.pressKey("Escape");
        await page.waitFor(
          () =>
            window.location.pathname === "/" &&
            !document.querySelector('dialog[data-welt-sheet="true"]'),
        );

        assert.deepEqual(page.errors, [], `Chrome reported errors on tabs: ${page.errors.join("; ")}`);
      } finally {
        await page.close();
      }
    } finally {
      await tabsSrv.close();
    }

    // === DEV SERVER FAST REFRESH STATE-KEPT CHECK IN CHROME ===
    const devSrv = await spawnJsonServer(
      blankWeltBin,
      ["dev", "--root", blankDir, "--port", "0", "--json"],
      blankDir,
    );
    try {
      const page = await chrome.openPage(`${devSrv.info.url}/`);
      try {
        await page.waitFor(
          () =>
            document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
            document.querySelector("h1")?.textContent === "Welcome to Welt",
        );
        await page.clickText("Increment");
        await page.clickText("Increment");
        await page.clickText("Increment");
        assert.equal(
          await page.evaluate(() => document.querySelector('[data-testid="count"]')?.textContent),
          "3",
        );

        // Mark window instance so we prove no full page reload occurred!
        await page.evaluate(() => {
          window.__WELT_NO_RELOAD_MARKER__ = "alive";
        });

        // Edit the route component file on disk -> Fast Refresh must update text AND keep count = 3!
        const routeFile = join(blankDir, "app/index+server.tsx");
        const before = readFileSync(routeFile, "utf8");
        writeFileSync(routeFile, before.replace("Counter value:", "Hot refreshed value:"), "utf8");

        await page.waitFor(
          () => document.body.textContent?.includes("Hot refreshed value:"),
          [],
          8000,
        );
        const stateAfter = await page.evaluate(() => ({
          count: document.querySelector('[data-testid="count"]')?.textContent,
          marker: window.__WELT_NO_RELOAD_MARKER__,
        }));
        assert.equal(stateAfter.marker, "alive", "HMR must NOT trigger a full page reload");
        assert.equal(stateAfter.count, "3", "React useState must be preserved across HMR save");
        assert.deepEqual(page.errors, [], `Chrome reported errors during dev HMR: ${page.errors.join("; ")}`);
      } finally {
        await page.close();
      }
    } finally {
      await devSrv.close();
    }
  } finally {
    await chrome.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});
