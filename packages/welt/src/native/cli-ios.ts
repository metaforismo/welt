import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  resolveIosPlistEntries,
  validateDevicePermissions,
  type IosPermissionsConfig,
  type SourceFileInput,
} from "../device/permissions.js";
import { loadWeltConfig } from "../config.js";
import { bundlePhone } from "./bundle.js";
import { createDevServer, type DevServerHandle } from "./dev-server.js";

export function addressFiles(plist: string, {scheme,domains=[]}: {scheme?:string;domains?:readonly string[]}) {
  if (!scheme && !domains.length) return;
  if (scheme) {
    if (!/^[a-z][a-z0-9+.-]{0,62}$/.test(scheme) || /^(https?|javascript|file|data)$/.test(scheme))
      throw new Error("WELT_URL: Choose a valid custom scheme.");
    const types = `<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLSchemes</key><array><string>${scheme}</string></array></dict></array>`;
    plist = plist.replace(/<\/dict>\s*<\/plist>\s*$|<\/dict>$/,end=>types+end);
  }
  const entries = domains.map(host=>{
    if (host.length > 253 || !host.split(".").every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
      throw new Error("WELT_URL: Use a domain name without a path or port.");
    return `<string>applinks:${host}</string>`;
  });
  const entitlements = entries.length ? `<plist version="1.0"><dict><key>com.apple.developer.associated-domains</key><array>${entries.join("")}</array></dict></plist>` : undefined;
  return {plist,entitlements};
}

function escapePlistXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Merges validated permission usage descriptions and background task identifiers into an XML Info.plist.
 * Replaces existing values for the same key instead of duplicating them.
 */
export function mergeInfoPlistEntries(
  plistXml: string,
  entries: Readonly<Record<string, string>>,
  backgroundTaskIdentifiers: readonly string[] = [],
): string {
  let out = plistXml;

  const upsertBlock = (key: string, valueXml: string): void => {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const existingRe = new RegExp(
      `\\s*<key>${escapedKey}</key>\\s*(?:<string>[\\s\\S]*?</string>|<array>[\\s\\S]*?</array>)`,
      "g",
    );
    out = out.replace(existingRe, "");
    const block = `\t<key>${escapePlistXml(key)}</key>\n${valueXml}\n`;
    const closeIdx = out.lastIndexOf("</dict>");
    if (closeIdx < 0) {
      throw new Error("Invalid Info.plist: missing closing </dict> tag.");
    }
    out = out.slice(0, closeIdx) + block + out.slice(closeIdx);
  };

  for (const [key, value] of Object.entries(entries)) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    upsertBlock(key, `\t<string>${escapePlistXml(trimmed)}</string>`);
  }

  const cleanIds = backgroundTaskIdentifiers.map((id) => id.trim()).filter(Boolean);
  if (cleanIds.length > 0) {
    const items = cleanIds.map((id) => `\t\t<string>${escapePlistXml(id)}</string>`).join("\n");
    upsertBlock("BGTaskSchedulerPermittedIdentifiers", `\t<array>\n${items}\n\t</array>`);
  }

  return out;
}

export interface RunIosOptions {
  readonly entry?: string;
  readonly bundle?: string;
  readonly hostDir?: string;
  readonly simulator?: string;
  readonly configuration?: "Debug" | "Release";
  readonly derivedDataPath?: string;
  readonly devServer?: boolean;
  readonly port?: number;
  readonly diagPort?: number;
  readonly bundleId?: string;
  readonly iosConfig?: IosPermissionsConfig;
  readonly noLaunch?: boolean;
  readonly dryRun?: boolean;
}

export interface RunIosResult {
  readonly ok: boolean;
  readonly appPath: string;
  readonly bundlePath: string;
  readonly simulatorId?: string;
  readonly devServer?: DevServerHandle;
}

