import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const SCRIPT_SRC = join(REPO_ROOT, "scripts/build-layout.mjs");

function makeFakeBin(dir, name, body) {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`, "utf8");
  chmodSync(path, 0o755);
  return path;
}

function makeTempLayoutRepo() {
  const root = mkdtempSync(join(tmpdir(), "welt-layout-script-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  mkdirSync(join(root, "crates/layout/src"), { recursive: true });
  if (existsSync(SCRIPT_SRC)) {
    cpSync(SCRIPT_SRC, join(root, "scripts/build-layout.mjs"));
  }
  writeFileSync(join(root, "crates/layout/Cargo.toml"), '[package]\nname = "welt-layout"\n', "utf8");
  writeFileSync(join(root, "crates/layout/src/lib.rs"), "pub fn ok() {}\n", "utf8");
  return root;
}

test("build:layout prints a two-line install message when Rust is missing", () => {
  const root = makeTempLayoutRepo();
  const emptyBin = mkdtempSync(join(tmpdir(), "welt-empty-bin-"));
  try {
    const res = spawnSync(process.execPath, [join(root, "scripts/build-layout.mjs")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: emptyBin },
    });
    assert.notEqual(res.status, 0);
    const lines = res.stderr.trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, 2, `Expected 2 lines on stderr, got:\n${res.stderr}`);
    assert.match(res.stderr, /rustup/i);
    assert.match(res.stderr, /wasm32-unknown-unknown/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(emptyBin, { recursive: true, force: true });
  }
});

test("build:layout prints a two-line install message when wasm32-unknown-unknown is missing", () => {
  const root = makeTempLayoutRepo();
  const fakeBin = mkdtempSync(join(tmpdir(), "welt-fake-bin-"));
  try {
    makeFakeBin(fakeBin, "cargo", 'console.log("cargo 1.90.0");');
    makeFakeBin(fakeBin, "rustc", 'console.log("rustc 1.90.0");');
    makeFakeBin(fakeBin, "rustup", 'console.log("aarch64-apple-darwin");');
    const res = spawnSync(process.execPath, [join(root, "scripts/build-layout.mjs")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: fakeBin },
    });
    assert.notEqual(res.status, 0);
    const lines = res.stderr.trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, 2, `Expected 2 lines on stderr, got:\n${res.stderr}`);
    assert.match(res.stderr, /rustup target add wasm32-unknown-unknown/);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(fakeBin, { recursive: true, force: true });
  }
});

test("build:layout does nothing when welt_layout.wasm is newer than all sources", () => {
  const root = makeTempLayoutRepo();
  const fakeBin = mkdtempSync(join(tmpdir(), "welt-fake-bin-"));
  try {
    const distDir = join(root, "crates/layout/dist");
    mkdirSync(distDir, { recursive: true });
    const wasmFile = join(distDir, "welt_layout.wasm");
    writeFileSync(wasmFile, new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    const future = new Date(Date.now() + 60_000);
    utimesSync(wasmFile, future, future);

    makeFakeBin(fakeBin, "cargo", 'console.error("cargo must not run"); process.exit(99);');
    const res = spawnSync(process.execPath, [join(root, "scripts/build-layout.mjs")], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, PATH: fakeBin },
    });
    assert.equal(res.status, 0, `Expected exit 0, got ${res.status}: ${res.stderr}`);
    assert.match(res.stdout, /up to date/i);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(fakeBin, { recursive: true, force: true });
  }
});
