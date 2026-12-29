import CryptoKit
import Foundation
import XCTest
@testable import WeltHost

final class UpdaterTests: XCTestCase {
    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("welt-updater-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func makeManifest(version: Int, releaseId: String, files: [String: Data], entry: String = "app.js") -> WeltOtaManifest {
        var mods: [String: WeltOtaModuleEntry] = [:]
        for (path, data) in files {
            mods[path] = WeltOtaModuleEntry(
                sha256: WeltUpdater.sha256Hex(data),
                size: data.count,
                url: "https://updates.welt.example/\(releaseId)/\(path)"
            )
        }
        return WeltOtaManifest(
            version: version,
            releaseId: releaseId,
            createdAt: "2026-12-29T12:00:00Z",
            entryModule: entry,
            modules: mods
        )
    }

    func testCryptoKitSignedDeltaUpdateTrialBootAndCrashAutoRollback() async throws {
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let key = Curve25519.Signing.PrivateKey()
        let pubBase64 = key.publicKey.rawRepresentation.base64EncodedString()
        let updater = try WeltUpdater(storageDirectory: dir, publicKeyRawBase64: pubBase64)

        // Fresh install falls back to embedded bundle
        let boot0 = updater.selectBootRelease()
        XCTAssertEqual(boot0.source, .embedded)
        XCTAssertNil(boot0.releaseId)

        // Release v1 (3 modules)
        let v1Files: [String: Data] = [
            "app.js": Data("console.log('v1');".utf8),
            "chunks/shared.js": Data("export const SHARED = 1;".utf8),
            "assets/meta.json": Data("{\"ok\":true}".utf8),
        ]
        let s1 = try WeltUpdater.signManifest(makeManifest(version: 1, releaseId: "r1", files: v1Files), privateKey: key)
        var fetched1: [String] = []
        let res1 = await updater.stageUpdate(s1) { path, _ in
            fetched1.append(path)
            return v1Files[path]!
        }
        guard case .success(let sum1) = res1 else {
            return XCTFail("Expected v1 stage success, got \(res1)")
        }
        XCTAssertEqual(sum1.downloadedModules.sorted(), ["app.js", "assets/meta.json", "chunks/shared.js"])
        XCTAssertTrue(sum1.reusedModules.isEmpty)

        // First boot is a trial
        let boot1Trial = updater.selectBootRelease()
        XCTAssertEqual(boot1Trial.source, .trial)
        XCTAssertEqual(boot1Trial.releaseId, "r1")
        XCTAssertEqual(try String(contentsOf: boot1Trial.entryURL!, encoding: .utf8), "console.log('v1');")

        // First frame completes -> promotes trial to active
        XCTAssertTrue(updater.markBootHealthy())
        let boot1Active = updater.selectBootRelease()
        XCTAssertEqual(boot1Active.source, .active)
        XCTAssertEqual(boot1Active.releaseId, "r1")

        // Release v2: ONLY app.js changes -> unchanged modules MUST be reused without network fetch
        let v2Files: [String: Data] = [
            "app.js": Data("throw new Error('v2 crash');".utf8),
            "chunks/shared.js": v1Files["chunks/shared.js"]!,
            "assets/meta.json": v1Files["assets/meta.json"]!,
        ]
        let s2 = try WeltUpdater.signManifest(makeManifest(version: 2, releaseId: "r2-crash", files: v2Files), privateKey: key)
        var fetched2: [String] = []
        let res2 = await updater.stageUpdate(s2) { path, _ in
            fetched2.append(path)
            return v2Files[path]!
        }
        guard case .success(let sum2) = res2 else {
            return XCTFail("Expected v2 stage success, got \(res2)")
        }
        XCTAssertEqual(fetched2, ["app.js"], "Only changed modules should be fetched")
        XCTAssertEqual(sum2.downloadedModules, ["app.js"])
        XCTAssertEqual(sum2.reusedModules.sorted(), ["assets/meta.json", "chunks/shared.js"])

        // First boot of v2 is a trial -> simulate crash by NOT calling markBootHealthy()
        let boot2Trial = updater.selectBootRelease()
        XCTAssertEqual(boot2Trial.source, .trial)
        XCTAssertEqual(boot2Trial.releaseId, "r2-crash")

        // Next boot automatically detects crash and rolls back to r1!
        let bootAfterCrash = updater.selectBootRelease()
        XCTAssertEqual(bootAfterCrash.source, .active)
        XCTAssertEqual(bootAfterCrash.releaseId, "r1")
        XCTAssertEqual(bootAfterCrash.rolledBackFrom, "r2-crash")
        XCTAssertEqual(try String(contentsOf: bootAfterCrash.entryURL!, encoding: .utf8), "console.log('v1');")

        // Re-staging the crashed release is blocked
        let reStage = await updater.stageUpdate(s2) { path, _ in v2Files[path]! }
        guard case .failure(let blErr) = reStage else {
            return XCTFail("Expected blacklist refusal")
        }
        XCTAssertEqual(blErr.code, "RELEASE_BLACKLISTED")
    }

