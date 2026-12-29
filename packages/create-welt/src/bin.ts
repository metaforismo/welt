#!/usr/bin/env node
import { createWeltApp, type TemplateName } from "./index.js";

function parseArgs(argv: readonly string[]): {
  readonly dir?: string;
  readonly template: TemplateName;
  readonly weltVersion?: string;
  readonly cordwainVersion?: string;
  readonly json: boolean;
  readonly help: boolean;
} {
  let dir: string | undefined;
  let template: TemplateName = "blank";
  let weltVersion: string | undefined;
  let cordwainVersion: string | undefined;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--template" && argv[i + 1]) {
      template = argv[++i] as TemplateName;
    } else if (arg.startsWith("--template=")) {
      template = arg.slice("--template=".length) as TemplateName;
    } else if (arg === "--welt-version" && argv[i + 1]) {
      weltVersion = argv[++i];
    } else if (arg.startsWith("--welt-version=")) {
      weltVersion = arg.slice("--welt-version=".length);
    } else if (arg === "--cordwain-version" && argv[i + 1]) {
      cordwainVersion = argv[++i];
    } else if (arg.startsWith("--cordwain-version=")) {
      cordwainVersion = arg.slice("--cordwain-version=".length);
    } else if (!arg.startsWith("-") && !dir) {
      dir = arg;
    }
  }
  return { dir, template, weltVersion, cordwainVersion, json, help };
}

const args = parseArgs(process.argv.slice(2));
const targetDir = args.dir;
if (args.help || !targetDir) {
  const usage = "Usage: create-welt <dir> [--template blank|tabs|full] [--cordwain-version spec] [--json]";
  if (args.json) {
    process.stdout.write(
      JSON.stringify({
        ok: args.help,
        code: args.help ? "WELT_OK" : "WELT_ERR_USAGE",
        usage,
      }) + "\n",
    );
  } else {
    (args.help ? process.stdout : process.stderr).write(usage + "\n");
  }
  process.exit(args.help ? 0 : 2);
}

try {
  const res = createWeltApp({
    dir: targetDir,
    template: args.template,
    weltVersion: args.weltVersion,
    cordwainVersion: args.cordwainVersion,
  });
  if (args.json) {
    process.stdout.write(
      JSON.stringify({ ok: true, code: "WELT_OK", dir: res.dir, template: res.template, files: res.files }) + "\n",
    );
  } else {
    process.stdout.write(`Created ${res.template} project in ${res.dir} (${res.files.length} files).\n`);
  }
  process.exit(0);
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  if (args.json) {
    process.stdout.write(JSON.stringify({ ok: false, code: "WELT_ERR_CREATE", message }) + "\n");
  } else {
    process.stderr.write(`Error [WELT_ERR_CREATE]: ${message}\n`);
  }
  process.exit(1);
}
