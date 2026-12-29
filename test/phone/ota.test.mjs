import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("OTA updater: Ed25519 signed delta updates, trial boot, and automatic crash rollback", async () => {
  const ota = await import("../../packages/welt/dist/native/ota.js");
  assert.equal(typeof ota.OtaUpdater, "function", "OtaUpdater must be exported from welt/native");

  const dir = mkdtempSync(join(tmpdir(), "welt-ota-test-"));
  try {
    const keys = ota.generateOtaKeyPair();
    const updater = new ota.OtaUpdater(dir, keys.publicKeyRawBase64);

    // Initial boot falls back to embedded bundle
    const boot0 = updater.selectBootRelease();
    assert.equal(boot0.source, "embedded");
    assert.equal(boot0.releaseId, null);

    // Release v1: 3 modules
    const v1Files = {
      "app.js": "console.log('v1');",
      "chunks/shared.js": "export const SHARED = 42;",
      "assets/config.json": '{"env":"prod"}',
    };
    const m1 = ota.buildOtaManifest({
      version: 1,
      releaseId: "rel-1",
      entryModule: "app.js",
      files: v1Files,
      baseUrl: "https://updates.welt.example/r1",
    });
    const signed1 = ota.signOtaManifest(m1, keys.privateKeyPem, "k1");
    assert.equal(ota.verifyOtaManifestSignature(signed1, keys.publicKeyRawBase64), true);

    const fetched1 = [];
    const stage1 = await updater.stageUpdate(signed1, async (relPath) => {
      fetched1.push(relPath);
      return new TextEncoder().encode(v1Files[relPath]);
    });
    assert.equal(stage1.ok, true);
    assert.deepEqual([...stage1.downloadedModules].sort(), ["app.js", "assets/config.json", "chunks/shared.js"]);
    assert.deepEqual(stage1.reusedModules, []);

    // First start of v1 is a trial
    const boot1Trial = updater.selectBootRelease();
    assert.equal(boot1Trial.source, "trial");
    assert.equal(boot1Trial.releaseId, "rel-1");
    assert.equal(readFileSync(boot1Trial.entryPath, "utf8"), "console.log('v1');");

    // Healthy first frame promotes trial -> permanent active
    assert.equal(updater.markBootHealthy(), true);
    const boot1Active = updater.selectBootRelease();
    assert.equal(boot1Active.source, "active");
    assert.equal(boot1Active.releaseId, "rel-1");

    // Release v2: ONLY app.js changed; shared.js and config.json unchanged -> delta download!
    const v2Files = {
      "app.js": "throw new Error('simulated crash in v2');",
      "chunks/shared.js": v1Files["chunks/shared.js"],
      "assets/config.json": v1Files["assets/config.json"],
    };
    const m2 = ota.buildOtaManifest({
      version: 2,
      releaseId: "rel-2-bad",
      entryModule: "app.js",
      files: v2Files,
      baseUrl: "https://updates.welt.example/r2",
    });
    const signed2 = ota.signOtaManifest(m2, keys.privateKeyPem, "k1");
    const fetched2 = [];
    const stage2 = await updater.stageUpdate(signed2, async (relPath) => {
      fetched2.push(relPath);
      return new TextEncoder().encode(v2Files[relPath]);
    });
    assert.equal(stage2.ok, true);
    assert.deepEqual(fetched2, ["app.js"], "Only changed modules should be downloaded");
    assert.deepEqual(stage2.downloadedModules, ["app.js"]);
    assert.deepEqual([...stage2.reusedModules].sort(), ["assets/config.json", "chunks/shared.js"]);

    // First start of v2 is a trial -> simulate crash by NOT calling markBootHealthy()
    const boot2Trial = updater.selectBootRelease();
    assert.equal(boot2Trial.source, "trial");
    assert.equal(boot2Trial.releaseId, "rel-2-bad");

    // Next start detects crash and automatically rolls back to rel-1!
    const bootAfterCrash = updater.selectBootRelease();
    assert.equal(bootAfterCrash.source, "active");
    assert.equal(bootAfterCrash.releaseId, "rel-1");
    assert.equal(bootAfterCrash.rolledBackFrom, "rel-2-bad");
    assert.equal(readFileSync(bootAfterCrash.entryPath, "utf8"), "console.log('v1');");

    // Crashed release is blacklisted and cannot be re-staged
    const reStageBad = await updater.stageUpdate(signed2, async (relPath) =>
      new TextEncoder().encode(v2Files[relPath]),
    );
    assert.equal(reStageBad.ok, false);
    assert.equal(reStageBad.error.code, "RELEASE_BLACKLISTED");

    // Release v3 succeeds and promotes cleanly
    const v3Files = {
      "app.js": "console.log('v3-fixed');",
      "chunks/shared.js": v1Files["chunks/shared.js"],
      "assets/config.json": v1Files["assets/config.json"],
    };
    const m3 = ota.buildOtaManifest({
      version: 3,
      releaseId: "rel-3",
      entryModule: "app.js",
      files: v3Files,
      baseUrl: "https://updates.welt.example/r3",
    });
    const signed3 = ota.signOtaManifest(m3, keys.privateKeyPem, "k1");
    const stage3 = await updater.stageUpdate(signed3, async (relPath) =>
      new TextEncoder().encode(v3Files[relPath]),
    );
    assert.equal(stage3.ok, true);
    assert.deepEqual(stage3.downloadedModules, ["app.js"]);
    assert.equal(updater.selectBootRelease().source, "trial");
    assert.equal(updater.markBootHealthy(), true);
    const boot3 = updater.selectBootRelease();
    assert.equal(boot3.source, "active");
    assert.equal(boot3.releaseId, "rel-3");
    assert.equal(boot3.rolledBackFrom, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OTA attacks: wrong signature, old version replay, cut download, and path escape are all refused", async () => {
  const ota = await import("../../packages/welt/dist/native/ota.js");
  const dir = mkdtempSync(join(tmpdir(), "welt-ota-attacks-"));
  const parentSentinel = join(dir, "escaped.js");
  try {
    const trusted = ota.generateOtaKeyPair();
    const attacker = ota.generateOtaKeyPair();
    const updater = new ota.OtaUpdater(join(dir, "storage"), trusted.publicKeyRawBase64);

    // Seed legitimate v2 active release first
    const v2Body = "console.log('good-v2');";
    const m2 = ota.buildOtaManifest({
      version: 2,
      releaseId: "rel-2",
      entryModule: "app.js",
      files: { "app.js": v2Body },
      baseUrl: "https://updates.welt.example/r2",
    });
    const s2 = ota.signOtaManifest(m2, trusted.privateKeyPem);
    const st2 = await updater.stageUpdate(s2, async () => new TextEncoder().encode(v2Body));
    assert.equal(st2.ok, true);
    assert.equal(updater.selectBootRelease().source, "trial");
    assert.equal(updater.markBootHealthy(), true);

    // ATTACK 1a: Wrong signing key
    const mBadKey = ota.buildOtaManifest({
      version: 3,
      releaseId: "rel-3-attacker",
      entryModule: "app.js",
      files: { "app.js": "pwn()" },
      baseUrl: "https://evil.example",
    });
    const badKeySigned = ota.signOtaManifest(mBadKey, attacker.privateKeyPem);
    const res1a = await updater.stageUpdate(badKeySigned, async () => new TextEncoder().encode("pwn()"));
    assert.equal(res1a.ok, false);
    assert.equal(res1a.error.code, "BAD_SIGNATURE");

    // ATTACK 1b: Tampered manifest after valid signature
    const validForTamper = ota.signOtaManifest(mBadKey, trusted.privateKeyPem);
    const tampered = {
      ...validForTamper,
      manifest: { ...validForTamper.manifest, version: 4 },
    };
    const res1b = await updater.stageUpdate(tampered, async () => new TextEncoder().encode("pwn()"));
    assert.equal(res1b.ok, false);
    assert.equal(res1b.error.code, "BAD_SIGNATURE");

    // ATTACK 2: Old version replay / downgrade (v1 and same version v2)
    const mOld = ota.buildOtaManifest({
      version: 1,
      releaseId: "rel-1-old",
      entryModule: "app.js",
      files: { "app.js": "console.log('old-v1');" },
      baseUrl: "https://updates.welt.example/r1",
    });
    const res2a = await updater.stageUpdate(ota.signOtaManifest(mOld, trusted.privateKeyPem), async () =>
      new TextEncoder().encode("console.log('old-v1');"),
    );
    assert.equal(res2a.ok, false);
    assert.equal(res2a.error.code, "DOWNGRADE_REJECTED");

    const res2b = await updater.stageUpdate(s2, async () => new TextEncoder().encode(v2Body));
    assert.equal(res2b.ok, false);
    assert.equal(res2b.error.code, "DOWNGRADE_REJECTED");

    // ATTACK 3a: Cut / truncated download
    const v3Body = "console.log('complete-v3-payload');";
    const m3 = ota.buildOtaManifest({
      version: 3,
      releaseId: "rel-3-cut",
      entryModule: "app.js",
      files: { "app.js": v3Body },
      baseUrl: "https://updates.welt.example/r3",
    });
    const s3 = ota.signOtaManifest(m3, trusted.privateKeyPem);
    const res3a = await updater.stageUpdate(s3, async () =>
      new TextEncoder().encode(v3Body.slice(0, 12)),
    );
    assert.equal(res3a.ok, false);
    assert.equal(res3a.error.code, "INCOMPLETE_DOWNLOAD");

    // ATTACK 3b: Same-length corrupted download (SHA-256 mismatch)
    const res3b = await updater.stageUpdate(s3, async () =>
      new TextEncoder().encode(v3Body.replace("complete", "corrupt!")),
    );
    assert.equal(res3b.ok, false);
    assert.equal(res3b.error.code, "HASH_MISMATCH");

    // ATTACK 4: Path escapes (even if validly signed!)
    const escapePaths = [
      "../escaped.js",
      "chunks/../../escaped.js",
      "/etc/passwd",
      "chunks\\..\\escaped.js",
      "app\x00.js",
      "chunks//app.js",
    ];
    for (let i = 0; i < escapePaths.length; i++) {
      const badPath = escapePaths[i];
      const payload = new TextEncoder().encode("escape");
      const evilManifest = {
        version: 10 + i,
        releaseId: `rel-esc-${i}`,
        createdAt: "2026-12-29T00:00:00Z",
        entryModule: badPath,
        modules: {
          [badPath]: {
            sha256: ota.sha256Hex(payload),
            size: payload.byteLength,
            url: "https://updates.welt.example/esc",
          },
        },
      };
      const signedEvil = ota.signOtaManifest(evilManifest, trusted.privateKeyPem);
      const resEsc = await updater.stageUpdate(signedEvil, async () => payload);
      assert.equal(resEsc.ok, false, `Path escape "${badPath}" must be rejected`);
      assert.equal(resEsc.error.code, "PATH_ESCAPE");
    }

    // Path escape via releaseId itself
    const evilRelId = {
      version: 99,
      releaseId: "../../escaped",
      createdAt: "2026-12-29T00:00:00Z",
      entryModule: "app.js",
      modules: {
        "app.js": {
          sha256: ota.sha256Hex(new TextEncoder().encode("x")),
          size: 1,
          url: "https://updates.welt.example/x",
        },
      },
    };
    const resRelEsc = await updater.stageUpdate(ota.signOtaManifest(evilRelId, trusted.privateKeyPem), async () =>
      new TextEncoder().encode("x"),
    );
    assert.equal(resRelEsc.ok, false);
    assert.equal(resRelEsc.error.code, "PATH_ESCAPE");
    assert.equal(existsSync(parentSentinel), false, "No file may be written outside release dir");

    // Active release must remain intact after all attacks!
    const stillActive = updater.selectBootRelease();
    assert.equal(stillActive.source, "active");
    assert.equal(stillActive.releaseId, "rel-2");
    assert.equal(readFileSync(stillActive.entryPath, "utf8"), v2Body);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