    func testAllFourOtaAttacksAreRejectedByCryptoKitUpdater() async throws {
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let storageDir = dir.appendingPathComponent("store", isDirectory: true)
        let trustedKey = Curve25519.Signing.PrivateKey()
        let attackerKey = Curve25519.Signing.PrivateKey()
        let updater = try WeltUpdater(
            storageDirectory: storageDir,
            publicKeyRawBase64: trustedKey.publicKey.rawRepresentation.base64EncodedString()
        )

        // Seed active v2 release
        let goodV2 = Data("console.log('v2-good');".utf8)
        let s2 = try WeltUpdater.signManifest(makeManifest(version: 2, releaseId: "r2", files: ["app.js": goodV2]), privateKey: trustedKey)
        let ok2 = await updater.stageUpdate(s2) { _, _ in goodV2 }
        guard case .success = ok2 else { return XCTFail("Failed seeding v2") }
        XCTAssertEqual(updater.selectBootRelease().source, .trial)
        XCTAssertTrue(updater.markBootHealthy())

        // ATTACK 1a: Wrong signature (attacker's Ed25519 key)
        let badBytes = Data("evil()".utf8)
        let m3 = makeManifest(version: 3, releaseId: "r3-bad", files: ["app.js": badBytes])
        let attackerSigned = try WeltUpdater.signManifest(m3, privateKey: attackerKey)
        let res1a = await updater.stageUpdate(attackerSigned) { _, _ in badBytes }
        guard case .failure(let err1a) = res1a else { return XCTFail("Wrong key must fail") }
        XCTAssertEqual(err1a.code, "BAD_SIGNATURE")

        // ATTACK 1b: Tampered manifest after valid signature
        let validSigned = try WeltUpdater.signManifest(m3, privateKey: trustedKey)
        let tampered = WeltSignedOtaManifest(
            manifest: WeltOtaManifest(
                version: 4,
                releaseId: m3.releaseId,
                createdAt: m3.createdAt,
                entryModule: m3.entryModule,
                modules: m3.modules
            ),
            signatureBase64: validSigned.signatureBase64
        )
        let res1b = await updater.stageUpdate(tampered) { _, _ in badBytes }
        guard case .failure(let err1b) = res1b else { return XCTFail("Tampered manifest must fail") }
        XCTAssertEqual(err1b.code, "BAD_SIGNATURE")

        // ATTACK 2: Old version again (downgrade v1 and replay v2)
        let oldV1 = Data("console.log('v1-old');".utf8)
        let sOld = try WeltUpdater.signManifest(makeManifest(version: 1, releaseId: "r1-old", files: ["app.js": oldV1]), privateKey: trustedKey)
        let res2a = await updater.stageUpdate(sOld) { _, _ in oldV1 }
        guard case .failure(let err2a) = res2a else { return XCTFail("Downgrade must fail") }
        XCTAssertEqual(err2a.code, "DOWNGRADE_REJECTED")

        let res2b = await updater.stageUpdate(s2) { _, _ in goodV2 }
        guard case .failure(let err2b) = res2b else { return XCTFail("Replay must fail") }
        XCTAssertEqual(err2b.code, "DOWNGRADE_REJECTED")

        // ATTACK 3: Cut / truncated download AND corrupted same-length hash mismatch
        let fullV3 = Data("console.log('complete-v3-payload');".utf8)
        let s3 = try WeltUpdater.signManifest(makeManifest(version: 3, releaseId: "r3-cut", files: ["app.js": fullV3]), privateKey: trustedKey)
        let res3a = await updater.stageUpdate(s3) { _, _ in fullV3.prefix(10) }
        guard case .failure(let err3a) = res3a else { return XCTFail("Cut download must fail") }
        XCTAssertEqual(err3a.code, "INCOMPLETE_DOWNLOAD")

        let corruptV3 = Data("console.log('corrupt!-v3-payload');".utf8)
        XCTAssertEqual(corruptV3.count, fullV3.count)
        let res3b = await updater.stageUpdate(s3) { _, _ in corruptV3 }
        guard case .failure(let err3b) = res3b else { return XCTFail("Corrupt hash must fail") }
        XCTAssertEqual(err3b.code, "HASH_MISMATCH")

        // ATTACK 4: Path escape (even when validly signed!)
        let escapePaths = ["../escaped.js", "chunks/../../escaped.js", "/etc/passwd", "a\\b.js", "app\0.js", "a//b.js"]
        let payload = Data("pwn".utf8)
        for (idx, badPath) in escapePaths.enumerated() {
            let evilM = WeltOtaManifest(
                version: 10 + idx,
                releaseId: "r-esc-\(idx)",
                createdAt: "2026-12-29T12:00:00Z",
                entryModule: badPath,
                modules: [
                    badPath: WeltOtaModuleEntry(
                        sha256: WeltUpdater.sha256Hex(payload),
                        size: payload.count,
                        url: "https://updates.welt.example/esc"
                    )
                ]
            )
            let signedEvil = try WeltUpdater.signManifest(evilM, privateKey: trustedKey)
            let resEsc = await updater.stageUpdate(signedEvil) { _, _ in payload }
            guard case .failure(let errEsc) = resEsc else {
                return XCTFail("Path escape \(badPath) must fail")
            }
            XCTAssertEqual(errEsc.code, "PATH_ESCAPE")
        }

        let evilReleaseId = makeManifest(version: 99, releaseId: "../../escaped", files: ["app.js": payload])
        let resRelEsc = await updater.stageUpdate(try WeltUpdater.signManifest(evilReleaseId, privateKey: trustedKey)) { _, _ in payload }
        guard case .failure(let errRelEsc) = resRelEsc else { return XCTFail("Escape releaseId must fail") }
        XCTAssertEqual(errRelEsc.code, "PATH_ESCAPE")

        // Nothing escaped and v2 remains active and untouched
        XCTAssertFalse(FileManager.default.fileExists(atPath: dir.appendingPathComponent("escaped.js").path))
        let stillActive = updater.selectBootRelease()
        XCTAssertEqual(stillActive.source, .active)
        XCTAssertEqual(stillActive.releaseId, "r2")
        XCTAssertEqual(try String(contentsOf: stillActive.entryURL!, encoding: .utf8), "console.log('v2-good');")
    }

