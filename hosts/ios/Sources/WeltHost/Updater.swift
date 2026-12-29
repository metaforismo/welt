import CryptoKit
import Foundation

public struct WeltOtaModuleEntry: Codable, Equatable, Sendable {
    public let sha256: String
    public let size: Int
    public let url: String

    public init(sha256: String, size: Int, url: String) {
        self.sha256 = sha256
        self.size = size
        self.url = url
    }
}

public struct WeltOtaManifest: Codable, Equatable, Sendable {
    public let version: Int
    public let releaseId: String
    public let createdAt: String
    public let entryModule: String
    public let modules: [String: WeltOtaModuleEntry]

    public init(
        version: Int,
        releaseId: String,
        createdAt: String,
        entryModule: String,
        modules: [String: WeltOtaModuleEntry]
    ) {
        self.version = version
        self.releaseId = releaseId
        self.createdAt = createdAt
        self.entryModule = entryModule
        self.modules = modules
    }
}

public struct WeltSignedOtaManifest: Codable, Equatable, Sendable {
    public let manifest: WeltOtaManifest
    public let signatureBase64: String
    public let keyId: String?

    public init(manifest: WeltOtaManifest, signatureBase64: String, keyId: String? = nil) {
        self.manifest = manifest
        self.signatureBase64 = signatureBase64
        self.keyId = keyId
    }
}

public struct WeltOtaError: Error, Equatable, Sendable {
    public let code: String
    public let reason: String

    public init(code: String, reason: String) {
        self.code = code
        self.reason = reason
    }
}

public struct WeltOtaStageSummary: Equatable, Sendable {
    public let releaseId: String
    public let version: Int
    public let downloadedModules: [String]
    public let reusedModules: [String]
}

public struct WeltOtaState: Codable, Equatable, Sendable {
    public var activeReleaseId: String?
    public var previousReleaseId: String?
    public var highestVersion: Int
    public var pendingTrialReleaseId: String?
    public var trialBootAttempted: Bool
    public var failedReleaseIds: [String]
    public var activeModuleHashes: [String: String]

    public static let empty = WeltOtaState(
        activeReleaseId: nil,
        previousReleaseId: nil,
        highestVersion: 0,
        pendingTrialReleaseId: nil,
        trialBootAttempted: false,
        failedReleaseIds: [],
        activeModuleHashes: [:]
    )
}

public enum WeltOtaBootSource: String, Equatable, Sendable {
    case embedded
    case active
    case trial
}

public struct WeltOtaBootSelection: Equatable, Sendable {
    public let source: WeltOtaBootSource
    public let releaseId: String?
    public let entryURL: URL?
    public let rolledBackFrom: String?
}

public typealias WeltOtaModuleFetcher = (_ relPath: String, _ entry: WeltOtaModuleEntry) async throws -> Data

/// Signed delta OTA updater powered by Apple `CryptoKit` (Ed25519 + SHA-256).
///
/// Guarantees:
/// - Ed25519 manifest signature checked before touching state or disk.
/// - Strict POSIX relative path validation and realpath prefix check (blocks path escapes).
/// - Monotonic version anti-rollback and crash blacklist.
/// - Delta updates: unchanged modules whose verified SHA-256 matches the active release are copied locally.
/// - Trial boot: first start after update marks `trialBootAttempted = true` before JS runs;
///   if the process crashes before `markBootHealthy()`, the next boot automatically rolls back.
public final class WeltUpdater: @unchecked Sendable {
    private static let domainHeader = "WELT-OTA-V1"
    private static let maxModules = 10_000
    private static let maxModuleBytes = 64 * 1024 * 1024

    public let storageDirectory: URL
    private let releasesDirectory: URL
    private let stateURL: URL
    private let publicKey: Curve25519.Signing.PublicKey
    private let fm = FileManager.default
    private let lock = NSLock()

