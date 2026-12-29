import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface OtaModuleEntry {
  readonly sha256: string;
  readonly size: number;
  readonly url: string;
}

export interface OtaManifest {
  readonly version: number;
  readonly releaseId: string;
  readonly createdAt: string;
  readonly entryModule: string;
  readonly modules: Readonly<Record<string, OtaModuleEntry>>;
}

export interface SignedOtaManifest {
  readonly manifest: OtaManifest;
  readonly signatureBase64: string;
  readonly keyId?: string;
}

export type OtaErrorCode =
  | "INVALID_MANIFEST"
  | "BAD_SIGNATURE"
  | "DOWNGRADE_REJECTED"
  | "RELEASE_BLACKLISTED"
  | "PATH_ESCAPE"
  | "INCOMPLETE_DOWNLOAD"
  | "HASH_MISMATCH"
  | "FETCH_FAILED";

export interface OtaError {
  readonly code: OtaErrorCode;
  readonly reason: string;
}

export type OtaStageResult =
  | {
      readonly ok: true;
      readonly releaseId: string;
      readonly version: number;
      readonly downloadedModules: readonly string[];
      readonly reusedModules: readonly string[];
    }
  | { readonly ok: false; readonly error: OtaError };

export interface OtaState {
  activeReleaseId: string | null;
  previousReleaseId: string | null;
  highestVersion: number;
  pendingTrialReleaseId: string | null;
  trialBootAttempted: boolean;
  failedReleaseIds: string[];
  activeModuleHashes: Record<string, string>;
}

export interface OtaBootSelection {
  readonly source: "embedded" | "active" | "trial";
  readonly releaseId: string | null;
  readonly entryPath: string | null;
  readonly rolledBackFrom: string | null;
}

export interface OtaKeyPair {
  readonly publicKeyRawBase64: string;
  readonly publicKeyPem: string;
  readonly privateKeyPem: string;
}

const DOMAIN_PREFIX = "WELT-OTA-V1\n";
const RELEASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

/** Strictly validates a module path against directory traversal, absolute paths, and control bytes. */
export function validateOtaModulePath(relPath: string): OtaError | null {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.length > 256) {
    return { code: "PATH_ESCAPE", reason: `Invalid module path length: "${String(relPath)}"` };
  }
  if (relPath.startsWith("/") || relPath.startsWith("\\") || relPath.includes("\\") || relPath.includes(":")) {
    return { code: "PATH_ESCAPE", reason: `Absolute or non-POSIX module path rejected: "${relPath}"` };
  }
  for (let i = 0; i < relPath.length; i++) {
    const c = relPath.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) {
      return { code: "PATH_ESCAPE", reason: `Control character in module path rejected: "${relPath}"` };
    }
  }
  const segments = relPath.split("/");
  for (const seg of segments) {
    if (seg.length === 0 || seg === "." || seg === "..") {
      return { code: "PATH_ESCAPE", reason: `Path traversal segment rejected in "${relPath}"` };
    }
  }
  return null;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Deterministic canonical byte representation signed by Ed25519.
 * Matches Swift `WeltUpdater.canonicalManifestData(_:)` byte-for-byte.
 */
export function canonicalManifestBytes(manifest: OtaManifest): Uint8Array {
  const sortedNames = Object.keys(manifest.modules).sort();
  const lines: string[] = [
    DOMAIN_PREFIX.trimEnd(),
    `version=${manifest.version}`,
    `releaseId=${manifest.releaseId}`,
    `createdAt=${manifest.createdAt}`,
    `entryModule=${manifest.entryModule}`,
    `moduleCount=${sortedNames.length}`,
  ];
  for (const name of sortedNames) {
    const m = manifest.modules[name]!;
    lines.push(`mod=${name}|${m.sha256}|${m.size}|${m.url}`);
  }
  return new TextEncoder().encode(`${lines.join("\n")}\n`);
}

