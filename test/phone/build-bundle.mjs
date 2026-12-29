import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const bundler = pathToFileURL(resolve(repoRoot, "packages/welt/dist/native/bundle.js")).href;

/** Runs the same bundler as `welt run ios`, and waits for it, so that a test can stay a plain script. */
function bundle(options) {
  mkdirSync(dirname(options.outFile), { recursive: true });
  const code = `import { bundlePhone } from ${JSON.stringify(bundler)};
const { bytes } = await bundlePhone(${JSON.stringify({ root: repoRoot, ...options })});
console.log(bytes);`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: repoRoot, encoding: "utf8" });
  if (res.status !== 0) throw new Error(`The phone bundle failed:\n${res.stderr || res.stdout || res.error}`);
  return Number(res.stdout.trim().split("\n").at(-1));
}

/** A module for a test that runs on this computer. */
export function bundleNodeRunner(entry, outfile) {
  bundle({ entry, outFile: outfile, target: "node" });
  return outfile;
}

/** The one script a phone app runs. */
export function buildPhoneBundle(opts = {}) {
  const outfile = resolve(opts.outfile ?? resolve(here, "dist/bundle.js"));
  const entry = resolve(opts.entry ?? resolve(here, "app/entry.tsx"));
  return { outfile, bytes: bundle({ entry, outFile: outfile, minify: Boolean(opts.minify) }) };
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
