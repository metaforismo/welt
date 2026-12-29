import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildPhoneBundle } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");

test("welt/device exposes all 23 typed services with value refusals, web parity, and a steerable test fake", async () => {
  const dev = await import("../../packages/welt/dist/device/index.js");

  const expectedServices = [
    "haptics",
    "clipboard",
    "share",
    "linking",
    "notifications",
    "location",
    "camera",
    "photos",
    "files",
    "keychain",
    "biometrics",
    "network",
    "contacts",
    "calendar",
    "motion",
    "appState",
    "keyboard",
    "screen",
    "battery",
    "speech",
    "review",
    "purchases",
    "backgroundTasks",
  ];

  for (const name of expectedServices) {
    assert.equal(typeof dev[name], "function", `welt/device must export function "${name}"`);
  }

  const fake = dev.createDeviceFake();
  fake.install();
  try {
    // Happy path across all 23 services
    assert.equal((await dev.haptics({ kind: "impact", style: "medium" })).ok, true);
    assert.equal((await dev.clipboard({ action: "write", text: "hello welt" })).ok, true);
    const clipRead = await dev.clipboard({ action: "read" });
    assert.equal(clipRead.ok, true);
    assert.equal(clipRead.value, "hello welt");

    assert.equal((await dev.share({ title: "Welt", url: "https://welt.dev" })).ok, true);
    assert.equal((await dev.linking({ action: "openUrl", url: "https://welt.dev/docs" })).ok, true);
    assert.equal((await dev.notifications({ action: "scheduleLocal", id: "n1", title: "Ping", body: "Hi", delaySeconds: 5 })).ok, true);
    assert.equal((await dev.notifications({ action: "registerPush" })).ok, true);

    fake.setResponse("location", "current", { ok: true, value: { latitude: 37.3346, longitude: -122.009, accuracy: 5 } });
    const loc = await dev.location({ action: "current" });
    assert.equal(loc.ok, true);
    assert.equal(loc.value.latitude, 37.3346);

    assert.equal((await dev.camera({ action: "capturePhoto" })).ok, true);
    assert.equal((await dev.photos({ action: "pick", limit: 2 })).ok, true);
    assert.equal((await dev.files({ action: "write", path: "notes.txt", data: "abc" })).ok, true);
    const fileRead = await dev.files({ action: "read", path: "notes.txt" });
    assert.equal(fileRead.ok, true);
    assert.equal(fileRead.value, "abc");

    assert.equal((await dev.keychain({ action: "set", key: "token", value: "sec-123" })).ok, true);
    const kc = await dev.keychain({ action: "get", key: "token" });
    assert.equal(kc.ok, true);
    assert.equal(kc.value, "sec-123");

    assert.equal((await dev.biometrics({ action: "authenticate", reason: "Unlock vault" })).ok, true);
    assert.equal((await dev.network({ action: "getState" })).ok, true);
    assert.equal((await dev.contacts({ action: "list" })).ok, true);
    assert.equal((await dev.calendar({ action: "listEvents" })).ok, true);
    assert.equal((await dev.motion({ action: "read" })).ok, true);
    assert.equal((await dev.appState({ action: "current" })).ok, true);
    assert.equal((await dev.keyboard({ action: "getState" })).ok, true);
    assert.equal((await dev.screen({ action: "getInfo" })).ok, true);
    assert.equal((await dev.battery({ action: "getState" })).ok, true);
    assert.equal((await dev.speech({ action: "speak", text: "Ready" })).ok, true);
    assert.equal((await dev.review()).ok, true);
    assert.equal((await dev.purchases({ action: "products", ids: ["pro.monthly"] })).ok, true);
    assert.equal((await dev.purchases({ action: "purchase", id: "pro.monthly" })).ok, true);
    assert.equal((await dev.backgroundTasks({ action: "schedule", id: "dev.welt.sync", earliestBeginSeconds: 60 })).ok, true);

    // Refusal MUST be a returned value, NEVER a thrown exception!
    fake.setPermission("camera", "denied");
    fake.setPermission("location", "restricted");
    fake.setPermission("biometrics", "unavailable");
    const camDenied = await dev.camera({ action: "capturePhoto" });
    assert.deepEqual(camDenied.ok, false);
    assert.equal(camDenied.status, "denied");

    const locRestricted = await dev.location({ action: "current" });
    assert.equal(locRestricted.ok, false);
    assert.equal(locRestricted.status, "restricted");

    const bioUnavail = await dev.biometrics({ action: "authenticate", reason: "Unlock" });
    assert.equal(bioUnavail.ok, false);
    assert.equal(bioUnavail.status, "unavailable");

    // Steerable event subscriptions (universal links, network, keyboard, appState)
    const receivedUrls = [];
    const unsubUrl = dev.linking({ action: "onUrl", listener: (u) => receivedUrls.push(u) });
    assert.equal(unsubUrl.ok, true);
    fake.emit("linking", "url", { url: "https://welt.dev/posts/42" });
    assert.deepEqual(receivedUrls, ["https://welt.dev/posts/42"]);
    unsubUrl.value();
  } finally {
    fake.restore();
  }

  // Without fake or native bridge (web/node environment): never throws, returns typed value
  const kcWeb = await dev.keychain({ action: "get", key: "token" });
  assert.equal(kcWeb.ok, false);
  assert.equal(kcWeb.status, "unavailable");
});

