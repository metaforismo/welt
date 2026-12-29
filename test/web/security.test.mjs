import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import React from "react";
import { compileFromFiles, parseSafeSearchParams } from "welt/router/core";
import {
  Cookies,
  SafeHeaders,
  SecurityError,
  createRequestHandler,
  json,
  redirect,
  validateRedirectTarget,
  verifyCsrfOrigin,
} from "welt/server";
import { resolveConfinedPath } from "../../packages/welt/dist/server/fs-security.js";

test("security 1: open redirect protection", () => {
  const base = "https://app.example/login";
  for (const evil of [
    "//evil.example/steal",
    "/\\evil.example/steal",
    "\\evil.example",
    "https://evil.example/phish",
    "http://evil.example",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "/ok\r\nSet-Cookie: a=b",
  ]) {
    assert.throws(
      () => validateRedirectTarget(evil, base),
      (err) => err instanceof SecurityError,
      `Expected open redirect blocked for: ${evil}`,
    );
  }

  assert.equal(validateRedirectTarget("/dashboard?tab=1", base), "/dashboard?tab=1");
  assert.equal(validateRedirectTarget("https://app.example/profile", base), "/profile");
  assert.equal(
    validateRedirectTarget("https://partner.example/cb", base, {
      allowedOrigins: ["https://partner.example"],
    }),
    "https://partner.example/cb",
  );
  assert.equal(
    validateRedirectTarget("https://docs.example/page", base, { external: true }),
    "https://docs.example/page",
  );
  assert.throws(() => redirect("//evil.example"), SecurityError);
});

