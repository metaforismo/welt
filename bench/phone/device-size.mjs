import { execSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildPhoneBundle } from "../../test/phone/build-bundle.mjs";
import { getUptimeLoad, repoRoot } from "./common.mjs";

const workDir = mkdtempSync(join(tmpdir(), "welt-device-size-"));
const templateBundlePath = resolve(repoRoot, "hosts/ios/App/WeltApp/bundle.js");
const origBundle = readFileSync(templateBundlePath, "utf8");
const deviceIndexAbs = resolve(repoRoot, "packages/welt/dist/device/index.js");

function buildVariant(name, entrySource, swiftFlag) {
  const entryPath = join(workDir, `${name}.ts`);
  const bundleOut = join(workDir, `${name}.min.js`);
  const derivedDir = join(workDir, `dd-${name}`);
  writeFileSync(entryPath, entrySource, "utf8");
  const { bytes: jsBytes } = buildPhoneBundle({ entry: entryPath, outfile: bundleOut, minify: true });
  copyFileSync(bundleOut, templateBundlePath);

  const project = resolve(repoRoot, "hosts/ios/App/WeltApp.xcodeproj");
  const args = [
    "-project",
    project,
    "-target",
    "WeltApp",
    "-configuration",
    "Release",
    "-sdk",
    "iphoneos",
    "ARCHS=arm64",
    `SYMROOT=${derivedDir}/Build/Products`,
    `OBJROOT=${derivedDir}/Build/Intermediates`,
    "CODE_SIGNING_ALLOWED=NO",
    "CODE_SIGNING_REQUIRED=NO",
    "CODE_SIGN_IDENTITY=",
    "STRIP_INSTALLED_PRODUCT=YES",
    "DEPLOYMENT_POSTPROCESSING=YES",
  ];
  if (swiftFlag) {
    args.push(`OTHER_SWIFT_FLAGS=$(inherited) -D${swiftFlag}`);
  }
  args.push("build");

  const res = spawnSync("xcodebuild", args, { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`xcodebuild (${name}) failed:\n${res.stderr || res.stdout}`);
  }

  const appDir = join(derivedDir, "Build/Products/Release-iphoneos/WeltApp.app");
  const binPath = join(appDir, "WeltApp");
  spawnSync("strip", ["-x", binPath], { stdio: "ignore" });
  const binaryBytes = statSync(binPath).size;
  const linked = execSync(`otool -L "${binPath}"`, { encoding: "utf8" });
  const zipPath = join(workDir, `${name}.zip`);
  execSync(`ditto -c -k --sequesterRsrc --keepParent "${appDir}" "${zipPath}"`);
  const zippedBytes = statSync(zipPath).size;

  const hasFramework = (fw) => linked.includes(`/${fw}.framework/`);
  return {
    name,
    jsBytes,
    binaryBytes,
    zippedBytes,
    linkedFrameworks: {
      StoreKit: hasFramework("StoreKit"),
      Contacts: hasFramework("Contacts"),
      EventKit: hasFramework("EventKit"),
      CoreMotion: hasFramework("CoreMotion"),
      Speech: hasFramework("Speech"),
      LocalAuthentication: hasFramework("LocalAuthentication"),
      CoreLocation: hasFramework("CoreLocation"),
      BackgroundTasks: hasFramework("BackgroundTasks"),
    },
  };
}

try {
  const hapticsOnly = buildVariant(
    "haptics-only",
    `import { haptics } from ${JSON.stringify(deviceIndexAbs)};\nglobalThis.__run = () => haptics({ kind: "impact", style: "light" });\n`,
    "WELT_DEV_HAPTICS",
  );
  const all23 = buildVariant(
    "all-23-services",
    `import {
      haptics, clipboard, share, linking, notifications, location, camera, photos,
      files, keychain, biometrics, network, contacts, calendar, motion, appState,
      keyboard, screen, battery, speech, review, purchases, backgroundTasks
    } from ${JSON.stringify(deviceIndexAbs)};
    globalThis.__run = () => [
      haptics, clipboard, share, linking, notifications, location, camera, photos,
      files, keychain, biometrics, network, contacts, calendar, motion, appState,
      keyboard, screen, battery, speech, review, purchases, backgroundTasks
    ];\n`,
    "WELT_DEV_ALL",
  );

  console.log(
    JSON.stringify(
      {
        benchmark: "device-tree-shaking-size",
        hapticsOnly,
        all23,
        delta: {
          jsBytesSaved: all23.jsBytes - hapticsOnly.jsBytes,
          binaryBytesSaved: all23.binaryBytes - hapticsOnly.binaryBytes,
          zippedBytesSaved: all23.zippedBytes - hapticsOnly.zippedBytes,
        },
        uptime: getUptimeLoad(),
      },
      null,
      2,
    ),
  );
} finally {
  writeFileSync(templateBundlePath, origBundle, "utf8");
  rmSync(workDir, { recursive: true, force: true });
}
