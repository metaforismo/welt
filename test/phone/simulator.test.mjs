import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { bundleNodeRunner } from "./build-bundle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const layoutWasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");

test(
  "unified WeltPhoneApp runs all 7 flows in the simulator without Xcode and renders PNG pictures",
  {
    skip: existsSync(layoutWasmPath)
      ? false
      : "crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout",
  },
  async () => {
  const distDir = resolve(__dirname, "dist");
  mkdirSync(distDir, { recursive: true });

  const runnerSrc = resolve(distDir, "sim-runner-src.tsx");
  const runnerOut = resolve(distDir, "sim-runner.mjs");

  writeFileSync(
    runnerSrc,
    `
import { createElement } from "react";
import { readFileSync, existsSync } from "node:fs";
import Reconciler from "react-reconciler";
import {
  createSimulatorSession,
  createWasmSimulatorPainter,
} from "../../../packages/welt/src/native/index.js";
import { WeltPhoneApp } from "../app/App.js";

export async function runSimulatorSuite(wasmPath, externalPainterWasmPath) {
  const wasmBytes = new Uint8Array(readFileSync(wasmPath));
  let painter;
  let painterCaps = { hasMeasureText: false, hasPaintTree: false };
  if (externalPainterWasmPath && existsSync(externalPainterWasmPath)) {
    const ext = await createWasmSimulatorPainter(new Uint8Array(readFileSync(externalPainterWasmPath)));
    painterCaps = { hasMeasureText: ext.hasMeasureText, hasPaintTree: ext.hasPaintTree };
    painter = ext;
  }

  const session = await createSimulatorSession(createElement(WeltPhoneApp, { initialSignedIn: false }), {
    wasmBytes,
    reconcilerFactory: Reconciler,
    painter,
  });

  const report = { painterCaps, screens: {} };

  // 1. Sign-In screen: test validation error first, then valid sign-in
  const s1 = session.describe();
  const picSignIn = session.picture(1);
  report.screens.signIn = {
    elements: s1.elements.length,
    hasEmail: s1.elements.some((e) => e.testID === "email-input"),
    pngBytes: picSignIn.byteLength,
    isPng: picSignIn[0] === 137 && picSignIn[1] === 80 && picSignIn[2] === 78 && picSignIn[3] === 71,
  };

  session.type("invalid-email", "email-input");
  session.tap("signin-submit");
  report.screens.signInValidation = {
    errorText: session.describe().elements.find((e) => e.testID === "signin-error")?.label ?? "",
  };

  session.type("alex@welt.dev", "email-input");
  session.tap("signin-submit");

  // 2. Catalog tab: 1,000 items + scroll + render picture
  const s2 = session.describe();
  const scrollRes = session.scroll(600, { target: "catalog-list" });
  const picCatalog = session.picture(1);
  report.screens.catalog = {
    title: s2.title,
    countLabel: s2.elements.find((e) => e.testID === "catalog-count")?.label ?? "",
    scrolled: scrollRes.ok,
    pngBytes: picCatalog.byteLength,
    isPng: picCatalog[0] === 137 && picCatalog[1] === 80,
  };

  // 3. Push Detail screen by tapping item 15
  session.tap("catalog-row-15");
  const s3 = session.describe();
  session.tap("detail-star-row");
  const s3Starred = session.describe();
  report.screens.detail = {
    title: s3.title,
    detailTitle: s3.elements.find((e) => e.testID === "detail-title")?.label ?? "",
    bodyText: s3.elements.find((e) => e.testID === "detail-body")?.label ?? "",
    starBefore: s3.elements.find((e) => e.testID === "detail-star-state")?.label ?? "",
    starAfter: s3Starred.elements.find((e) => e.testID === "detail-star-state")?.label ?? "",
  };

  // 4. Open modal Sheet from Detail, toggle switch, dismiss
  session.tap("detail-open-sheet");
  const s4 = session.describe();
  const picSheet = session.picture(1);
  session.tap("sheet-toggle-switch");
  session.tap("sheet-done-button");
  const s4After = session.describe();
  report.screens.sheet = {
    opened: s4.elements.some((e) => e.testID === "sheet-body"),
    sheetTitle: s4.elements.find((e) => e.testID === "sheet-title")?.label ?? "",
    dismissed: !s4After.elements.some((e) => e.testID === "sheet-body"),
    pngBytes: picSheet.byteLength,
  };

  // Pop back from Detail to Catalog
  session.tap("detail-back");

  // 5. Switch to Form tab, type title + notes, flip switch, open Alert, confirm Save
  session.tap("tab-compose");
  session.type("Field Observation 1001", "form-title-input");
  session.type("Measured without Xcode", "form-note-input");
  session.tap("form-urgent-switch");
  session.tap("form-save-button");
  session.tap("Save");
  const s5 = session.describe();
  report.screens.form = {
    title: s5.title,
    savedBanner: s5.elements.find((e) => e.testID === "form-saved-banner")?.label ?? "",
    urgentValue: s5.elements.find((e) => e.testID === "form-urgent-switch")?.value ?? "",
  };

  // 6. Switch back to Catalog -> verify 1,001 records!
  session.tap("tab-catalog");
  report.screens.catalogAfterAdd = {
    countLabel: session.describe().elements.find((e) => e.testID === "catalog-count")?.label ?? "",
  };

  // 7. Switch to Settings tab, toggle dark mode hardware, sign out via Alert
  session.tap("tab-settings");
  session.setHardware({ appearance: "dark" });
  const s7 = session.describe();
  const picDark = session.picture(1);
  session.tap("settings-signout");
  session.tap("Sign Out");
  const s7SignedOut = session.describe();
  report.screens.settings = {
    appearance: s7.appearance,
    accountEmail: s7.elements.find((e) => e.testID === "settings-account-email")?.label ?? "",
    darkPngBytes: picDark.byteLength,
    returnedToSignIn: s7SignedOut.elements.some((e) => e.testID === "signin-screen"),
  };

  session.destroy();
  return report;
}
`,
    "utf8",
  );

  bundleNodeRunner(runnerSrc, runnerOut);

  const { runSimulatorSuite } = await import(runnerOut);
  const wasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");
  const extWasm = process.env.WELT_SIMULATOR_WASM;
  const report = await runSimulatorSuite(wasmPath, extWasm);

  assert.equal(report.screens.signIn.hasEmail, true);
  assert.equal(report.screens.signIn.isPng, true);
  assert.ok(report.screens.signIn.pngBytes > 5000);
  assert.equal(report.screens.signInValidation.errorText, "Enter a valid email address.");

  assert.equal(report.screens.catalog.title, "Catalog");
  assert.equal(report.screens.catalog.countLabel, "1000 Records");
  assert.equal(report.screens.catalog.scrolled, true);
  assert.equal(report.screens.catalog.isPng, true);

  assert.equal(report.screens.detail.detailTitle, "Item #15 — Welt Record");
  assert.match(report.screens.detail.bodyText, /Selectable nested note: item-15/);
  assert.equal(report.screens.detail.starBefore, "Save");
  assert.equal(report.screens.detail.starAfter, "Saved");

  assert.equal(report.screens.sheet.opened, true);
  assert.equal(report.screens.sheet.dismissed, true);

  assert.equal(report.screens.form.savedBanner, 'Saved "Field Observation 1001"');
  assert.equal(report.screens.form.urgentValue, "on");
  assert.equal(report.screens.catalogAfterAdd.countLabel, "1001 Records");

  assert.equal(report.screens.settings.appearance, "dark");
  assert.equal(report.screens.settings.accountEmail, "alex@welt.dev");
  assert.equal(report.screens.settings.returnedToSignIn, true);
});