function runChecked(cmd: string, args: readonly string[], cwd?: string): string {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed (exit ${res.status}):\n${res.stderr || res.stdout}`,
    );
  }
  return res.stdout ?? "";
}

function findHostIosDir(startDir: string): string {
  let cur = resolve(startDir);
  for (let i = 0; i < 6; i++) {
    const candidate = join(cur, "hosts", "ios");
    if (existsSync(join(candidate, "App", "WeltApp.xcodeproj"))) {
      return candidate;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  throw new Error("Could not locate hosts/ios/App/WeltApp.xcodeproj. Pass --host-dir <path>.");
}

function resolveBootedOrNamedSimulator(requested?: string): string {
  const raw = runChecked("xcrun", ["simctl", "list", "devices", "-j"]);
  const parsed = JSON.parse(raw) as {
    devices: Record<string, Array<{ udid: string; name: string; state: string; isAvailable: boolean }>>;
  };
  const all = Object.values(parsed.devices).flat().filter((d) => d.isAvailable);
  if (requested) {
    const exact = all.find((d) => d.udid === requested || d.name === requested);
    if (!exact) throw new Error(`Simulator "${requested}" not found.`);
    return exact.udid;
  }
  const booted = all.find((d) => d.state === "Booted");
  if (booted) return booted.udid;
  const iphone = all.find((d) => d.name.startsWith("iPhone"));
  if (!iphone) throw new Error("No available iOS Simulator device found.");
  return iphone.udid;
}

export function parseRunIosArgs(argv: readonly string[]): RunIosOptions {
  const opts: Record<string, unknown> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "--entry" && argv[i + 1]) opts["entry"] = argv[++i];
    else if (arg === "--bundle" && argv[i + 1]) opts["bundle"] = argv[++i];
    else if (arg === "--host-dir" && argv[i + 1]) opts["hostDir"] = argv[++i];
    else if (arg === "--simulator" && argv[i + 1]) opts["simulator"] = argv[++i];
    else if (arg === "--configuration" && argv[i + 1]) opts["configuration"] = argv[++i];
    else if (arg === "--derived-data" && argv[i + 1]) opts["derivedDataPath"] = argv[++i];
    else if (arg === "--port" && argv[i + 1]) opts["port"] = Number(argv[++i]);
    else if (arg === "--diag-port" && argv[i + 1]) opts["diagPort"] = Number(argv[++i]);
    else if (arg === "--bundle-id" && argv[i + 1]) opts["bundleId"] = argv[++i];
    else if (arg === "--dev-server") opts["devServer"] = true;
    else if (arg === "--no-dev-server") opts["devServer"] = false;
    else if (arg === "--no-launch") opts["noLaunch"] = true;
    else if (arg === "--dry-run") opts["dryRun"] = true;
  }
  return opts as RunIosOptions;
}

/**
 * Implements `welt run ios`:
 * 1. Bundles the app JS (or copies `--bundle`) into the Xcode template's `bundle.js`
 * 2. Builds `hosts/ios/App/WeltApp.xcodeproj` for `iphonesimulator` with `CODE_SIGNING_ALLOWED=NO`
 *    (works on any Mac with Xcode without a paid Apple Developer account)
 * 3. Starts the local Mac WebSocket dev server for fast refresh when `--dev-server` is enabled
 * 4. Installs and launches the `.app` on the target iOS Simulator
 */
export async function runIosCommand(argvOrOptions: readonly string[] | RunIosOptions): Promise<RunIosResult> {
  const opts: RunIosOptions = Array.isArray(argvOrOptions)
    ? parseRunIosArgs(argvOrOptions)
    : (argvOrOptions as RunIosOptions);
  const hostIosDir = opts.hostDir ? resolve(opts.hostDir) : findHostIosDir(process.cwd());
  const appProjectDir = join(hostIosDir, "App");
  const xcodeproj = join(appProjectDir, "WeltApp.xcodeproj");
  const bundleDest = join(appProjectDir, "WeltApp", "bundle.js");
  const configuration = opts.configuration ?? "Debug";
  const derivedDataPath = opts.derivedDataPath
    ? resolve(opts.derivedDataPath)
    : join(appProjectDir, ".build", "DerivedData");
  const bundleId = opts.bundleId ?? "dev.welt.app";

  if (opts.bundle) {
    copyFileSync(resolve(opts.bundle), bundleDest);
  } else if (opts.entry) {
    await bundlePhone({ entry: opts.entry, outFile: bundleDest });
  } else if (!existsSync(bundleDest)) {
    writeFileSync(bundleDest, "console.log('Welt iOS bundle ready');\n", "utf8");
  }

  const appPath = join(derivedDataPath, "Build", "Products", `${configuration}-iphonesimulator`, "WeltApp.app");

  // Validate required iOS Info.plist permission strings and compute selective Swift service flags
  let swiftDeviceFlags: string[] = [];
  const plistEntries: Record<string, string> = resolveIosPlistEntries(opts.iosConfig ?? {});
  const bgIds = opts.iosConfig?.backgroundTaskIdentifiers ?? [];
  if (opts.entry) {
    const entryDir = dirname(resolve(opts.entry));
    const sourceFiles: SourceFileInput[] = [];
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return;
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (ent.name.startsWith(".") || ent.name === "node_modules" || ent.name === "dist") continue;
        const full = join(dir, ent.name);
        if (ent.isDirectory()) walk(full);
        else if (/\.(tsx?|jsx?)$/.test(ent.name)) {
          sourceFiles.push({ file: full, content: readFileSync(full, "utf8") });
        }
      }
    };
    walk(entryDir);
    const permRes = validateDevicePermissions(sourceFiles, opts.iosConfig ?? {});
    if (!permRes.ok) {
      const msg = permRes.errors.map((e) => `[${e.code}] ${e.file}:${e.line} ${e.message} ${e.fix}`).join("\n");
      throw new Error(msg);
    }
    swiftDeviceFlags = [...permRes.swiftFlags];
    Object.assign(plistEntries, permRes.plistEntries);
  }

  if (opts.dryRun) {
    return { ok: true, appPath, bundlePath: bundleDest };
  }

  const xcodeArgs = [
    "-project",
    xcodeproj,
    "-target",
    "WeltApp",
    "-configuration",
    configuration,
    "-sdk",
    "iphonesimulator",
    "ARCHS=arm64",
    "ONLY_ACTIVE_ARCH=YES",
    `SYMROOT=${derivedDataPath}/Build/Products`,
    `OBJROOT=${derivedDataPath}/Build/Intermediates`,
    "CODE_SIGNING_ALLOWED=NO",
    "CODE_SIGNING_REQUIRED=NO",
    "CODE_SIGN_IDENTITY=",
  ];
  if (swiftDeviceFlags.length > 0) {
    xcodeArgs.push(`OTHER_SWIFT_FLAGS=$(inherited) ${swiftDeviceFlags.map((f) => `-D${f}`).join(" ")}`);
  }
  const {phone} = await loadWeltConfig(process.cwd());
  if (phone?.scheme || phone?.domains?.length) {
    const files = addressFiles(readFileSync(join(appProjectDir,"WeltApp","Info.plist"),"utf8"),phone);
    if (files) {
      mkdirSync(derivedDataPath,{recursive:true});
      const info = resolve(derivedDataPath,"Info.plist");
      writeFileSync(info,files.plist);
      xcodeArgs.push("INFOPLIST_FILE="+info);
      if (files.entitlements) {
        const path = resolve(derivedDataPath,"WeltApp.entitlements");
        writeFileSync(path,files.entitlements);
        xcodeArgs.push("CODE_SIGN_ENTITLEMENTS="+path);
      }
    }
  }
  xcodeArgs.push("build");
  runChecked("xcodebuild", xcodeArgs);

  if (!existsSync(appPath)) {
    throw new Error(`Expected built app at ${appPath}, but it was not found.`);
  }

  const builtPlistPath = join(appPath, "Info.plist");
  if ((Object.keys(plistEntries).length > 0 || bgIds.length > 0) && existsSync(builtPlistPath)) {
    const mergedPlist = mergeInfoPlistEntries(readFileSync(builtPlistPath, "utf8"), plistEntries, bgIds);
    writeFileSync(builtPlistPath, mergedPlist, "utf8");
  }

  let devServer: DevServerHandle | undefined;
  if (opts.devServer) {
    const initialBundle = readFileSync(bundleDest, "utf8");
    devServer = await createDevServer({
      port: opts.port ?? 8081,
      initialBundle,
      onClientLog(level, message) {
        process.stdout.write(`[ios:${level}] ${message}\n`);
      },
    });
  }

  if (opts.noLaunch) {
    return { ok: true, appPath, bundlePath: bundleDest, devServer };
  }

  const udid = resolveBootedOrNamedSimulator(opts.simulator);
  spawnSync("xcrun", ["simctl", "boot", udid], { stdio: "ignore" });
  runChecked("xcrun", ["simctl", "bootstatus", udid, "-b"]);
  runChecked("xcrun", ["simctl", "install", udid, appPath]);

  const launchEnv: NodeJS.ProcessEnv = { ...process.env };
  if (devServer) {
    launchEnv["SIMCTL_CHILD_WELT_DEV_SERVER"] = devServer.url;
  }
  if (opts.diagPort) {
    launchEnv["SIMCTL_CHILD_WELT_DIAG_PORT"] = String(opts.diagPort);
  }

  const launch = spawn("xcrun", ["simctl", "launch", udid, bundleId], {
    env: launchEnv,
    stdio: "inherit",
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    launch.once("error", rejectPromise);
    launch.once("exit", (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`simctl launch exited with code ${code}`));
    });
  });

  return { ok: true, appPath, bundlePath: bundleDest, simulatorId: udid, devServer };
}