    func testCrossLanguageNodeSignedEd25519ManifestVerifiesInAppleCryptoKit() throws {
        // Real Ed25519 vector signed by `packages/welt/src/native/ota.ts` (node:crypto)
        let dir = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: dir) }

        let nodePublicKeyBase64 = "BXT0u3LmuZwET1gImGS50AjLn8pQ20aEz0//XblJcJc="
        let json = """
        {"manifest":{"version":1,"releaseId":"node-v1","createdAt":"2026-12-29T15:00:00Z","entryModule":"app.js","modules":{"app.js":{"sha256":"70acdc41cc0bc57d7185dce3e85731008afbab509183ce840b673ef955e7b371","size":25,"url":"https://cdn.welt.example/v1/app.js"},"lib/a.js":{"sha256":"e9edfa1be3576292f6dd5e70ceec8a7307bf6e76bf830fd77e2c928ccdac0eab","size":17,"url":"https://cdn.welt.example/v1/lib/a.js"}}},"signatureBase64":"lHlSHATZR8LwFZucvq4qfuFfUVC1AbxK4PzE7ZQGXOKD+oyOJWuNSwUI2635jtnB1wNrZHiMA3w6TXXtEYt2DQ==","keyId":"node-key-1"}
        """
        let signed = try JSONDecoder().decode(WeltSignedOtaManifest.self, from: Data(json.utf8))
        let updater = try WeltUpdater(storageDirectory: dir, publicKeyRawBase64: nodePublicKeyBase64)
        XCTAssertTrue(updater.verifySignature(signed), "Apple CryptoKit must verify Node node:crypto Ed25519 manifest signature")
    }
}
