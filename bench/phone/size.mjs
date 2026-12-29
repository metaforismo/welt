import { execSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildPhoneBundle } from "../../test/phone/build-bundle.mjs";
import { getUptimeLoad, repoRoot } from "./common.mjs";

const derivedDir = mkdtempSync(join(tmpdir(), "welt-release-size-"));
const templateBundlePath = resolve(repoRoot, "hosts/ios/App/WeltApp/bundle.js");
const origBundle = readFileSync(templateBundlePath, "utf8");

try {
  // 1. Build minified production JS bundle of the full 7-screen 1,000-row app
  const minBundleOut = join(derivedDir, "bundle.min.js");
  const { bytes: bundleJsBytes } = buildPhoneBundle({ minify: true, outfile: minBundleOut });
  copyFileSync(minBundleOut, templateBundlePath);

  // 2. Build Release arm64 iphoneos WeltApp.app without paid signing account
  const project = resolve(repoRoot, "hosts/ios/App/WeltApp.xcodeproj");
  const build = spawnSync(
    "xcodebuild",
    [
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
      "build",
    ],
    { encoding: "utf8" },
  );
  if (build.status !== 0) {
    throw new Error(`Release iphoneos build failed:\n${build.stderr || build.stdout}`);
  }

  const appDir = join(derivedDir, "Build/Products/Release-iphoneos/WeltApp.app");
  const binaryPath = join(appDir, "WeltApp");
  // Ensure binary is stripped (without code signature, strip -x is safe and deterministic)
  spawnSync("strip", ["-x", binaryPath], { stdio: "ignore" });

  const archInfo = execSync(`lipo -info "${binaryPath}"`, { encoding: "utf8" }).trim();
  const binaryBytes = statSync(binaryPath).size;
  const appDirKb = Number(execSync(`du -sk "${appDir}"`, { encoding: "utf8" }).trim().split(/\s+/)[0]);

  const zipPath = join(derivedDir, "WeltApp-arm64.zip");
  execSync(`ditto -c -k --sequesterRsrc --keepParent "${appDir}" "${zipPath}"`);
  const zippedArm64Bytes = statSync(zipPath).size;

  const result = {
    benchmark: "release-size-arm64",
    method: "stripped-arm64-app-zipped (xcodebuild -exportArchive thinning requires a paid Apple signing identity)",
    arch: archInfo,
    bundleJsBytes,
    binaryBytes,
    appDirBytesApprox: appDirKb * 1024,
    zippedArm64Bytes,
    zippedArm64MB: Number((zippedArm64Bytes / (1024 * 1024)).toFixed(3)),
    uptime: getUptimeLoad(),
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  writeFileSync(templateBundlePath, origBundle, "utf8");
  rmSync(derivedDir, { recursive: true, force: true });
}