test("security 2: path escape and symlink traversal protection", () => {
  const root = mkdtempSync(join(tmpdir(), "welt-sec-root-"));
  const outside = mkdtempSync(join(tmpdir(), "welt-sec-out-"));
  try {
    writeFileSync(join(root, "ok.txt"), "safe");
    writeFileSync(join(outside, "secret.txt"), "TOP_SECRET");
    symlinkSync(join(outside, "secret.txt"), join(root, "escape-link.txt"));

    assert.ok(resolveConfinedPath(root, "/ok.txt").endsWith("ok.txt"));

    for (const attack of [
      "/../secret.txt",
      "/a/../../secret.txt",
      "/%2e%2e/secret.txt",
      "/%2e%2e%2fsecret.txt",
      "/%252e%252e/secret.txt",
      "/ok.txt%00.png",
      "/ok.txt\0.png",
      "/..\\secret.txt",
      "/escape-link.txt",
    ]) {
      assert.throws(
        () => resolveConfinedPath(root, attack),
        (err) => err instanceof SecurityError && err.code === "WELT_ERR_PATH_ESCAPE",
        `Expected path escape blocked for: ${attack}`,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("security 3: HTTP header injection protection", () => {
  const h = new SafeHeaders();
  assert.throws(() => h.set("X-Bad\r\nName", "ok"), SecurityError);
  assert.throws(() => h.set("X-Ok", "good\r\nSet-Cookie: evil=1"), SecurityError);
  assert.throws(() => h.append("X-Ok", "bad\nline"), SecurityError);
  assert.throws(() => h.set("X-Ok", "bad\0nul"), SecurityError);

  const cookies = new Cookies(null, h);
  assert.throws(() => cookies.set("bad\r\nname", "1"), SecurityError);
  assert.throws(() => cookies.set("ok", "val\r\nInjected: yes"), SecurityError);

  assert.throws(() => redirect("/ok\r\nX-Injected: 1"), SecurityError);
  assert.throws(() => json({ ok: true }, { headers: { "x-test": "a\r\nb" } }), SecurityError);
});

test("security 4: cross-site form POST (CSRF) protection", async () => {
  const tree = compileFromFiles([{ relativePath: "submit+server.tsx", file: "app/submit+server.tsx" }]);
  const handler = createRequestHandler({
    tree,
    loadModule: async () => ({
      action: () => ({ ok: true }),
      default: () => React.createElement("div", null, "form"),
    }),
  });

  // Direct unit checks
  assert.throws(
    () =>
      verifyCsrfOrigin(
        new Request("https://app.example/submit", {
          method: "POST",
          headers: { origin: "https://evil.example" },
        }),
      ),
    (e) => e instanceof SecurityError && e.status === 403,
  );
  assert.throws(
    () =>
      verifyCsrfOrigin(
        new Request("https://app.example/submit", {
          method: "POST",
          headers: { "sec-fetch-site": "cross-site" },
        }),
      ),
    (e) => e instanceof SecurityError && e.status === 403,
  );

  // Full handler rejections
  for (const headers of [
    { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" },
    { origin: "null", "content-type": "application/x-www-form-urlencoded" },
    { "sec-fetch-site": "cross-site", "content-type": "application/x-www-form-urlencoded" },
    { referer: "https://evil.example/attack", "content-type": "application/x-www-form-urlencoded" },
  ]) {
    const res = await handler(
      new Request("https://app.example/submit", {
        method: "POST",
        headers,
        body: "a=1",
      }),
    );
    assert.equal(res.status, 403);
  }

  // Same-origin POST succeeds
  const ok = await handler(
    new Request("https://app.example/submit", {
      method: "POST",
      headers: {
        origin: "https://app.example",
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "a=1",
    }),
  );
  assert.equal(ok.status, 200);
});

test("security 5: prototype keys in search, params, cookies, and action bodies", async () => {
  const sp = parseSafeSearchParams(
    "?__proto__=bad&__proto__[polluted]=1&constructor[prototype][x]=2&prototype=3&safe=ok",
  );
  assert.equal(sp.safe, "ok");
  assert.equal(sp["__proto__"], undefined);
  assert.equal(sp["constructor"], undefined);
  assert.equal(sp["prototype"], undefined);
  assert.equal(({}).polluted, undefined);
  assert.equal(({}).x, undefined);

  const tree = compileFromFiles([
    { relativePath: "echo/[id]+server.tsx", file: "app/echo/[id]+server.tsx" },
  ]);
  let captured = null;
  const handler = createRequestHandler({
    tree,
    loadModule: async () => ({
      action: (ctx) => {
        captured = { fields: ctx.fields, json: ctx.json, params: ctx.params, search: ctx.search };
        return { ok: true };
      },
      default: () => React.createElement("div", null, "ok"),
    }),
  });

  const res = await handler(
    new Request("https://app.example/echo/__proto__?__proto__=1&constructor[prototype]=1&q=hi", {
      method: "POST",
      headers: {
        origin: "https://app.example",
        "content-type": "application/json",
        "x-welt-action": "1",
      },
      body: '{"__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}},"ok":42}',
    }),
  );
  assert.equal(res.status, 200);
  assert.equal(captured.json.ok, 42);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.json, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.json, "constructor"), false);
  assert.equal(({}).polluted, undefined);
});

test("security 6: request body size limit (declared and streamed) and URL length limit", async () => {
  const tree = compileFromFiles([{ relativePath: "upload+server.tsx", file: "app/upload+server.tsx" }]);
  const handler = createRequestHandler({
    tree,
    maxBodyBytes: 128,
    maxUrlLength: 200,
    loadModule: async () => ({
      action: () => ({ ok: true }),
      default: () => React.createElement("div", null, "ok"),
    }),
  });

  // Oversized URL -> 414
  const longUrl = "https://app.example/upload?x=" + "a".repeat(300);
  const res414 = await handler(new Request(longUrl));
  assert.equal(res414.status, 414);

  // Oversized body with Content-Length -> 413
  const res413a = await handler(
    new Request("https://app.example/upload", {
      method: "POST",
      headers: {
        origin: "https://app.example",
        "content-type": "application/x-www-form-urlencoded",
        "content-length": "500",
      },
      body: "a=" + "x".repeat(498),
    }),
  );
  assert.equal(res413a.status, 413);

  // Oversized chunked ReadableStream body (no Content-Length) -> 413
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(80).fill(65));
      controller.enqueue(new Uint8Array(80).fill(66));
      controller.close();
    },
  });
  const res413b = await handler(
    new Request("https://app.example/upload", {
      method: "POST",
      headers: {
        origin: "https://app.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: stream,
      duplex: "half",
    }),
  );
  assert.equal(res413b.status, 413);
});

test("security 7: production error pages never leak stack traces or internal messages", async () => {
  const tree = compileFromFiles([
    { relativePath: "crash+server.tsx", file: "app/crash+server.tsx" },
    { relativePath: "render-crash+server.tsx", file: "app/render-crash+server.tsx" },
  ]);

  const handler = createRequestHandler({
    tree,
    dev: false,
    loadModule: async (id) => {
      if (id === "crash+server") {
        return {
          loader: () => {
            throw new Error("DB_PASSWORD=topsecret in /srv/app/db.server.ts:99");
          },
          default: () => React.createElement("div", null, "never"),
        };
      }
      return {
        default: () => {
          throw new Error("RENDER_SECRET_TOKEN at /srv/secret/component.tsx");
        },
      };
    },
  });

  const htmlRes = await handler(new Request("https://app.example/crash"));
  assert.equal(htmlRes.status, 500);
  const html = await htmlRes.text();
  assert.equal(html.includes("DB_PASSWORD"), false);
  assert.equal(html.includes("/srv/app"), false);
  assert.equal(html.includes("at "), false);

  const jsonRes = await handler(
    new Request("https://app.example/crash", { headers: { accept: "application/json" } }),
  );
  assert.equal(jsonRes.status, 500);
  const body = await jsonRes.json();
  assert.equal(body.error.message, "Internal server error.");
  assert.equal(JSON.stringify(body).includes("DB_PASSWORD"), false);
  assert.equal(JSON.stringify(body).includes("stack"), false);
});
