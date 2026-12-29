import { existsSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { SecurityError } from "./security.js";

/**
 * Resolves a request URL pathname strictly inside `rootDir`.
 * Rejects path traversal (.., %2e%2e, double-encoded traversal, backslashes, NUL bytes)
 * and rejects symlinks resolving outside `rootDir`.
 */
export function resolveConfinedPath(rootDir: string, rawUrlPathname: string): string {
  if (rawUrlPathname.includes("\0") || rawUrlPathname.includes("\\")) {
    throw new SecurityError("WELT_ERR_PATH_ESCAPE", 400, "Forbidden path characters.");
  }

  const decoded = decodeSafeOrThrow(rawUrlPathname);
  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.includes("..") ||
    /(%2e|%2f|%5c|%00)/i.test(decoded)
  ) {
    throw new SecurityError("WELT_ERR_PATH_ESCAPE", 400, "Encoded path traversal is forbidden.");
  }

  const segments = decoded.split("/").filter((s) => s.length > 0);
  for (const seg of segments) {
    if (seg === "." || seg === "..") {
      throw new SecurityError("WELT_ERR_PATH_ESCAPE", 400, "Path traversal is forbidden.");
    }
  }

  const absRoot = resolve(rootDir);
  const candidate = resolve(absRoot, ...segments);
  const rel = relative(absRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new SecurityError("WELT_ERR_PATH_ESCAPE", 403, "Path escapes root directory.");
  }

  if (existsSync(candidate)) {
    const realRoot = realpathSync(absRoot);
    const realCandidate = realpathSync(candidate);
    const realRel = relative(realRoot, realCandidate);
    if (realRel.startsWith("..") || isAbsolute(realRel)) {
      throw new SecurityError("WELT_ERR_PATH_ESCAPE", 403, "Symlink escapes root directory.");
    }
    return realCandidate;
  }

  return candidate;
}

function decodeSafeOrThrow(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new SecurityError("WELT_ERR_PATH_ESCAPE", 400, "Malformed percent-encoding in URL path.");
  }
}

export function isReadableFile(absPath: string): boolean {
  try {
    return existsSync(absPath) && statSync(absPath).isFile();
  } catch {
    return false;
  }
}
