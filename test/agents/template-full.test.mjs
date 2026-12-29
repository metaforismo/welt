import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromeSkipReason } from "../env.mjs";

const tplSkip = chromeSkipReason("node --test test/agents/template-full.test.mjs");

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const CORDWAIN_PKG_DIR = resolve(REPO_ROOT, "../cordwain/packages/cordwain");

function packPackage(pkgDir, destDir) {
  const out = execFileSync("npm", ["pack", "--pack-destination", destDir, "--silent"], {
    cwd: pkgDir,
    encoding: "utf8",
  }).trim();
  const filename = out.split(/\r?\n/).pop().trim();
  return join(destDir, filename);
}

function runBin(binPath, args, cwd) {
  return new Promise((resolveRes, rejectRes) => {
    const child = spawn(process.execPath, [binPath, ...args], {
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

function installFromTarballs(projectDir, weltTgz, cordwainTgz) {
  const nm = join(projectDir, "node_modules");
  mkdirSync(join(nm, ".bin"), { recursive: true });
  mkdirSync(join(nm, "welt"), { recursive: true });
  execFileSync("tar", ["-xzf", weltTgz, "--strip-components=1", "-C", join(nm, "welt")]);
  symlinkSync(join(nm, "welt/dist/cli/bin.js"), join(nm, ".bin/welt"));

  if (cordwainTgz) {
    mkdirSync(join(nm, "cordwain"), { recursive: true });
    execFileSync("tar", ["-xzf", cordwainTgz, "--strip-components=1", "-C", join(nm, "cordwain")]);
  }

  const rootNm = join(REPO_ROOT, "node_modules");
  for (const dep of [
    "react",
    "react-dom",
    "react-reconciler",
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

test("create-welt --template full with packed Cordwain tarball goes from empty folder to green welt check && welt test && welt verify", { skip: tplSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-full-tpl-"));
  const tarDir = join(workDir, "tarballs");
  const createExtractDir = join(workDir, "create-welt");
  mkdirSync(tarDir, { recursive: true });
  mkdirSync(createExtractDir, { recursive: true });

  try {
    const t0 = performance.now();
    const weltTgz = packPackage(join(REPO_ROOT, "packages/welt"), tarDir);
    const createTgz = packPackage(join(REPO_ROOT, "packages/create-welt"), tarDir);
    const hasCordwain = existsSync(join(CORDWAIN_PKG_DIR, "package.json"));
    const cordwainTgz = hasCordwain ? packPackage(CORDWAIN_PKG_DIR, tarDir) : null;

    execFileSync("tar", ["-xzf", createTgz, "--strip-components=1", "-C", createExtractDir]);
    const createBin = join(createExtractDir, "dist/bin.js");

    const appDir = join(workDir, "workshop-app");
    const scaffoldArgs = [
      appDir,
      "--template",
      "full",
      "--welt-version",
      `file:${weltTgz}`,
      ...(cordwainTgz ? ["--cordwain-version", `file:${cordwainTgz}`] : []),
      "--json",
    ];
    const scaffoldRes = await runBin(createBin, scaffoldArgs, workDir);
    assert.equal(scaffoldRes.status, 0, `create-welt failed: ${scaffoldRes.stderr}\n${scaffoldRes.stdout}`);
    const scaffoldJson = JSON.parse(scaffoldRes.stdout.trim());
    assert.equal(scaffoldJson.ok, true);
    assert.equal(scaffoldJson.template, "full");

    installFromTarballs(appDir, weltTgz, cordwainTgz);
    const weltBin = join(appDir, "node_modules/.bin/welt");

    // 1. welt check -> welt test -> welt verify directly from fresh scaffold (no prior welt build required!)
    const tCheck = performance.now();
    const checkRes = await runBin(weltBin, ["check", "--json"], appDir);
    const checkMs = Math.round(performance.now() - tCheck);
    assert.equal(checkRes.status, 0, `welt check failed: ${checkRes.stderr}\n${checkRes.stdout}`);
    const checkJson = JSON.parse(checkRes.stdout.trim());
    assert.equal(checkJson.ok, true);
    assert.equal(checkJson.diagnostics.length, 0, `Unexpected check diagnostics: ${JSON.stringify(checkJson.diagnostics)}`);

    // 2. welt test (auto-starts dev server when dist/ is absent)
    const tTest = performance.now();
    const testRes = await runBin(weltBin, ["test", "--json"], appDir);
    const testMs = Math.round(performance.now() - tTest);
    assert.equal(testRes.status, 0, `welt test failed: ${testRes.stderr}\n${testRes.stdout}`);
    const testJson = JSON.parse(testRes.stdout.trim());
    assert.equal(testJson.ok, true);
    assert.equal(testJson.passed, 2);
    assert.equal(testJson.failed, 0);

    // 3. welt verify (all 4 routes across all 9 profiles against live dev server)
    const tVerify = performance.now();
    const verifyRes = await runBin(weltBin, ["verify", "--json"], appDir);
    const verifyMs = Math.round(performance.now() - tVerify);
    assert.equal(verifyRes.status, 0, `welt verify failed:\n${verifyRes.stdout}\n${verifyRes.stderr}`);
    const verifyJson = JSON.parse(verifyRes.stdout.trim());
    assert.equal(verifyJson.ok, true);
    assert.equal(verifyJson.findings.length, 0, `Verify findings:\n${JSON.stringify(verifyJson.findings, null, 2)}`);
    assert.equal(verifyJson.routes.length, 4);

    // 4. welt build also succeeds cleanly
    const tBuild = performance.now();
    const buildRes = await runBin(weltBin, ["build", "--json"], appDir);
    const buildMs = Math.round(performance.now() - tBuild);
    assert.equal(buildRes.status, 0, `welt build failed: ${buildRes.stderr}\n${buildRes.stdout}`);

    const totalMs = Math.round(performance.now() - t0);
    const load = loadavg().map((n) => Number(n.toFixed(2)));
    console.log(
      JSON.stringify({
        metric: "full-template-e2e",
        cordwainInstalledFromTarball: Boolean(cordwainTgz),
        checkMs,
        testMs,
        verifyMs,
        buildMs,
        totalMs,
        load,
      }),
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("create-welt --template full falls back to plain CSS cleanly when Cordwain is not provided", { skip: tplSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-full-plain-"));
  const tarDir = join(workDir, "tarballs");
  const createExtractDir = join(workDir, "create-welt");
  mkdirSync(tarDir, { recursive: true });
  mkdirSync(createExtractDir, { recursive: true });

  try {
    const weltTgz = packPackage(join(REPO_ROOT, "packages/welt"), tarDir);
    const createTgz = packPackage(join(REPO_ROOT, "packages/create-welt"), tarDir);
    execFileSync("tar", ["-xzf", createTgz, "--strip-components=1", "-C", createExtractDir]);
    const createBin = join(createExtractDir, "dist/bin.js");

    const appDir = join(workDir, "plain-app");
    const scaffoldRes = await runBin(
      createBin,
      [appDir, "--template", "full", "--welt-version", `file:${weltTgz}`, "--json"],
      workDir,
    );
    assert.equal(scaffoldRes.status, 0, `create-welt failed: ${scaffoldRes.stderr}\n${scaffoldRes.stdout}`);
    installFromTarballs(appDir, weltTgz, null);
    const weltBin = join(appDir, "node_modules/.bin/welt");

    const checkRes = await runBin(weltBin, ["check", "--json"], appDir);
    assert.equal(checkRes.status, 0, `plain welt check failed: ${checkRes.stderr}\n${checkRes.stdout}`);
    const testRes = await runBin(weltBin, ["test", "--json"], appDir);
    assert.equal(testRes.status, 0, `plain welt test failed: ${testRes.stderr}\n${testRes.stdout}`);
    const testJson = JSON.parse(testRes.stdout.trim());
    assert.equal(testJson.ok, true);
    assert.equal(testJson.passed, 2);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
