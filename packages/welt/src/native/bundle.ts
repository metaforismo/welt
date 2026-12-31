import { statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { createSwiftVitePlugin } from "./swift-bridge.js";

export interface PhoneBundleOptions {
  /** File that starts the app. */
  readonly entry?: string;
  readonly app?: string;
  /** Where the single script is written. */
  readonly outFile: string;
  readonly minify?: boolean;
  /** `phone` is one script for the app. `node` is a module for a test that runs on this computer. */
  readonly target?: "phone" | "node";
  /** Folder where packages are looked for. Default: the folder of the entry. */
  readonly root?: string;
}

/** The name in a package's `exports` that a phone app takes before all others. */
const PHONE = "welt-native";

/**
 * Makes the one script a phone app runs. It uses the Vite that every Welt project already has, so there
 * is no second bundler to install, and the phone and the website read a file in the same way.
 */
export async function bundlePhone(options: PhoneBundleOptions): Promise<{ outFile: string; bytes: number }> {
  const { build, defaultClientConditions, defaultServerConditions } = await import("vite");
  if (!!options.entry === !!options.app) throw new Error("Specify exactly one of entry or app.");
  const plugin = options.app ? await import("./app-plugin.js") : undefined;
  const entry = plugin ? plugin.PHONE_APP : resolve(options.entry!);
  const outFile = resolve(options.outFile);
  const node = options.target === "node";
  const mode = options.minify ? "production" : "development";

  // Vite sets NODE_ENV to production when unset, even for a development build.
  const env = process.env.NODE_ENV;
  await build({
    configFile: false,
    envFile: false,
    publicDir: false,
    root: options.app ? resolve(options.app) : options.root ? resolve(options.root) : dirname(entry),
    mode,
    logLevel: "error",
    plugins: [createSwiftVitePlugin(), plugin?.phoneAppPlugin(options.app!, node, mode === "production")],
    // One React and one Welt, also for a package that lies outside the project. A package can keep a
    // version for the phone behind the condition "welt-native" in its exports.
    resolve: { dedupe: ["react", "react-reconciler", "scheduler", "welt", "@welt/protocol"], conditions: [PHONE, ...defaultClientConditions] },
    define: { "process.env.NODE_ENV": JSON.stringify(node ? env ?? mode : mode) },
    ...(node
      ? { ssr: { noExternal: true as const, target: "node" as const, resolve: { conditions: [PHONE, ...defaultServerConditions] } } }
      : {}),
    build: {
      outDir: dirname(outFile),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: options.minify ?? false,
      sourcemap: false,
      reportCompressedSize: false,
      ...(node
        ? { ssr: entry, target: "node20" }
        : { target: "safari16", lib: { entry, formats: ["iife" as const], name: "WeltApp", fileName: () => basename(outFile) } }),
      rolldownOptions: {
        output: node
          ? { format: "es" as const, entryFileNames: basename(outFile), codeSplitting: false }
          : { codeSplitting: false },
      },
    },
  }).finally(() => {
    if (env === undefined) delete process.env.NODE_ENV;
  });
  return { outFile, bytes: statSync(outFile).size };
}
