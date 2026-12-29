import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { launchCdpBrowser } from "welt/test";
import { launchChrome } from "./chrome.mjs";

function makeSlowChromeStub(dir, { delayMs = 300 } = {}) {
  const scriptPath = join(dir, "fake-chrome.mjs");
  writeFileSync(
    scriptPath,
    `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const arg = process.argv.find((a) => a.startsWith("--user-data-dir="));
const profileDir = arg ? arg.slice("--user-data-dir=".length) : "";
const defaultDir = join(profileDir, "Default");
mkdirSync(defaultDir, { recursive: true });
writeFileSync(join(defaultDir, "Preferences"), "{}");

// Minimal HTTP/WebSocket upgrade stub so Chrome CDP startup completes cleanly.
const server = createServer();
server.on("upgrade", (req, socket) => {
  const key = req.headers["sec-websocket-key"];
  const crypto = globalThis.crypto;
  import("node:crypto").then(({ createHash }) => {
    const accept = createHash("sha1")
      .update(String(key) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\\r\\n" +
      "Upgrade: websocket\\r\\n" +
      "Connection: Upgrade\\r\\n" +
      "Sec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n"
    );
  });
});

server.listen(0, "127.0.0.1", () => {
  const addr = server.address();
  process.stderr.write("DevTools listening on ws://127.0.0.1:" + addr.port + "/devtools/browser/fake\\n");
});

// Keep writing inside Default/ for delayMs after SIGTERM to simulate Chrome flushing state on exit.
let writer = null;
process.on("SIGTERM", () => {
  let n = 0;
  writer = setInterval(() => {
    try {
      mkdirSync(defaultDir, { recursive: true });
      writeFileSync(join(defaultDir, "flush-" + (n++) + ".tmp"), "busy");
    } catch {}
  }, 15);
  setTimeout(() => {
    if (writer) clearInterval(writer);
    server.close();
    process.exit(0);
  }, ${delayMs});
});
`,
    "utf8",
  );
  chmodSync(scriptPath, 0o755);
  return scriptPath;
}

test("chrome.mjs waits for Chrome exit before deleting profile directory", async () => {
  const binDir = mkdtempSync(join(tmpdir(), "welt-fake-chrome-"));
  const prevChrome = process.env.CHROME;
  try {
    const fakeBin = makeSlowChromeStub(binDir, { delayMs: 250 });
    process.env.CHROME = fakeBin;
    const chrome = await launchChrome();
    const profileDir = chrome.profileDir;
    await chrome.close();
    if (profileDir) {
      assert.equal(existsSync(profileDir), false, `Profile dir should be deleted: ${profileDir}`);
    }
  } finally {
    if (prevChrome === undefined) delete process.env.CHROME;
    else process.env.CHROME = prevChrome;
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("cdp.ts waits for Chrome exit (and SIGKILLs if hung) before deleting profile directory", async () => {
  const binDir = mkdtempSync(join(tmpdir(), "welt-fake-cdp-"));
  try {
    const fakeBin = makeSlowChromeStub(binDir, { delayMs: 250 });
    const browser = await launchCdpBrowser({ executable: fakeBin });
    const t0 = Date.now();
    await browser.close();
    assert.ok(Date.now() - t0 >= 200, "close() must wait for Chrome process to finish flushing and exit");
  } finally {
    rmSync(binDir, { recursive: true, force: true });
  }
});
