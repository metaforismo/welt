import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const crateDir = join(repoRoot, "crates", "layout");
const distDir = join(crateDir, "dist");
const outWasm = join(distDir, "welt_layout.wasm");
const targetDir = process.env.CARGO_TARGET_DIR
  ? resolve(process.env.CARGO_TARGET_DIR)
  : join(crateDir, "target");

function newestSourceMtime(dir, acc = 0) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      acc = newestSourceMtime(full, acc);
    } else if (entry.isFile()) {
      const mtime = statSync(full).mtimeMs;
      if (mtime > acc) acc = mtime;
    }
  }
  return acc;
}

function getMaxSourceMtime() {
  let max = 0;
  for (const file of ["Cargo.toml", "Cargo.lock"]) {
    const full = join(crateDir, file);
    if (existsSync(full)) {
      const mtime = statSync(full).mtimeMs;
      if (mtime > max) max = mtime;
    }
  }
  return newestSourceMtime(join(crateDir, "src"), max);
}

function hasCommand(cmd, args = ["--version"]) {
  const res = spawnSync(cmd, args, { stdio: "ignore" });
  return !res.error && res.status === 0;
}

function printMissingRust() {
  process.stderr.write(
    "Rust (cargo and rustc) is not installed.\n" +
      "Install Rust from https://rustup.rs and run: rustup target add wasm32-unknown-unknown\n",
  );
}

function printMissingTarget() {
  process.stderr.write(
    "The Rust target wasm32-unknown-unknown is not installed.\n" +
      "Run: rustup target add wasm32-unknown-unknown\n",
  );
}

if (existsSync(outWasm)) {
  const outMtime = statSync(outWasm).mtimeMs;
  const srcMtime = getMaxSourceMtime();
  if (outMtime >= srcMtime && statSync(outWasm).size > 0) {
    process.stdout.write("crates/layout/dist/welt_layout.wasm is up to date.\n");
    process.exit(0);
  }
}

if (!hasCommand("cargo") || !hasCommand("rustc")) {
  printMissingRust();
  process.exit(1);
}

const rustupCheck = spawnSync("rustup", ["target", "list", "--installed"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
if (!rustupCheck.error && rustupCheck.status === 0) {
  const installed = rustupCheck.stdout.split(/\r?\n/).map((line) => line.trim());
  if (!installed.includes("wasm32-unknown-unknown")) {
    printMissingTarget();
    process.exit(1);
  }
}

const args = ["build", "--release", "--target", "wasm32-unknown-unknown"];
if (process.env.CARGO_BUILD_JOBS) {
  args.push("-j", process.env.CARGO_BUILD_JOBS);
}

const build = spawnSync("cargo", args, {
  cwd: crateDir,
  stdio: "inherit",
  env: {
    ...process.env,
    CARGO_INCREMENTAL: process.env.CARGO_INCREMENTAL ?? "0",
    CARGO_TARGET_DIR: targetDir,
  },
});

if (build.status !== 0) {
  process.exit(build.status ?? 1);
}

const builtWasm = join(targetDir, "wasm32-unknown-unknown", "release", "welt_layout.wasm");
if (!existsSync(builtWasm)) {
  process.stderr.write(`Built file was not found at ${builtWasm}.\n`);
  process.exit(1);
}

mkdirSync(distDir, { recursive: true });
copyFileSync(builtWasm, outWasm);
process.stdout.write("Built crates/layout/dist/welt_layout.wasm.\n");