test("missing permission text in config is a build error with file, line, and Info.plist key", async () => {
  const { scanImportedDeviceServices, validateDevicePermissions } = await import(
    "../../packages/welt/dist/device/index.js"
  );

  const files = [
    {
      file: "app/profile.tsx",
      content: [
        'import { View } from "welt/native";',
        'import { camera, location, biometrics, haptics } from "welt/device";',
        'import { speech } from "welt/device/speech";',
        "export default function Profile() { return null; }",
      ].join("\n"),
    },
  ];

  const scanned = scanImportedDeviceServices(files);
  assert.deepEqual(
    scanned.map((s) => s.service).sort(),
    ["biometrics", "camera", "haptics", "location", "speech"],
  );

  // Missing camera, location, biometrics, speech permission texts -> build errors! (haptics needs none)
  const missingResult = validateDevicePermissions(files, {
    permissions: {
      camera: "   ", // whitespace-only must still fail!
    },
  });
  assert.equal(missingResult.ok, false);
  assert.ok(missingResult.errors.every((e) => e.code === "WELT_ERR_MISSING_PERMISSION"));
  const missingKeys = missingResult.errors.map((e) => e.plistKey).sort();
  assert.deepEqual(missingKeys, [
    "NSCameraUsageDescription",
    "NSFaceIDUsageDescription",
    "NSLocationWhenInUseUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSSpeechRecognitionUsageDescription",
  ]);
  const camErr = missingResult.errors.find((e) => e.plistKey === "NSCameraUsageDescription");
  assert.equal(camErr?.file, "app/profile.tsx");
  assert.equal(camErr?.line, 2);

  // Providing all permission texts succeeds and emits Info.plist dictionary
  const okResult = validateDevicePermissions(files, {
    permissions: {
      camera: "Take profile photos.",
      location: "Show nearby field records.",
      biometrics: "Unlock your encrypted notes with Face ID.",
      speech: "Dictate notes by voice.",
      microphone: "Record voice dictation.",
    },
  });
  assert.equal(okResult.ok, true);
  assert.equal(okResult.errors.length, 0);
  assert.equal(okResult.plistEntries["NSCameraUsageDescription"], "Take profile photos.");
  assert.equal(okResult.plistEntries["NSFaceIDUsageDescription"], "Unlock your encrypted notes with Face ID.");
});

test("tree-shaking: unimported welt/device services are excluded from the app bundle (proven by size)", () => {
  const distDir = resolve(__dirname, "dist/device-shake");
  mkdirSync(distDir, { recursive: true });

  const hapticsEntry = resolve(distDir, "entry-haptics.ts");
  const allEntry = resolve(distDir, "entry-all.ts");
  const hapticsBundle = resolve(distDir, "bundle-haptics.min.js");
  const allBundle = resolve(distDir, "bundle-all.min.js");

  writeFileSync(
    hapticsEntry,
    `import { haptics } from "../../../../packages/welt/dist/device/index.js";
globalThis.__run = () => haptics({ kind: "impact", style: "light" });
`,
    "utf8",
  );
  writeFileSync(
    allEntry,
    `import {
  haptics, clipboard, share, linking, notifications, location, camera, photos,
  files, keychain, biometrics, network, contacts, calendar, motion, appState,
  keyboard, screen, battery, speech, review, purchases, backgroundTasks
} from "../../../../packages/welt/dist/device/index.js";
globalThis.__run = () => [
  haptics, clipboard, share, linking, notifications, location, camera, photos,
  files, keychain, biometrics, network, contacts, calendar, motion, appState,
  keyboard, screen, battery, speech, review, purchases, backgroundTasks
];
`,
    "utf8",
  );

  buildPhoneBundle({ entry: hapticsEntry, outfile: hapticsBundle, minify: true });
  buildPhoneBundle({ entry: allEntry, outfile: allBundle, minify: true });

  const hapticsBytes = statSync(hapticsBundle).size;
  const allBytes = statSync(allBundle).size;
  const hapticsCode = readFileSync(hapticsBundle, "utf8");

  assert.ok(hapticsBytes < allBytes / 3, `Expected haptics-only (${hapticsBytes} B) << all-23 (${allBytes} B)`);
  for (const excluded of [
    "backgroundTasks",
    "purchases",
    "biometrics",
    "contacts",
    "calendar",
    "speechSynthesis",
    "NSFaceIDUsageDescription",
    "geolocation",
  ]) {
    assert.equal(hapticsCode.includes(excluded), false, `Unimported service marker "${excluded}" leaked into haptics bundle`);
  }
});