    public init(storageDirectory: URL, publicKeyRawBase64: String) throws {
        guard let rawKey = Data(base64Encoded: publicKeyRawBase64), rawKey.count == 32 else {
            throw WeltOtaError(code: "INVALID_KEY", reason: "Expected 32-byte base64 Ed25519 public key.")
        }
        self.publicKey = try Curve25519.Signing.PublicKey(rawRepresentation: rawKey)
        self.storageDirectory = storageDirectory.standardizedFileURL
        self.releasesDirectory = self.storageDirectory.appendingPathComponent("releases", isDirectory: true)
        self.stateURL = self.storageDirectory.appendingPathComponent("ota-state.json", isDirectory: false)
        try fm.createDirectory(at: releasesDirectory, withIntermediateDirectories: true)
    }

    // MARK: - Canonical Format, Hashing & Signatures

    public static func sha256Hex(_ data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Deterministic canonical bytes matching `packages/welt/src/native/ota.ts` byte-for-byte.
    public static func canonicalManifestData(_ manifest: WeltOtaManifest) -> Data {
        let sortedNames = manifest.modules.keys.sorted { $0.utf8.lexicographicallyPrecedes($1.utf8) }
        var lines: [String] = [
            domainHeader,
            "version=\(manifest.version)",
            "releaseId=\(manifest.releaseId)",
            "createdAt=\(manifest.createdAt)",
            "entryModule=\(manifest.entryModule)",
            "moduleCount=\(sortedNames.count)",
        ]
        lines.reserveCapacity(6 + sortedNames.count)
        for name in sortedNames {
            if let m = manifest.modules[name] {
                lines.append("mod=\(name)|\(m.sha256)|\(m.size)|\(m.url)")
            }
        }
        let joined = lines.joined(separator: "\n") + "\n"
        return Data(joined.utf8)
    }

    public static func signManifest(
        _ manifest: WeltOtaManifest,
        privateKey: Curve25519.Signing.PrivateKey,
        keyId: String? = nil
    ) throws -> WeltSignedOtaManifest {
        let canonical = canonicalManifestData(manifest)
        let sig = try privateKey.signature(for: canonical)
        return WeltSignedOtaManifest(
            manifest: manifest,
            signatureBase64: sig.base64EncodedString(),
            keyId: keyId
        )
    }

    public func verifySignature(_ signed: WeltSignedOtaManifest) -> Bool {
        guard let sig = Data(base64Encoded: signed.signatureBase64), sig.count == 64 else {
            return false
        }
        let canonical = Self.canonicalManifestData(signed.manifest)
        return publicKey.isValidSignature(sig, for: canonical)
    }

    // MARK: - Strict Validation

    public static func isValidReleaseId(_ id: String) -> Bool {
        guard !id.isEmpty, id.utf8.count <= 64 else { return false }
        let bytes = Array(id.utf8)
        let first = bytes[0]
        let firstOk = (first >= 48 && first <= 57) || (first >= 65 && first <= 90) || (first >= 97 && first <= 122)
        guard firstOk else { return false }
        for b in bytes {
            let ok = (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122)
                || b == 46 || b == 95 || b == 45 // . _ -
            if !ok { return false }
        }
        if id == "." || id == ".." || id.contains("..") { return false }
        return true
    }

    public static func isValidSha256Hex(_ hex: String) -> Bool {
        guard hex.utf8.count == 64 else { return false }
        for b in hex.utf8 {
            let ok = (b >= 48 && b <= 57) || (b >= 97 && b <= 102)
            if !ok { return false }
        }
        return true
    }

    public static func validateModulePath(_ relPath: String) -> WeltOtaError? {
        guard !relPath.isEmpty, relPath.utf8.count <= 256 else {
            return WeltOtaError(code: "PATH_ESCAPE", reason: "Invalid module path length.")
        }
        if relPath.hasPrefix("/") || relPath.hasPrefix("\\") || relPath.contains("\\") || relPath.contains(":") {
            return WeltOtaError(code: "PATH_ESCAPE", reason: "Absolute or non-POSIX module path rejected: \(relPath)")
        }
        for b in relPath.utf8 {
            if b < 0x20 || b == 0x7f {
                return WeltOtaError(code: "PATH_ESCAPE", reason: "Control byte in module path rejected.")
            }
        }
        let segments = relPath.split(separator: "/", omittingEmptySubsequences: false)
        for seg in segments {
            if seg.isEmpty || seg == "." || seg == ".." {
                return WeltOtaError(code: "PATH_ESCAPE", reason: "Path traversal segment rejected: \(relPath)")
            }
        }
        return nil
    }

    private func safeFileURL(in baseDir: URL, relPath: String) -> URL? {
        guard Self.validateModulePath(relPath) == nil else { return nil }
        let baseStd = baseDir.resolvingSymlinksInPath().standardizedFileURL
        let candidate = baseStd.appendingPathComponent(relPath).standardizedFileURL
        let basePrefix = baseStd.path.hasSuffix("/") ? baseStd.path : baseStd.path + "/"
        guard candidate.path.hasPrefix(basePrefix) else { return nil }
        return candidate
    }

    // MARK: - Persistence

    public func readState() -> WeltOtaState {
        lock.withLock { readStateUnlocked() }
    }

    private func readStateUnlocked() -> WeltOtaState {
        guard let data = try? Data(contentsOf: stateURL),
              let decoded = try? JSONDecoder().decode(WeltOtaState.self, from: data) else {
            return .empty
        }
        return decoded
    }

    private func writeStateUnlocked(_ state: WeltOtaState) throws {
        let data = try JSONEncoder().encode(state)
        try data.write(to: stateURL, options: [.atomic])
    }

    // MARK: - Stage Delta Update

    public func stageUpdate(
        _ signed: WeltSignedOtaManifest,
        fetcher: WeltOtaModuleFetcher? = nil
    ) async -> Result<WeltOtaStageSummary, WeltOtaError> {
        let m = signed.manifest
        if m.version < 1 {
            return .failure(WeltOtaError(code: "INVALID_MANIFEST", reason: "Manifest version must be >= 1."))
        }
        if !Self.isValidReleaseId(m.releaseId) {
            return .failure(WeltOtaError(code: "PATH_ESCAPE", reason: "Unsafe releaseId: \(m.releaseId)"))
        }
        if let err = Self.validateModulePath(m.entryModule) {
            return .failure(err)
        }
        if m.modules.isEmpty || m.modules.count > Self.maxModules || m.modules[m.entryModule] == nil {
            return .failure(WeltOtaError(code: "INVALID_MANIFEST", reason: "Invalid modules map or missing entryModule."))
        }
        for (relPath, entry) in m.modules {
            if let err = Self.validateModulePath(relPath) {
                return .failure(err)
            }
            if !Self.isValidSha256Hex(entry.sha256) || entry.size < 0 || entry.size > Self.maxModuleBytes {
                return .failure(WeltOtaError(code: "INVALID_MANIFEST", reason: "Invalid metadata for \(relPath)."))
            }
        }

        // 1. Verify Ed25519 signature via Apple CryptoKit BEFORE reading/writing state or files
        guard verifySignature(signed) else {
            return .failure(WeltOtaError(code: "BAD_SIGNATURE", reason: "Ed25519 manifest signature verification failed."))
        }

        // 2. Anti-rollback and crash blacklist checks
        let currentState = readState()
        if currentState.failedReleaseIds.contains(m.releaseId) {
            return .failure(WeltOtaError(code: "RELEASE_BLACKLISTED", reason: "Release \(m.releaseId) previously failed trial boot."))
        }
        if m.version <= currentState.highestVersion {
            return .failure(WeltOtaError(
                code: "DOWNGRADE_REJECTED",
                reason: "Manifest version \(m.version) <= installed version \(currentState.highestVersion)."
            ))
        }

        // 3. Stage into isolated temporary directory; reuse unchanged modules and download ONLY changed ones
        let stagingDir = releasesDirectory.appendingPathComponent(".staging-\(m.releaseId)-\(UUID().uuidString)", isDirectory: true)
        let finalDir = releasesDirectory.appendingPathComponent(m.releaseId, isDirectory: true)
        do {
            try fm.createDirectory(at: stagingDir, withIntermediateDirectories: true)
        } catch {
            return .failure(WeltOtaError(code: "IO_ERROR", reason: error.localizedDescription))
        }
        defer { try? fm.removeItem(at: stagingDir) }

        let activeDir: URL? = currentState.activeReleaseId.map {
            releasesDirectory.appendingPathComponent($0, isDirectory: true)
        }
        let sortedPaths = m.modules.keys.sorted { $0.utf8.lexicographicallyPrecedes($1.utf8) }
        var downloaded: [String] = []
        var reused: [String] = []

        let activeFetcher: WeltOtaModuleFetcher = fetcher ?? { _, entry in
            guard let url = URL(string: entry.url),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "https" || scheme == "http" else {
                throw WeltOtaError(code: "FETCH_FAILED", reason: "Invalid module URL \(entry.url)")
            }
            let (data, response) = try await URLSession.shared.data(from: url)
            if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                throw WeltOtaError(code: "FETCH_FAILED", reason: "HTTP \(http.statusCode) for \(entry.url)")
            }
            return data
        }

        for relPath in sortedPaths {
            guard let entry = m.modules[relPath] else { continue }
            guard let destURL = safeFileURL(in: stagingDir, relPath: relPath) else {
                return .failure(WeltOtaError(code: "PATH_ESCAPE", reason: "Resolved path escaped staging directory: \(relPath)"))
            }
            do {
                try fm.createDirectory(at: destURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            } catch {
                return .failure(WeltOtaError(code: "IO_ERROR", reason: error.localizedDescription))
            }

            // Delta reuse: if active release has identical verified SHA-256 and byte length, copy locally
            if let activeDir,
               currentState.activeModuleHashes[relPath] == entry.sha256,
               let prevURL = safeFileURL(in: activeDir, relPath: relPath),
               let prevBytes = try? Data(contentsOf: prevURL),
               prevBytes.count == entry.size,
               Self.sha256Hex(prevBytes) == entry.sha256 {
                do {
                    try prevBytes.write(to: destURL, options: [.atomic])
                    reused.append(relPath)
                    continue
                } catch {
                    return .failure(WeltOtaError(code: "IO_ERROR", reason: error.localizedDescription))
                }
            }

            // Download changed/new module and verify exact byte count + SHA-256
            let bytes: Data
            do {
                bytes = try await activeFetcher(relPath, entry)
            } catch let otaErr as WeltOtaError {
                return .failure(otaErr)
            } catch {
                return .failure(WeltOtaError(code: "FETCH_FAILED", reason: error.localizedDescription))
            }

            if bytes.count != entry.size {
                return .failure(WeltOtaError(
                    code: "INCOMPLETE_DOWNLOAD",
                    reason: "Module \(relPath) truncated: expected \(entry.size) bytes, got \(bytes.count)."
                ))
            }
            let actualHash = Self.sha256Hex(bytes)
            if actualHash != entry.sha256 {
                return .failure(WeltOtaError(
                    code: "HASH_MISMATCH",
                    reason: "Module \(relPath) SHA-256 mismatch: expected \(entry.sha256), got \(actualHash)."
                ))
            }
            do {
                try bytes.write(to: destURL, options: [.atomic])
                downloaded.append(relPath)
            } catch {
                return .failure(WeltOtaError(code: "IO_ERROR", reason: error.localizedDescription))
            }
        }

        // Write verified manifest metadata and atomically promote into finalDir
        do {
            let metaBytes = try JSONEncoder().encode(m)
            try metaBytes.write(to: stagingDir.appendingPathComponent(".welt-manifest.json"), options: [.atomic])
            if fm.fileExists(atPath: finalDir.path) {
                try fm.removeItem(at: finalDir)
            }
            try fm.moveItem(at: stagingDir, to: finalDir)

            try lock.withLock {
                var nextState = readStateUnlocked()
                nextState.pendingTrialReleaseId = m.releaseId
                nextState.trialBootAttempted = false
                nextState.highestVersion = m.version
                try writeStateUnlocked(nextState)
            }
        } catch {
            return .failure(WeltOtaError(code: "IO_ERROR", reason: error.localizedDescription))
        }

        return .success(WeltOtaStageSummary(
            releaseId: m.releaseId,
            version: m.version,
            downloadedModules: downloaded,
            reusedModules: reused
        ))
    }

    // MARK: - Trial Boot & Automatic Crash Rollback

    /// Called once on app startup before loading JS.
    /// - If a trial was previously started and never reached `markBootHealthy()`,
    ///   it crashed: blacklist the trial and automatically roll back to the last good release.
    /// - Otherwise, persist `trialBootAttempted = true` BEFORE returning the trial entry URL.
    public func selectBootRelease() -> WeltOtaBootSelection {
        lock.withLock {
            var state = readStateUnlocked()
            var rolledBackFrom: String?

            if let trialId = state.pendingTrialReleaseId {
                if state.trialBootAttempted {
                    // Previous trial crashed before markBootHealthy() -> automatic rollback
                    rolledBackFrom = trialId
                    if !state.failedReleaseIds.contains(trialId) {
                        state.failedReleaseIds.append(trialId)
                    }
                    state.pendingTrialReleaseId = nil
                    state.trialBootAttempted = false
                    try? writeStateUnlocked(state)
                } else if let trialEntry = resolveEntryURLUnlocked(releaseId: trialId) {
                    state.trialBootAttempted = true
                    try? writeStateUnlocked(state)
                    return WeltOtaBootSelection(
                        source: .trial,
                        releaseId: trialId,
                        entryURL: trialEntry,
                        rolledBackFrom: nil
                    )
                } else {
                    state.pendingTrialReleaseId = nil
                    state.trialBootAttempted = false
                    try? writeStateUnlocked(state)
                }
            }

            if let activeId = state.activeReleaseId,
               let activeEntry = resolveEntryURLUnlocked(releaseId: activeId) {
                return WeltOtaBootSelection(
                    source: .active,
                    releaseId: activeId,
                    entryURL: activeEntry,
                    rolledBackFrom: rolledBackFrom
                )
            }

            return WeltOtaBootSelection(
                source: .embedded,
                releaseId: nil,
                entryURL: nil,
                rolledBackFrom: rolledBackFrom
            )
        }
    }

    /// Promotes the running trial release to permanent active status after healthy first frame.
    @discardableResult
    public func markBootHealthy() -> Bool {
        lock.withLock {
            var state = readStateUnlocked()
            guard let trialId = state.pendingTrialReleaseId, state.trialBootAttempted else {
                return false
            }
            let manifestURL = releasesDirectory
                .appendingPathComponent(trialId, isDirectory: true)
                .appendingPathComponent(".welt-manifest.json")
            guard let data = try? Data(contentsOf: manifestURL),
                  let manifest = try? JSONDecoder().decode(WeltOtaManifest.self, from: data) else {
                return false
            }
            var hashes: [String: String] = [:]
            hashes.reserveCapacity(manifest.modules.count)
            for (k, v) in manifest.modules {
                hashes[k] = v.sha256
            }
            state.previousReleaseId = state.activeReleaseId
            state.activeReleaseId = trialId
            state.pendingTrialReleaseId = nil
            state.trialBootAttempted = false
            state.activeModuleHashes = hashes
            do {
                try writeStateUnlocked(state)
                return true
            } catch {
                return false
            }
        }
    }

    private func resolveEntryURLUnlocked(releaseId: String) -> URL? {
        guard Self.isValidReleaseId(releaseId) else { return nil }
        let dir = releasesDirectory.appendingPathComponent(releaseId, isDirectory: true)
        let manifestURL = dir.appendingPathComponent(".welt-manifest.json")
        guard let data = try? Data(contentsOf: manifestURL),
              let manifest = try? JSONDecoder().decode(WeltOtaManifest.self, from: data),
              let entry = safeFileURL(in: dir, relPath: manifest.entryModule),
              fm.fileExists(atPath: entry.path) else {
            return nil
        }
        return entry
    }
}