/** Generates an Ed25519 signing keypair compatible with Apple CryptoKit (`Curve25519.Signing.PublicKey`). */
export function generateOtaKeyPair(): OtaKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" });
  // Ed25519 SPKI DER is 12-byte ASN.1 header + 32-byte raw public key
  const rawPub = spki.subarray(spki.byteLength - 32);
  return {
    publicKeyRawBase64: Buffer.from(rawPub).toString("base64"),
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

function rawPublicKeyToKeyObject(rawPubBase64: string) {
  const raw = Buffer.from(rawPubBase64, "base64");
  if (raw.byteLength !== 32) {
    throw new Error(`Expected 32-byte raw Ed25519 public key, got ${raw.byteLength}`);
  }
  // ASN.1 SPKI prefix for OID 1.3.101.112 (id-Ed25519)
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  return createPublicKey({
    key: Buffer.concat([spkiPrefix, raw]),
    format: "der",
    type: "spki",
  });
}

export function signOtaManifest(
  manifest: OtaManifest,
  privateKeyPem: string,
  keyId?: string,
): SignedOtaManifest {
  const payload = canonicalManifestBytes(manifest);
  const sig = sign(null, payload, createPrivateKey(privateKeyPem));
  return {
    manifest,
    signatureBase64: sig.toString("base64"),
    ...(keyId ? { keyId } : {}),
  };
}

export function verifyOtaManifestSignature(
  signed: SignedOtaManifest,
  publicKeyRawBase64: string,
): boolean {
  try {
    const sig = Buffer.from(signed.signatureBase64, "base64");
    if (sig.byteLength !== 64) return false;
    const keyObj = rawPublicKeyToKeyObject(publicKeyRawBase64);
    const payload = canonicalManifestBytes(signed.manifest);
    return verify(null, payload, keyObj, sig);
  } catch {
    return false;
  }
}

export function buildOtaManifest(input: {
  readonly version: number;
  readonly releaseId: string;
  readonly entryModule: string;
  readonly files: Readonly<Record<string, Uint8Array | string>>;
  readonly baseUrl: string;
  readonly createdAt?: string;
}): OtaManifest {
  const modules: Record<string, OtaModuleEntry> = {};
  const base = input.baseUrl.replace(/\/+$/, "");
  for (const [relPath, raw] of Object.entries(input.files)) {
    const pathErr = validateOtaModulePath(relPath);
    if (pathErr) throw new Error(pathErr.reason);
    const bytes = typeof raw === "string" ? new TextEncoder().encode(raw) : raw;
    modules[relPath] = {
      sha256: sha256Hex(bytes),
      size: bytes.byteLength,
      url: `${base}/${relPath}`,
    };
  }
  return {
    version: input.version,
    releaseId: input.releaseId,
    createdAt: input.createdAt ?? new Date().toISOString(),
    entryModule: input.entryModule,
    modules,
  };
}

export type OtaModuleFetcher = (relPath: string, entry: OtaModuleEntry) => Promise<Uint8Array>;

/**
 * Signed delta OTA updater with trial boots and automatic crash rollback.
 * Identical semantics and canonical Ed25519 format as Swift `WeltUpdater` (`CryptoKit`).
 */
export class OtaUpdater {
  private readonly rootDir: string;
  private readonly releasesDir: string;
  private readonly statePath: string;
  private readonly publicKeyRawBase64: string;

  constructor(storageDir: string, publicKeyRawBase64: string) {
    this.rootDir = resolve(storageDir);
    this.releasesDir = join(this.rootDir, "releases");
    this.statePath = join(this.rootDir, "ota-state.json");
    this.publicKeyRawBase64 = publicKeyRawBase64;
    mkdirSync(this.releasesDir, { recursive: true });
  }

  readState(): OtaState {
    if (!existsSync(this.statePath)) {
      return {
        activeReleaseId: null,
        previousReleaseId: null,
        highestVersion: 0,
        pendingTrialReleaseId: null,
        trialBootAttempted: false,
        failedReleaseIds: [],
        activeModuleHashes: {},
      };
    }
    return JSON.parse(readFileSync(this.statePath, "utf8")) as OtaState;
  }

  private writeState(state: OtaState): void {
    const tmp = `${this.statePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    writeFileSync(this.statePath, readFileSync(tmp));
    rmSync(tmp, { force: true });
  }

  private safeReleaseFile(releaseDir: string, relPath: string): string | null {
    if (validateOtaModulePath(relPath) !== null) return null;
    const base = existsSync(releaseDir) ? realpathSync(releaseDir) : resolve(releaseDir);
    const target = resolve(base, relPath);
    if (!target.startsWith(`${base}/`)) return null;
    return target;
  }

  async stageUpdate(signed: SignedOtaManifest, fetcher: OtaModuleFetcher): Promise<OtaStageResult> {
    const m = signed.manifest;
    if (!m || typeof m !== "object") {
      return { ok: false, error: { code: "INVALID_MANIFEST", reason: "Manifest missing." } };
    }
    if (!Number.isInteger(m.version) || m.version < 1) {
      return { ok: false, error: { code: "INVALID_MANIFEST", reason: `Invalid version ${m.version}` } };
    }
    if (!RELEASE_ID_RE.test(m.releaseId)) {
      return { ok: false, error: { code: "PATH_ESCAPE", reason: `Unsafe releaseId "${m.releaseId}"` } };
    }
    const entryErr = validateOtaModulePath(m.entryModule);
    if (entryErr) return { ok: false, error: entryErr };
    const modEntries = Object.entries(m.modules ?? {});
    if (modEntries.length === 0 || !(m.entryModule in m.modules)) {
      return { ok: false, error: { code: "INVALID_MANIFEST", reason: "entryModule missing from modules map." } };
    }
    for (const [relPath, info] of modEntries) {
      const pErr = validateOtaModulePath(relPath);
      if (pErr) return { ok: false, error: pErr };
      if (!SHA256_RE.test(info.sha256) || !Number.isInteger(info.size) || info.size < 0) {
        return { ok: false, error: { code: "INVALID_MANIFEST", reason: `Invalid module metadata for ${relPath}` } };
      }
    }

    // 1. Verify Ed25519 signature BEFORE touching disk or state
    if (!verifyOtaManifestSignature(signed, this.publicKeyRawBase64)) {
      return { ok: false, error: { code: "BAD_SIGNATURE", reason: "Ed25519 manifest signature verification failed." } };
    }

    // 2. Anti-rollback & crash blacklist check
    const state = this.readState();
    if (state.failedReleaseIds.includes(m.releaseId)) {
      return { ok: false, error: { code: "RELEASE_BLACKLISTED", reason: `Release "${m.releaseId}" previously failed trial boot.` } };
    }
    if (m.version <= state.highestVersion) {
      return {
        ok: false,
        error: {
          code: "DOWNGRADE_REJECTED",
          reason: `Manifest version ${m.version} is not greater than installed version ${state.highestVersion}.`,
        },
      };
    }

    // 3. Stage into isolated temp directory, copying unchanged modules locally and downloading ONLY changed ones
    const stagingDir = join(this.releasesDir, `.staging-${m.releaseId}-${Date.now()}`);
    const finalDir = join(this.releasesDir, m.releaseId);
    mkdirSync(stagingDir, { recursive: true });

    const downloadedModules: string[] = [];
    const reusedModules: string[] = [];

    try {
      const activeDir = state.activeReleaseId ? join(this.releasesDir, state.activeReleaseId) : null;

      for (const [relPath, info] of modEntries) {
        const destFile = this.safeReleaseFile(stagingDir, relPath);
        if (!destFile) {
          return { ok: false, error: { code: "PATH_ESCAPE", reason: `Resolved path escaped staging dir: ${relPath}` } };
        }
        mkdirSync(dirname(destFile), { recursive: true });

        // Reuse unchanged module if active release already has an identical verified hash
        if (activeDir && state.activeModuleHashes[relPath] === info.sha256) {
          const prevFile = this.safeReleaseFile(activeDir, relPath);
          if (prevFile && existsSync(prevFile)) {
            const existingBytes = readFileSync(prevFile);
            if (existingBytes.byteLength === info.size && sha256Hex(existingBytes) === info.sha256) {
              copyFileSync(prevFile, destFile);
              reusedModules.push(relPath);
              continue;
            }
          }
        }

        // Download changed/new module and verify exact byte size + SHA-256
        let bytes: Uint8Array;
        try {
          bytes = await fetcher(relPath, info);
        } catch (err) {
          return {
            ok: false,
            error: { code: "FETCH_FAILED", reason: err instanceof Error ? err.message : String(err) },
          };
        }
        if (bytes.byteLength !== info.size) {
          return {
            ok: false,
            error: {
              code: "INCOMPLETE_DOWNLOAD",
              reason: `Module "${relPath}" truncated: expected ${info.size} bytes, got ${bytes.byteLength}.`,
            },
          };
        }
        const actualHash = sha256Hex(bytes);
        if (actualHash !== info.sha256) {
          return {
            ok: false,
            error: {
              code: "HASH_MISMATCH",
              reason: `Module "${relPath}" SHA-256 mismatch: expected ${info.sha256}, got ${actualHash}.`,
            },
          };
        }
        writeFileSync(destFile, bytes);
        downloadedModules.push(relPath);
      }

      // Persist manifest metadata inside staged dir, then promote staged dir into finalDir
      writeFileSync(join(stagingDir, ".welt-manifest.json"), JSON.stringify(m), "utf8");
      rmSync(finalDir, { recursive: true, force: true });
      mkdirSync(finalDir, { recursive: true });
      for (const [relPath] of modEntries) {
        const src = this.safeReleaseFile(stagingDir, relPath)!;
        const dst = this.safeReleaseFile(finalDir, relPath)!;
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
      }
      copyFileSync(join(stagingDir, ".welt-manifest.json"), join(finalDir, ".welt-manifest.json"));

      // Mark as pending trial boot (first start is a trial!)
      state.pendingTrialReleaseId = m.releaseId;
      state.trialBootAttempted = false;
      state.highestVersion = m.version;
      this.writeState(state);

      return {
        ok: true,
        releaseId: m.releaseId,
        version: m.version,
        downloadedModules,
        reusedModules,
      };
    } finally {
      rmSync(stagingDir, { recursive: true, force: true });
    }
  }

  /**
   * Selects which bundle to boot on app start:
   * - If a pending trial already attempted boot without calling `markBootHealthy()`,
   *   a crash occurred -> automatically blacklists the trial and rolls back to the last good release.
   * - Otherwise, marks `trialBootAttempted = true` on disk BEFORE executing the trial bundle.
   */
  selectBootRelease(): OtaBootSelection {
    const state = this.readState();
    let rolledBackFrom: string | null = null;

    if (state.pendingTrialReleaseId) {
      const trialId = state.pendingTrialReleaseId;
      if (state.trialBootAttempted) {
        // Previous trial crashed before markBootHealthy() -> automatic rollback!
        rolledBackFrom = trialId;
        if (!state.failedReleaseIds.includes(trialId)) {
          state.failedReleaseIds.push(trialId);
        }
        state.pendingTrialReleaseId = null;
        state.trialBootAttempted = false;
        this.writeState(state);
      } else {
        const trialEntry = this.resolveEntryPath(trialId);
        if (trialEntry) {
          state.trialBootAttempted = true;
          this.writeState(state);
          return {
            source: "trial",
            releaseId: trialId,
            entryPath: trialEntry,
            rolledBackFrom: null,
          };
        }
        // Corrupt trial dir -> fall back safely
        state.pendingTrialReleaseId = null;
        state.trialBootAttempted = false;
        this.writeState(state);
      }
    }

    if (state.activeReleaseId) {
      const activeEntry = this.resolveEntryPath(state.activeReleaseId);
      if (activeEntry) {
        return {
          source: "active",
          releaseId: state.activeReleaseId,
          entryPath: activeEntry,
          rolledBackFrom,
        };
      }
    }

    return {
      source: "embedded",
      releaseId: null,
      entryPath: null,
      rolledBackFrom,
    };
  }

  /** Promotes the active trial release to permanent active status after healthy first frame. */
  markBootHealthy(): boolean {
    const state = this.readState();
    if (!state.pendingTrialReleaseId || !state.trialBootAttempted) return false;

    const trialId = state.pendingTrialReleaseId;
    const manifestPath = join(this.releasesDir, trialId, ".welt-manifest.json");
    if (!existsSync(manifestPath)) return false;

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as OtaManifest;
    const hashes: Record<string, string> = {};
    for (const [k, v] of Object.entries(manifest.modules)) {
      hashes[k] = v.sha256;
    }

    state.previousReleaseId = state.activeReleaseId;
    state.activeReleaseId = trialId;
    state.pendingTrialReleaseId = null;
    state.trialBootAttempted = false;
    state.activeModuleHashes = hashes;
    this.writeState(state);
    return true;
  }

  private resolveEntryPath(releaseId: string): string | null {
    if (!RELEASE_ID_RE.test(releaseId)) return null;
    const dir = join(this.releasesDir, releaseId);
    const mp = join(dir, ".welt-manifest.json");
    if (!existsSync(mp)) return null;
    try {
      const manifest = JSON.parse(readFileSync(mp, "utf8")) as OtaManifest;
      const entry = this.safeReleaseFile(dir, manifest.entryModule);
      return entry && existsSync(entry) ? entry : null;
    } catch {
      return null;
    }
  }
}
