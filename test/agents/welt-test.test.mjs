import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import React, { createElement, useState } from "react";
import { Button, Scroll, Switch, Text, TextField, View } from "welt/native";
import {
  WeltTestFailure,
  closeSharedBrowser,
  createPhoneTest,
  createWebTest,
  createWeltTest,
  formatJunitXml,
  runWeltTests,
} from "welt/test";
import { chromeSkipReason, layoutWasmSkipReason } from "../env.mjs";

const webAndPhoneSkip =
  chromeSkipReason("node --test test/agents/welt-test.test.mjs") || layoutWasmSkipReason();
const webOnlySkip = chromeSkipReason("node --test test/agents/welt-test.test.mjs");

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const WELT_BIN = join(REPO_ROOT, "packages/welt/dist/cli/bin.js");

function createDemoHtmlHandler() {
  return async (req) => {
    const u = new URL(req.url);
    if (u.pathname === "/api/quote") {
      return new Response(JSON.stringify({ source: "live", price: 100 }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (u.pathname === "/") {
      return new Response(
        `<!doctype html><html><head><title>Home</title></head><body>
          <main>
            <h1>Home screen</h1>
            <a href="/posts/42">Open Post 42</a>
          </main>
        </body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (u.pathname === "/posts/42") {
      return new Response(
        `<!doctype html><html><head><title>Post 42</title></head><body>
          <main style="min-height: 1600px; padding: 20px;">
            <h1>Post 42</h1>
            <p id="banner">Draft mode</p>
            <p id="clock-out"></p>
            <p id="quote-out"></p>
            <p id="perm-out"></p>
            <form id="post-form">
              <label>Title <input name="title" aria-label="Title" value="Initial" /></label>
              <label>Status
                <select name="status" aria-label="Status">
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                </select>
              </label>
              <button type="submit">Save</button>
            </form>
            <button type="button" id="fetch-btn">Load quote</button>
            <button type="button" id="perm-btn">Check permission</button>
            <div id="result"></div>
          </main>
          <script>
            document.getElementById("clock-out").textContent = "Now: " + Date.now();
            document.getElementById("post-form").addEventListener("submit", (e) => {
              e.preventDefault();
              const title = document.querySelector("[name='title']").value;
              const status = document.querySelector("[name='status']").value;
              document.getElementById("banner").remove();
              document.getElementById("result").textContent = "Saved: " + title + " (" + status + ")";
            });
            document.getElementById("fetch-btn").addEventListener("click", async () => {
              const r = await fetch("/api/quote");
              const d = await r.json();
              document.getElementById("quote-out").textContent = "Quote: " + d.source + "=" + d.price;
            });
            document.getElementById("perm-btn").addEventListener("click", async () => {
              const st = await navigator.permissions.query({ name: "geolocation" });
              document.getElementById("perm-out").textContent = "Geo: " + st.state;
            });
          </script>
        </body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    return new Response("Not found", { status: 404 });
  };
}

function PhonePostsApp({ path, router }) {
  const [title, setTitle] = useState("Initial");
  const [published, setPublished] = useState(false);
  const [savedText, setSavedText] = useState("");
  const [draftVisible, setDraftVisible] = useState(true);

  if (path === "/") {
    return createElement(
      View,
      { style: { flex: 1, padding: 16, gap: 12 } },
      createElement(Text, { testID: "home-heading" }, "Home screen"),
      createElement(Button, {
        testID: "open-post",
        title: "Open Post 42",
        onPress: () => router.navigate("/posts/42"),
      }),
    );
  }

  return createElement(
    Scroll,
    { testID: "post-scroll", style: { flex: 1, padding: 16 } },
    createElement(Text, { testID: "post-heading" }, "Post 42"),
    draftVisible ? createElement(Text, { testID: "banner" }, "Draft mode") : null,
    createElement(Text, { testID: "clock-out" }, "Now: " + Date.now()),
    createElement(TextField, {
      testID: "Title",
      placeholder: "Title",
      value: title,
      onChangeText: setTitle,
    }),
    createElement(Switch, {
      testID: "Status",
      value: published,
      onValueChange: (v) => setPublished(Boolean(v)),
    }),
    createElement(Button, {
      testID: "Save",
      title: "Save",
      onPress: () => {
        setDraftVisible(false);
        setSavedText("Saved: " + title + " (" + (published ? "published" : "draft") + ")");
      },
    }),
    savedText ? createElement(Text, { testID: "result" }, savedText) : null,
  );
}

/**
 * ONE shared test flow executed identically against BOTH web (Chrome CDP) and phone (simulator).
 */
async function runSharedPostFlow(ctx) {
  await ctx.clock.set(1_700_000_000_000);
  await ctx.screen.open("/");
  await ctx.screen.see("Home screen");
  await ctx.screen.open("/posts/42");
  await ctx.screen.see("Post 42");
  await ctx.screen.see("Now: 1700000000000");

  await ctx.screen.type("Title", "Goodyear welt");
  await ctx.screen.choose("Status", "Published");
  await ctx.screen.tap("Save");
  await ctx.screen.see("Saved: Goodyear welt (published)");
  await ctx.screen.gone("Draft mode");

  await ctx.screen.scroll(200);
  const png = await ctx.screen.picture();
  assert.ok(png instanceof Uint8Array && png.byteLength > 200);
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
  assert.equal(png[2], 0x4e);
  assert.equal(png[3], 0x47);

  await ctx.screen.back();
  await ctx.screen.see("Home screen");
}

test("unified welt/test runs the exact same flow on web (CDP) and phone (simulator), including clock, network, permissions, and picture()", { skip: webAndPhoneSkip }, async () => {
  const webCtx = await createWeltTest({
    target: "web",
    web: { handler: createDemoHtmlHandler() },
  });
  try {
    await runSharedPostFlow(webCtx);

    // Verify browser network interception & permission overrides on web.
    await webCtx.network.intercept("/api/quote", () =>
      new Response(JSON.stringify({ source: "mock", price: 42 }), {
        headers: { "content-type": "application/json" },
      }),
    );
    await webCtx.permissions.grant("geolocation");
    assert.equal(webCtx.permissions.status("geolocation"), "granted");

    await webCtx.screen.open("/posts/42");
    await webCtx.screen.tap("Load quote");
    await webCtx.screen.see("Quote: mock=42");
    await webCtx.screen.tap("Check permission");
    await webCtx.screen.see("Geo: granted");
    assert.ok(webCtx.network.requests.some((r) => r.url.includes("/api/quote")));
  } finally {
    await webCtx.close();
  }

  const phoneCtx = await createWeltTest({
    target: "phone",
    phone: {
      render: (path, router) => createElement(PhonePostsApp, { path, router }),
      initialPath: "/",
    },
  });
  try {
    await runSharedPostFlow(phoneCtx);
    await phoneCtx.permissions.deny("camera");
    assert.equal(phoneCtx.permissions.status("camera"), "denied");
    await phoneCtx.network.intercept("https://rates.welt.test/", () =>
      new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } }),
    );
    const res = await fetch("https://rates.welt.test/fx");
    assert.equal(res.status, 200);
    assert.ok(phoneCtx.network.requests.some((r) => r.url.includes("rates.welt.test")));
  } finally {
    await phoneCtx.close();
  }
});

test("failures report what was on screen, the closest name, and exact test file + line", { skip: webAndPhoneSkip }, async () => {
  const webCtx = await createWebTest({ handler: createDemoHtmlHandler(), defaultTimeoutMs: 250 });
  try {
    await webCtx.screen.open("/posts/42");
    let caught = null;
    try {
      await webCtx.screen.tap("Sav");
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof WeltTestFailure, "Expected WeltTestFailure");
    assert.equal(caught.code, "WELT_ERR_TEST_NOT_FOUND");
    assert.equal(caught.details.closestMatch, "Save");
    assert.match(caught.message, /Closest match: "Save"/);
    assert.match(caught.message, /On screen \(\/posts\/42\):/);
    assert.match(caught.message, /welt-test\.test\.mjs:\d+:\d+/);
    assert.ok(caught.details.file?.endsWith("welt-test.test.mjs"));
    assert.ok(typeof caught.details.line === "number" && caught.details.line > 100);
  } finally {
    await webCtx.close();
  }

  const phoneCtx = await createPhoneTest({
    render: (path, router) => createElement(PhonePostsApp, { path, router }),
    initialPath: "/posts/42",
    defaultTimeoutMs: 150,
  });
  try {
    let caught = null;
    try {
      await phoneCtx.screen.tap("Sav");
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof WeltTestFailure);
    assert.equal(caught.details.closestMatch, "Save");
    assert.match(caught.message, /On screen \(\/posts\/42\):/);
    assert.ok(caught.details.file?.endsWith("welt-test.test.mjs"));
  } finally {
    await phoneCtx.close();
  }
});

test("one shared browser gives each test a fresh isolated BrowserContext (cookies & localStorage never leak)", { skip: webOnlySkip }, async () => {
  const handler = async (req) => {
    const u = new URL(req.url);
    const cookie = req.headers.get("cookie") ?? "none";
    const headers = { "content-type": "text/html; charset=utf-8" };
    if (u.pathname === "/set") {
      headers["set-cookie"] = "session=secret-a; Path=/";
    }
    return new Response(
      `<!doctype html><html><body><p id="ck">cookie:${cookie}</p><p id="ls"></p>
      <script>
        if (location.pathname === "/set") localStorage.setItem("who", "alice");
        document.getElementById("ls").textContent = "ls:" + (localStorage.getItem("who") || "empty");
      </script></body></html>`,
      { headers },
    );
  };

  const ctxA = await createWebTest({ handler });
  const ctxB = await createWebTest({ handler });
  try {
    await ctxA.screen.open("/set");
    await ctxA.screen.see("ls:alice");

    await ctxB.screen.open("/");
    await ctxB.screen.see("cookie:none");
    await ctxB.screen.see("ls:empty");
  } finally {
    await ctxA.close();
    await ctxB.close();
  }
});

test("welt test CLI runs declarative tests in parallel with --json, --junit, and --watch", { skip: webOnlySkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-cli-test-"));
  const junitPath = join(workDir, "junit.xml");
  try {
    // Link workspace node_modules so `welt/test` resolves inside temp dir.
    mkdirSync(join(workDir, "test"), { recursive: true });
    writeFileSync(
      join(workDir, "test/pass.test.mjs"),
      `
import { createServer } from "node:http";
import { test, configureWebTest } from "${join(REPO_ROOT, "packages/welt/dist/test/index.js")}";

const html = "<!doctype html><html><body><h1>Unified</h1><button onclick=\\"document.body.insertAdjacentHTML('beforeend','<p>Clicked</p>')\\">Go</button></body></html>";
configureWebTest({
  handler: async () => new Response(html, { headers: { "content-type": "text/html" } }),
});

test("clicks button", async ({ screen }) => {
  await screen.open("/");
  await screen.see("Unified");
  await screen.tap("Go");
  await screen.see("Clicked");
});

test("captures screenshot", async ({ screen }) => {
  await screen.open("/");
  const pic = await screen.picture();
  if (pic[0] !== 0x89) throw new Error("Not PNG");
});
`,
      "utf8",
    );

    const runRes = spawnSync(
      process.execPath,
      [WELT_BIN, "test", "--root", workDir, "--workers", "2", "--json", "--junit", junitPath],
      { encoding: "utf8" },
    );
    assert.equal(runRes.status, 0, `welt test failed: ${runRes.stderr}\n${runRes.stdout}`);
    const parsed = JSON.parse(runRes.stdout.trim());
    assert.equal(parsed.ok, true);
    assert.equal(parsed.passed, 2);
    assert.equal(parsed.failed, 0);

    const xml = readFileSync(junitPath, "utf8");
    assert.match(xml, /<testsuites name="welt" tests="2" failures="0"/);
    assert.match(xml, /<testcase [^>]*name="clicks button"/);
    assert.match(xml, /<testcase [^>]*name="captures screenshot"/);

    // Also test failing JUnit output + non-zero exit code.
    writeFileSync(
      join(workDir, "test/fail.test.mjs"),
      `
import { test, configureWebTest } from "${join(REPO_ROOT, "packages/welt/dist/test/index.js")}";
configureWebTest({
  handler: async () => new Response("<!doctype html><html><body><button>Submit</button></body></html>", { headers: { "content-type": "text/html" } }),
  defaultTimeoutMs: 150,
});
test("missing label reports closest match", async ({ screen }) => {
  await screen.open("/");
  await screen.tap("Submt");
});
`,
      "utf8",
    );

    const failRes = spawnSync(
      process.execPath,
      [WELT_BIN, "test", "test/fail.test.mjs", "--root", workDir, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(failRes.status, 1);
    const failParsed = JSON.parse(failRes.stdout.trim());
    assert.equal(failParsed.ok, false);
    assert.equal(failParsed.failed, 1);
    assert.equal(failParsed.tests[0].error.closestMatch, "Submit");
    const failXml = formatJunitXml(failParsed);
    assert.match(failXml, /<failure type="WELT_ERR_TEST_NOT_FOUND"/);

    // Test --watch mode starts, emits first JSON run, re-runs on file save, and exits on SIGTERM.
    rmSync(join(workDir, "test/fail.test.mjs"));
    const watchChild = spawn(
      process.execPath,
      [WELT_BIN, "test", "--root", workDir, "--watch", "--json"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const runs = [];
    await new Promise((resolveWatch, rejectWatch) => {
      let buf = "";
      const timer = setTimeout(() => {
        watchChild.kill("SIGTERM");
        rejectWatch(new Error("Watch mode timed out. runs=" + runs.length));
      }, 15_000);
      watchChild.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let nl = buf.indexOf("\n");
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line.startsWith("{")) {
            runs.push(JSON.parse(line));
            if (runs.length === 1) {
              // Touch the test file to trigger a watch re-run.
              const prev = readFileSync(join(workDir, "test/pass.test.mjs"), "utf8");
              writeFileSync(join(workDir, "test/pass.test.mjs"), prev + "\n// watch trigger\n", "utf8");
            } else if (runs.length >= 2) {
              clearTimeout(timer);
              watchChild.once("exit", () => resolveWatch());
              watchChild.kill("SIGTERM");
            }
          }
          nl = buf.indexOf("\n");
        }
      });
    });
    assert.ok(runs.length >= 2, "Expected --watch to re-run on save");
    assert.equal(runs[0].passed, 2);
    assert.equal(runs[1].passed, 2);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    await closeSharedBrowser();
  }
});
