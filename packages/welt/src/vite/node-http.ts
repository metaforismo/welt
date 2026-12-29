import { createReadStream, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { computeEtag } from "../server/cache.js";
import { isReadableFile, resolveConfinedPath } from "../server/fs-security.js";
import { SecurityError, extractRawPathname } from "../server/security.js";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

export function contentTypeForFile(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

export function nodeRequestToWeb(req: IncomingMessage, origin: string): Request {
  const rawUrl = req.url ?? "/";
  // Never allow `new URL("//evil.example/...", origin)` to replace the request origin!
  const cleanOrigin = origin.replace(/\/+$/, "");
  const safePath = rawUrl.startsWith("/") ? rawUrl : `/${rawUrl}`;
  const fullUrl = `${cleanOrigin}${safePath}`;
  const headers = new Headers();
  for (const [key, val] of Object.entries(req.headers)) {
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      for (const v of val) headers.append(key, v);
    } else {
      headers.set(key, val);
    }
  }
  // Preserve the exact pre-WHATWG-normalized wire pathname so the handler can reject
  // raw `/%2e%2e` or `/../` even after `new Request()` collapses dot segments.
  headers.set("x-welt-raw-pathname", extractRawPathname(safePath));
  const method = (req.method ?? "GET").toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
  };
  if (hasBody) {
    init.body = Readable.toWeb(req) as unknown as BodyInit;
    init.duplex = "half";
  }
  return new Request(fullUrl, init);
}

export async function writeWebResponseToNode(
  webRes: Response,
  nodeRes: ServerResponse,
): Promise<void> {
  // Emit 103 Early Hints for stylesheet / modulepreload links on 200 HTML responses when supported.
  const linkHeader = webRes.headers.get("link");
  if (
    webRes.status === 200 &&
    linkHeader &&
    (webRes.headers.get("content-type") ?? "").includes("text/html") &&
    typeof nodeRes.writeEarlyHints === "function" &&
    !nodeRes.headersSent
  ) {
    try {
      const links = linkHeader
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (links.length > 0) {
        nodeRes.writeEarlyHints({ link: links });
      }
    } catch {
      // Ignore if client/transport does not accept 103 informational responses.
    }
  }

  nodeRes.statusCode = webRes.status;
  const setCookies =
    typeof webRes.headers.getSetCookie === "function" ? webRes.headers.getSetCookie() : [];
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    nodeRes.setHeader(key, value);
  });
  if (setCookies.length > 0) {
    nodeRes.setHeader("set-cookie", setCookies);
  }

  if (!webRes.body) {
    nodeRes.end();
    return;
  }

  const reader = webRes.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!nodeRes.write(value)) {
        await new Promise<void>((resolve) => nodeRes.once("drain", resolve));
      }
    }
  } finally {
    reader.releaseLock();
    nodeRes.end();
  }
}

export interface ServeStaticResult {
  readonly handled: boolean;
}

export function tryServeConfinedStatic(
  rootDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  options: { readonly immutablePrefix?: string } = {},
): ServeStaticResult {
  const method = (req.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return { handled: false };

  const rawUrl = req.url ?? "/";
  const pathname = rawUrl.split("?")[0] ?? "/";

  let absPath: string;
  try {
    absPath = resolveConfinedPath(rootDir, pathname);
  } catch (err) {
    if (err instanceof SecurityError) {
      res.statusCode = err.status;
      res.setHeader("content-type", "application/json; charset=utf-8");
      res.setHeader("x-content-type-options", "nosniff");
      res.end(JSON.stringify({ error: err.message, code: err.code }));
      return { handled: true };
    }
    return { handled: false };
  }

  if (!isReadableFile(absPath)) {
    return { handled: false };
  }

  const stat = statSync(absPath);
  const etag = computeEtag(`${stat.size}:${stat.mtimeMs}:${absPath}`);
  res.setHeader("content-type", contentTypeForFile(absPath));
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("etag", etag);

  const immutablePrefix = options.immutablePrefix ?? "/assets/";
  if (pathname.startsWith(immutablePrefix)) {
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
  } else {
    res.setHeader("cache-control", "public, max-age=0, must-revalidate");
  }

  if (req.headers["if-none-match"] === etag) {
    res.statusCode = 304;
    res.end();
    return { handled: true };
  }

  res.statusCode = 200;
  res.setHeader("content-length", String(stat.size));
  if (method === "HEAD") {
    res.end();
    return { handled: true };
  }

  if (stat.size <= 65536) {
    res.end(readFileSync(absPath));
  } else {
    createReadStream(absPath).pipe(res);
  }
  return { handled: true };
}
