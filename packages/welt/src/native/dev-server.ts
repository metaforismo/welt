import { createHash } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export interface DevServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly initialBundle?: string;
  readonly watchDir?: string;
  readonly onFileChange?: (filename: string) => Promise<{
    readonly kind: "fast_refresh" | "reload";
    readonly moduleId?: string;
    readonly code: string;
  } | null>;
  readonly onClientLog?: (level: string, message: string) => void;
}

export interface DevServerHandle {
  readonly port: number;
  readonly url: string;
  readonly wsUrl: string;
  setBundle(code: string): void;
  broadcastFastRefresh(moduleId: string, code: string): number;
  broadcastReload(bundleCode?: string): number;
  clientCount(): number;
  close(): Promise<void>;
}

function sha1Hex(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 12);
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.byteLength;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(
  buf: Buffer,
  onFrame: (opcode: number, payload: Buffer) => void,
): Buffer {
  let offset = 0;
  while (offset + 2 <= buf.byteLength) {
    const b0 = buf[offset]!;
    const b1 = buf[offset + 1]!;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buf.byteLength) break;
      payloadLen = buf.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      if (cursor + 8 > buf.byteLength) break;
      const big = buf.readBigUInt64BE(cursor);
      if (big > BigInt(16 * 1024 * 1024)) return Buffer.alloc(0);
      payloadLen = Number(big);
      cursor += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buf.byteLength) break;

    const payload = Buffer.allocUnsafe(payloadLen);
    if (masked) {
      const m0 = buf[cursor]!;
      const m1 = buf[cursor + 1]!;
      const m2 = buf[cursor + 2]!;
      const m3 = buf[cursor + 3]!;
      cursor += 4;
      const mask = [m0, m1, m2, m3] as const;
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buf[cursor + i]! ^ mask[i & 3]!;
      }
    } else {
      buf.copy(payload, 0, cursor, cursor + payloadLen);
    }

    offset = cursor + payloadLen;
    onFrame(opcode, payload);
  }
  return offset === 0 ? buf : buf.subarray(offset);
}

/**
 * Starts the local Mac development server for iOS phone hosts:
 * - Serves `/bundle.js` over HTTP
 * - Streams live `fast_refresh` and `reload` messages over WebSocket `/__welt_ws`
 * - Zero external dependencies (pure Node `http` + RFC 6455 WebSocket)
 */
export async function createDevServer(options: DevServerOptions = {}): Promise<DevServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 0;
  let currentBundle = options.initialBundle ?? "";
  let currentHash = sha1Hex(currentBundle);
  const clients = new Set<Socket>();
  let watcher: FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const sendText = (sock: Socket, text: string): void => {
    if (sock.destroyed || !sock.writable) return;
    try {
      sock.write(encodeWsFrame(0x1, Buffer.from(text, "utf8")));
    } catch {
      clients.delete(sock);
    }
  };

  const broadcastJson = (payload: Record<string, unknown>): number => {
    const text = JSON.stringify(payload);
    let sent = 0;
    for (const sock of [...clients]) {
      if (sock.destroyed || !sock.writable) {
        clients.delete(sock);
        continue;
      }
      sendText(sock, text);
      sent += 1;
    }
    return sent;
  };

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
    if (req.method === "GET" && urlPath === "/bundle.js") {
      res.writeHead(200, {
        "content-type": "application/javascript; charset=utf-8",
        "cache-control": "no-store",
        "x-welt-bundle-hash": currentHash,
      });
      res.end(currentBundle);
      return;
    }
    if (req.method === "GET" && urlPath === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          hash: currentHash,
          bundleBytes: Buffer.byteLength(currentBundle, "utf8"),
          clients: clients.size,
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });

  server.on("upgrade", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
    if (urlPath !== "/__welt_ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    if (typeof key !== "string" || key.length === 0) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = createHash("sha1")
      .update(key + WS_GUID)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        "",
      ].join("\r\n"),
    );

    clients.add(socket);
    let rxBuf: Buffer = head.byteLength > 0 ? Buffer.from(head) : Buffer.alloc(0);

    const handleFrame = (opcode: number, payload: Buffer): void => {
      if (opcode === 0x8) {
        // Close
        try {
          socket.write(encodeWsFrame(0x8, Buffer.alloc(0)));
        } catch {
          // ignore
        }
        clients.delete(socket);
        socket.end();
      } else if (opcode === 0x9) {
        // Ping -> Pong
        try {
          socket.write(encodeWsFrame(0xa, payload));
        } catch {
          // ignore
        }
      } else if (opcode === 0x1) {
        try {
          const msg = JSON.parse(payload.toString("utf8")) as Record<string, unknown>;
          if (msg["type"] === "log" && options.onClientLog) {
            options.onClientLog(String(msg["level"] ?? "log"), String(msg["message"] ?? ""));
          }
        } catch {
          // ignore malformed client frames
        }
      }
    };

    if (rxBuf.byteLength > 0) {
      rxBuf = decodeWsFrames(rxBuf, handleFrame);
    }

    socket.on("data", (chunk: Buffer) => {
      rxBuf = rxBuf.byteLength === 0 ? chunk : Buffer.concat([rxBuf, chunk]);
      rxBuf = decodeWsFrames(rxBuf, handleFrame);
    });
    socket.on("close", () => {
      clients.delete(socket);
    });
    socket.on("error", () => {
      clients.delete(socket);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;

  if (options.watchDir && options.onFileChange) {
    const onChange = options.onFileChange;
    watcher = watch(options.watchDir, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void onChange(filename)
          .then((result) => {
            if (!result) return;
            if (result.kind === "fast_refresh") {
              broadcastJson({
                type: "fast_refresh",
                moduleId: result.moduleId ?? filename,
                code: result.code,
                hash: sha1Hex(result.code),
              });
            } else {
              currentBundle = result.code;
              currentHash = sha1Hex(currentBundle);
              broadcastJson({
                type: "reload",
                moduleId: "bundle.js",
                code: currentBundle,
                hash: currentHash,
              });
            }
          })
          .catch(() => {
            // keep watching on transient compile error
          });
      }, 80);
    });
  }

  return {
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    wsUrl: `ws://${host}:${actualPort}/__welt_ws`,
    setBundle(code: string) {
      currentBundle = code;
      currentHash = sha1Hex(code);
    },
    broadcastFastRefresh(moduleId: string, code: string) {
      return broadcastJson({
        type: "fast_refresh",
        moduleId,
        code,
        hash: sha1Hex(code),
      });
    },
    broadcastReload(bundleCode?: string) {
      if (bundleCode !== undefined) {
        currentBundle = bundleCode;
        currentHash = sha1Hex(bundleCode);
      }
      return broadcastJson({
        type: "reload",
        moduleId: "bundle.js",
        code: currentBundle,
        hash: currentHash,
      });
    },
    clientCount() {
      return clients.size;
    },
    async close() {
      if (debounceTimer) clearTimeout(debounceTimer);
      watcher?.close();
      for (const sock of [...clients]) {
        try {
          sock.destroy();
        } catch {
          // ignore
        }
      }
      clients.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
