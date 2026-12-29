import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromeSkipReason } from "../env.mjs";

const driveSkip = chromeSkipReason("node --test test/agents/welt-drive.test.mjs");

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const WELT_BIN = join(REPO_ROOT, "packages/welt/dist/cli/bin.js");

function runCliAsync(args, cwd) {
  return new Promise((resolveCli, rejectCli) => {
    const child = spawn(process.execPath, [WELT_BIN, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c) => (stderr += c.toString("utf8")));
    child.once("error", rejectCli);
    child.once("exit", (status) => resolveCli({ status, stdout, stderr }));
  });
}

function createDemoDriveServer() {
  const srv = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/api/ping") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ pong: true, n: url.searchParams.get("n") }));
      return;
    }
    if (url.pathname === "/items/1") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
      <html><head><title>Item 1</title></head><body>
        <main>
          <h1>Item 1</h1>
          <form id="edit">
            <label>Title <input name="title" value="Canvas boot" /></label>
            <label>Category
              <select name="category">
                <option value="shoes">Shoes</option>
                <option value="boots">Boots</option>
              </select>
            </label>
            <button type="submit">Save</button>
          </form>
          <button type="button" id="ping-btn">Ping API</button>
          <p id="status" role="status"></p>
        </main>
        <script>
          console.log("item-page-loaded");
          document.getElementById("edit").addEventListener("submit", (e) => {
            e.preventDefault();
            const t = document.querySelector("[name='title']").value;
            const c = document.querySelector("[name='category']").value;
            console.log("saved:" + t + ":" + c);
            document.getElementById("status").textContent = "Saved " + t + " (" + c + ")";
          });
          document.getElementById("ping-btn").addEventListener("click", async () => {
            await fetch("/api/ping?n=2");
            console.log("ping-complete");
          });
        </script>
      </body></html>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
    <html><head><title>Inventory Home</title></head><body>
      <header><nav><a href="/">Home</a> <a href="/items/1">Edit item</a></nav></header>
      <main>
        <h1>Inventory</h1>
        <p>Track items, inspect layouts, and run deterministic agent checks.</p>
        <button type="button" style="color: rgb(17, 24, 39); background: rgb(243, 244, 246);">Refresh</button>
      </main>
      <script>console.log("home-booted");</script>
    </body></html>`);
  });

  return new Promise((resolveSrv) => {
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      resolveSrv({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            srv.closeAllConnections?.();
            srv.close(() => done());
          }),
      });
    });
  });
}

test("welt describe stays under 400 tokens and welt shot captures PNG", { skip: driveSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-shot-desc-"));
  const srv = await createDemoDriveServer();
  try {
    const descRes = await runCliAsync(["describe", "/", "--url", srv.url, "--root", workDir, "--json"], workDir);
    assert.equal(descRes.status, 0, `describe failed: ${descRes.stderr}\n${descRes.stdout}`);
    const desc = JSON.parse(descRes.stdout.trim());
    assert.equal(desc.ok, true);
    assert.ok(desc.approxTokens > 10 && desc.approxTokens < 400, `Expected < 400 tokens, got ${desc.approxTokens}`);
    assert.match(desc.text, /Inventory/);
    assert.match(desc.text, /Edit item/);
    assert.equal(desc.delta.router.pathname, "/");
    assert.ok(desc.delta.consoleSinceLast.some((m) => m.text.includes("home-booted")));

    const shotOut = join(workDir, "capture.png");
    const shotRes = await runCliAsync(["shot", "/", "--url", srv.url, "--out", shotOut, "--root", workDir, "--json"], workDir);
    assert.equal(shotRes.status, 0, `shot failed: ${shotRes.stderr}\n${shotRes.stdout}`);
    const shot = JSON.parse(shotRes.stdout.trim());
    assert.equal(shot.ok, true);
    assert.ok(existsSync(shotOut));
    const png = readFileSync(shotOut);
    assert.equal(png[0], 0x89);
    assert.equal(png[1], 0x50);
    assert.equal(png[2], 0x4e);
    assert.equal(png[3], 0x47);
  } finally {
    await srv.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("welt drive keeps a persistent 0600 UNIX socket session across commands and reports incremental console, requests, and router state", { skip: driveSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-drive-"));
  const srv = await createDemoDriveServer();
  let socketPath = null;
  try {
    // 1. Start persistent drive session (UNIX socket with 0600 perms, never TCP)
    const startRes = await runCliAsync(["drive", "start", "--url", srv.url, "--root", workDir, "--json"], workDir);
    assert.equal(startRes.status, 0, `drive start failed: ${startRes.stderr}\n${startRes.stdout}`);
    const started = JSON.parse(startRes.stdout.trim());
    assert.equal(started.ok, true);
    socketPath = started.session.socketPath;
    assert.ok(socketPath && existsSync(socketPath), "Expected UNIX socket file");
    const st = statSync(socketPath);
    assert.equal(st.isSocket(), true, "Drive control endpoint must be a local UNIX socket");
    assert.equal(st.mode & 0o777, 0o600, "Drive UNIX socket must have 0600 permissions");

    // 2. Open / -> captures initial console log "home-booted"
    const openRes = JSON.parse(
      (await runCliAsync(["drive", "open", "/", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(openRes.ok, true);
    assert.equal(openRes.delta.router.pathname, "/");
    assert.ok(openRes.delta.consoleSinceLast.some((m) => m.text.includes("home-booted")));

    // 3. Immediate describe -> consoleSinceLast MUST be empty (incremental since last call!)
    const desc2 = JSON.parse(
      (await runCliAsync(["drive", "describe", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(desc2.ok, true);
    assert.equal(desc2.delta.consoleSinceLast.length, 0);
    assert.equal(desc2.delta.requestsSinceLast.length, 0);
    assert.ok(desc2.description.approxTokens < 400);

    // 4. Inspect styles of Refresh button
    const stylesRes = JSON.parse(
      (await runCliAsync(["drive", "styles", "Refresh", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(stylesRes.ok, true);
    assert.equal(stylesRes.styles.styles.color, "rgb(17, 24, 39)");

    // 5. Tap "Edit item" -> navigates to /items/1 and logs "item-page-loaded"
    const tapNav = JSON.parse(
      (await runCliAsync(["drive", "tap", "Edit item", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(tapNav.ok, true);
    assert.equal(tapNav.delta.router.pathname, "/items/1");
    assert.ok(tapNav.delta.consoleSinceLast.some((m) => m.text.includes("item-page-loaded")));

    // 6. Type + choose + save + verify incremental console + DOM alert
    await runCliAsync(["drive", "type", "Title", "Derby shoe", "--root", workDir, "--json"], workDir);
    await runCliAsync(["drive", "choose", "Category", "Boots", "--root", workDir, "--json"], workDir);
    const saveRes = JSON.parse(
      (await runCliAsync(["drive", "tap", "Save", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(saveRes.ok, true);
    assert.match(saveRes.description.text, /Saved Derby shoe \(boots\)/);
    assert.ok(saveRes.delta.consoleSinceLast.some((m) => m.text.includes("saved:Derby shoe:boots")));

    // 7. Tap Ping API -> incremental network request /api/ping?n=2
    const pingRes = JSON.parse(
      (await runCliAsync(["drive", "tap", "Ping API", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(pingRes.ok, true);
    assert.ok(pingRes.delta.requestsSinceLast.some((r) => r.url.includes("/api/ping?n=2")));

    // 8. Shot + Back -> returns to /
    const shotPath = join(workDir, "drive-shot.png");
    const shotRes = JSON.parse(
      (await runCliAsync(["drive", "shot", shotPath, "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(shotRes.ok, true);
    assert.ok(existsSync(shotPath) && readFileSync(shotPath)[0] === 0x89);

    const backRes = JSON.parse(
      (await runCliAsync(["drive", "back", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(backRes.ok, true);
    assert.equal(backRes.delta.router.pathname, "/");

    // 9. Stop -> removes UNIX socket cleanly
    const stopRes = JSON.parse(
      (await runCliAsync(["drive", "stop", "--root", workDir, "--json"], workDir)).stdout.trim(),
    );
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.stopped, true);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(existsSync(socketPath), false, "Socket file must be unlinked on stop");
  } finally {
    await runCliAsync(["drive", "stop", "--root", workDir, "--json"], workDir).catch(() => {});
    await srv.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("welt dev writes 0600 dev-door metadata so welt describe attaches to the running dev app without --url", { skip: driveSkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-dev-door-"));
  symlinkSync(join(REPO_ROOT, "node_modules"), join(workDir, "node_modules"), "dir");
  mkdirSync(join(workDir, "app"), { recursive: true });
  writeFileSync(
    join(workDir, "app/index+server.tsx"),
    `export default function Home() { return <main><h1>Live dev door works</h1></main>; }\n`,
    "utf8",
  );

  const devChild = spawn(
    process.execPath,
    [WELT_BIN, "dev", "--root", workDir, "--port", "0", "--json"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  try {
    await new Promise((resolveReady, rejectReady) => {
      let buf = "";
      const t = setTimeout(() => rejectReady(new Error("welt dev timed out")), 15_000);
      devChild.stdout.on("data", (c) => {
        buf += c.toString("utf8");
        if (buf.includes("\n")) {
          clearTimeout(t);
          resolveReady();
        }
      });
      devChild.once("exit", (code) => {
        clearTimeout(t);
        rejectReady(new Error("welt dev exited early: " + code));
      });
    });

    const devDoorFile = join(workDir, ".welt", "dev.json");
    assert.ok(existsSync(devDoorFile));
    assert.equal(statSync(devDoorFile).mode & 0o777, 0o600);

    // Run `welt describe /` WITHOUT `--url` -> automatically connects via .welt/dev.json!
    const descRes = await runCliAsync(["describe", "/", "--root", workDir, "--json"], workDir);
    assert.equal(descRes.status, 0, `describe via dev-door failed: ${descRes.stderr}\n${descRes.stdout}`);
    const parsed = JSON.parse(descRes.stdout.trim());
    assert.equal(parsed.ok, true);
    assert.match(parsed.text, /Live dev door works/);
  } finally {
    const exited = new Promise((done) => devChild.once("exit", done));
    devChild.kill("SIGTERM");
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3_000))]);
    rmSync(workDir, { recursive: true, force: true });
  }
});
