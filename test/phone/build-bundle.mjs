import { existsSync, mkdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

export function resolvePhoneNodePaths() {
  const fromEnv = (process.env.NODE_PATH ?? "")
    .split(":")
    .map((p) => p.trim())
    .filter(Boolean);
  const candidates = [
    resolve(repoRoot, "node_modules"),
    process.env.WELT_NODE_MODULES,
    ...fromEnv,
    resolve(process.cwd(), "packages/react-native/node_modules"),
  ];
  const seen = new Set();
  const out = [];
  for (const p of candidates) {
    if (!p || seen.has(p)) continue;
    if (existsSync(p)) {
      seen.add(p);
      out.push(p);
    }
  }
  return out;
}

export function bundleNodeRunner(entry, outfile) {
  mkdirSync(dirname(outfile), { recursive: true });
  const nodePaths = resolvePhoneNodePaths();
  const singleReact = resolve(repoRoot, "node_modules/react");
  const esbuildBin = nodePaths.map((p) => resolve(p, ".bin/esbuild")).find((b) => existsSync(b));

  if (esbuildBin) {
    const res = spawnSync(
      esbuildBin,
      [
        entry,
        "--bundle",
        "--format=esm",
        "--platform=node",
        "--jsx=automatic",
        `--alias:react=${singleReact}`,
        `--outfile=${outfile}`,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, NODE_PATH: nodePaths.join(":") },
      },
    );
    if (res.status !== 0) {
      throw new Error(`esbuild failed:\n${res.stderr || res.stdout}`);
    }
    return outfile;
  }

  const res = spawnSync(
    "bun",
    ["build", entry, "--outfile", outfile, "--target", "node", "--format", "esm"],
    {
      encoding: "utf8",
      env: { ...process.env, NODE_PATH: nodePaths.join(":") },
    },
  );
  if (res.status !== 0) {
    throw new Error(`bun build failed:\n${res.stderr || res.stdout}`);
  }
  return outfile;
}

export function buildPhoneBundle(opts = {}) {
  const entry = resolve(opts.entry ?? resolve(__dirname, "app/entry.tsx"));
  const outfile = resolve(opts.outfile ?? resolve(__dirname, "dist/bundle.js"));
  const minify = Boolean(opts.minify);
  const envMode = minify ? "production" : "development";

  mkdirSync(dirname(outfile), { recursive: true });

  const nodePaths = resolvePhoneNodePaths();
  const esbuildBin = nodePaths.map((p) => resolve(p, ".bin/esbuild")).find((b) => existsSync(b));

  if (esbuildBin) {
    const singleReact = resolve(repoRoot, "node_modules/react");
    const args = [
      entry,
      "--bundle",
      "--format=iife",
      "--platform=browser",
      "--target=safari16",
      "--jsx=automatic",
      `--alias:react=${singleReact}`,
      `--define:process.env.NODE_ENV=${JSON.stringify(envMode)}`,
      `--outfile=${outfile}`,
    ];
    if (minify) args.push("--minify");
    const res = spawnSync(esbuildBin, args, {
      encoding: "utf8",
      env: { ...process.env, NODE_PATH: nodePaths.join(":") },
    });
    if (res.status !== 0) {
      throw new Error(`esbuild failed:\n${res.stderr || res.stdout}`);
    }
    return { outfile, bytes: statSync(outfile).size };
  }

  const args = [
    "build",
    entry,
    "--outfile",
    outfile,
    "--target",
    "browser",
    "--format",
    "iife",
    "--define",
    `process.env.NODE_ENV=${JSON.stringify(envMode)}`,
  ];
  if (minify) args.push("--minify");
  const res = spawnSync("bun", args, {
    encoding: "utf8",
    env: { ...process.env, NODE_PATH: nodePaths.join(":") },
  });
  if (res.status !== 0) {
    throw new Error(`bun build failed:\n${res.stderr || res.stdout}`);
  }
  return { outfile, bytes: statSync(outfile).size };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const minify = process.argv.includes("--minify");
  const outIdx = process.argv.indexOf("--out");
  const entryIdx = process.argv.indexOf("--entry");
  const res = buildPhoneBundle({
    minify,
    outfile: outIdx >= 0 ? process.argv[outIdx + 1] : undefined,
    entry: entryIdx >= 0 ? process.argv[entryIdx + 1] : undefined,
  });
  console.log(JSON.stringify(res));
}
