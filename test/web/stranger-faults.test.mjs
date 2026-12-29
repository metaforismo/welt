import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import React from "react";
import { Await, Outlet, defer, useLoaderData } from "welt";
import { compileFromFiles, createMatcher } from "welt/router/core";
import {
  Cookies,
  RevalidationCache,
  SafeHeaders,
  SecurityError,
  createRequestHandler,
  json,
  notFound,
  redirect,
  stripPrototypeKeys,
  validateRedirectTarget,
} from "welt/server";
import { nodeRequestToWeb, buildProject } from "welt/vite";
import { resolveWeltConfig } from "welt/config";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

test("attack 1: double slashes and nodeRequestToWeb origin hijack", async () => {
  // nodeRequestToWeb must NEVER let `//evil.example/admin` change request origin!
  const fakeReq = {
    url: "//evil.example/admin",
    method: "GET",
    headers: { host: "127.0.0.1:3000" },
  };
  const webReq = nodeRequestToWeb(fakeReq, "http://127.0.0.1:3000");
  assert.equal(new URL(webReq.url).origin, "http://127.0.0.1:3000");

  const tree = compileFromFiles([
    { relativePath: "[lang]/cart+server.tsx", file: "app/[lang]/cart+server.tsx" },
  ]);
  const handler = createRequestHandler({
    tree,
    loadModule: async () => ({
      default: () => React.createElement("h1", null, "Cart"),
    }),
  });

  // Double slash at start or middle must be rejected (400) rather than silently smuggling routes
  const r1 = await handler(new Request("https://shop.example//evil.example/cart"));
  assert.equal(r1.status, 400);
  const r2 = await handler(new Request("https://shop.example/en//cart"));
  assert.equal(r2.status, 400);
});

test("attack 2: encoded slashes, encoded dots, and double-encoded dots in route URLs", async () => {
  const tree = compileFromFiles([
    { relativePath: "[lang]/products/[slug]+server.tsx", file: "app/[lang]/products/[slug]+server.tsx" },
    { relativePath: "api/files/[name]+api.ts", file: "app/api/files/[name]+api.ts" },
  ]);
  const handler = createRequestHandler({
    tree,
    loadModule: async () => ({
      GET: ({ params }) => json({ name: params.name }),
      default: () => React.createElement("div", null, "ok"),
    }),
  });

  for (const badPath of [
    "/en/products/..%2f..%2fadmin",
    "/en/products/a%2Fb",
    "/en/products/%252e%252e",
    "/en/products/foo%5cbar",
    "/en/products/foo%00bar",
    "/api/files/..%2fsecret.json",
    "/api/files/%252e%252e%252fsecret",
  ]) {
    const res = await handler(new Request(`https://shop.example${badPath}`));
    assert.equal(res.status, 400, `Expected 400 for malicious path: ${badPath}, got ${res.status}`);
  }

  // Raw wire paths like `/en/products/%2e%2e` or `/en/products/../admin` (which WHATWG `new Request()`
  // would otherwise collapse silently before reaching the handler) must ALSO return 400 via nodeRequestToWeb!
  for (const rawWirePath of ["/en/products/%2e%2e", "/en/products/../admin", "//evil.example/cart"]) {
    const webReq = nodeRequestToWeb(
      { url: rawWirePath, method: "GET", headers: { host: "shop.example" } },
      "https://shop.example",
    );
    const res = await handler(webReq);
    assert.equal(res.status, 400, `Expected 400 for raw wire path: ${rawWirePath}, got ${res.status}`);
  }
});

test("attack 3: huge bodies on +api routes, slow trickle bodies (408), wrong Content-Type (415), malformed JSON (400)", async () => {
  const tree = compileFromFiles([
    { relativePath: "cart+server.tsx", file: "app/cart+server.tsx" },
    { relativePath: "api/orders+api.ts", file: "app/api/orders+api.ts" },
  ]);
  const handler = createRequestHandler({
    tree,
    maxBodyBytes: 128,
    bodyTimeoutMs: 120,
    loadModule: async (id) => {
      if (id === "cart+server") {
        return {
          action: (ctx) => ({ fields: ctx.fields, json: ctx.json }),
          default: () => React.createElement("div", null, "cart"),
        };
      }
      return {
        POST: async ({ request }) => json({ received: await request.text() }),
      };
    },
  });

  // 1. Huge body on +api route -> 413
  const apiBig = await handler(
    new Request("https://shop.example/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: "x".repeat(400) }),
    }),
  );
  assert.equal(apiBig.status, 413, `Expected 413 on huge API body, got ${apiBig.status}`);

  // 2. Slowloris trickle body on action -> 408
  const slowStream = new ReadableStream({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode("a=1"));
      await new Promise((r) => setTimeout(r, 350));
      try {
        controller.enqueue(new TextEncoder().encode("&b=2"));
        controller.close();
      } catch {
        // cancelled
      }
    },
  });
  const slowRes = await handler(
    new Request("https://shop.example/cart", {
      method: "POST",
      headers: {
        origin: "https://shop.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: slowStream,
      duplex: "half",
    }),
  );
  assert.equal(slowRes.status, 408, `Expected 408 on slow body, got ${slowRes.status}`);

  // 3. Wrong Content-Type on action -> 415
  const wrongCt = await handler(
    new Request("https://shop.example/cart", {
      method: "POST",
      headers: {
        origin: "https://shop.example",
        "content-type": "text/plain",
      },
      body: "hello world",
    }),
  );
  assert.equal(wrongCt.status, 415, `Expected 415 on wrong Content-Type, got ${wrongCt.status}`);

  // 4. Malformed JSON on action -> 400 (not 500)
  const badJson = await handler(
    new Request("https://shop.example/cart", {
      method: "POST",
      headers: {
        origin: "https://shop.example",
        "content-type": "application/json",
        "x-welt-action": "1",
      },
      body: "{not valid json",
    }),
  );
  assert.equal(badJson.status, 400, `Expected 400 on bad JSON, got ${badJson.status}`);
});

test("attack 4: deep prototype keys in JSON rejected (not silently passed through)", () => {
  let deep = JSON.parse('{"__proto__":{"polluted":true}}');
  for (let i = 0; i < 35; i++) {
    deep = { nested: deep };
  }
  assert.throws(
    () => stripPrototypeKeys(deep),
    (err) => err instanceof SecurityError && err.status === 400,
    "Excessively nested JSON must throw SecurityError instead of bypassing prototype stripping",
  );
});

test("attack 5: header injection through redirects, cookies, and C0 control chars", () => {
  const h = new SafeHeaders();
  const cookies = new Cookies(null, h);
  assert.throws(
    () => cookies.set("sid", "ok", { path: "/\r\nX-Evil: 1" }),
    SecurityError,
    "Cookie path CRLF must throw",
  );
  assert.throws(
    () => cookies.set("sid", "ok", { path: "/; Domain=evil.example" }),
    SecurityError,
    "Cookie path semicolon injection must throw",
  );
  assert.throws(
    () => validateRedirectTarget("/ok\x0bSet-Cookie:a=b", "https://shop.example/"),
    SecurityError,
    "C0 control char in redirect target must throw",
  );
  assert.throws(
    () => validateRedirectTarget("/ok\x7f", "https://shop.example/"),
    SecurityError,
    "DEL char in redirect target must throw",
  );
});

test("attack 6: cross-site POST blocked on +api routes and cookie-bearing actions without Origin/Referer", async () => {
  const tree = compileFromFiles([
    { relativePath: "cart+server.tsx", file: "app/cart+server.tsx" },
    { relativePath: "api/orders+api.ts", file: "app/api/orders+api.ts" },
  ]);
  const handler = createRequestHandler({
    tree,
    loadModule: async (id) => {
      if (id === "cart+server") {
        return {
          action: () => ({ ok: true }),
          default: () => React.createElement("div", null, "cart"),
        };
      }
      return { POST: () => json({ created: true }) };
    },
  });

  // Cross-site POST to +api route with Cookie + cross-site Origin -> 403
  const crossApi = await handler(
    new Request("https://shop.example/api/orders", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        cookie: "session=alice",
        "content-type": "application/json",
      },
      body: "{}",
    }),
  );
  assert.equal(crossApi.status, 403, `Expected 403 on cross-site API POST, got ${crossApi.status}`);

  // Cookie-bearing POST to page action with NO Origin, NO Referer, NO Sec-Fetch-Site -> 403
  const headerlessAction = await handler(
    new Request("https://shop.example/cart", {
      method: "POST",
      headers: {
        cookie: "session=alice",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "sku=boot",
    }),
  );
  assert.equal(
    headerlessAction.status,
    403,
    `Expected 403 on cookie-bearing action POST missing Origin/Referer/Sec-Fetch-Site, got ${headerlessAction.status}`,
  );
});

test("attack 7: cache keys never mix two users and Set-Cookie prevents caching", async () => {
  const cache = new RevalidationCache();
  const tree = compileFromFiles([
    { relativePath: "product+static.tsx", file: "app/product+static.tsx" },
    { relativePath: "sets-cookie+static.tsx", file: "app/sets-cookie+static.tsx" },
  ]);
  const handler = createRequestHandler({
    tree,
    cache,
    dev: false,
    loadModule: async (id) => {
      if (id === "product+static") {
        return {
          revalidate: 60,
          loader: (ctx) => ({ user: ctx.cookies.get("user") ?? "guest" }),
          default: () => {
            const d = useLoaderData();
            return React.createElement("p", null, `Viewer: ${d.user}`);
          },
        };
      }
      return {
        revalidate: 60,
        loader: (ctx) => {
          ctx.cookies.set("tracking", "secret-alice", { httpOnly: true });
          return { msg: "cookie-set" };
        },
        default: () => React.createElement("p", null, "Cookie page"),
      };
    },
  });

  // User Alice visits cached page
  const aliceRes = await handler(
    new Request("https://shop.example/product", { headers: { cookie: "user=alice" } }),
  );
  assert.equal(aliceRes.status, 200);
  assert.match(await aliceRes.text(), /Viewer: alice/);

  // User Bob visits same URL -> MUST NOT get Alice's cached HTML!
  const bobRes = await handler(
    new Request("https://shop.example/product", { headers: { cookie: "user=bob" } }),
  );
  assert.equal(bobRes.status, 200);
  const bobHtml = await bobRes.text();
  assert.match(bobHtml, /Viewer: bob/, "Cache mixed User Alice into User Bob!");
  assert.equal(bobHtml.includes("alice"), false);

  // Anonymous visitor visits same URL -> MUST get guest, then HIT on second anonymous request
  const guest1 = await handler(new Request("https://shop.example/product"));
  assert.match(await guest1.text(), /Viewer: guest/);
  assert.equal(guest1.headers.get("x-welt-cache"), "MISS");

  const guest2 = await handler(new Request("https://shop.example/product"));
  assert.equal(guest2.headers.get("x-welt-cache"), "HIT");

  // Page emitting Set-Cookie MUST NOT be cached publicly!
  const sc1 = await handler(new Request("https://shop.example/sets-cookie"));
  assert.equal(sc1.status, 200);
  assert.match(sc1.headers.get("set-cookie") ?? "", /tracking=secret-alice/);
  assert.equal(
    (sc1.headers.get("cache-control") ?? "").includes("public"),
    false,
    "Response with Set-Cookie must never send Cache-Control: public",
  );
  const sc2 = await handler(new Request("https://shop.example/sets-cookie"));
  assert.notEqual(sc2.headers.get("x-welt-cache"), "HIT", "Response with Set-Cookie must never be served from public cache");
});

test("stranger fault: middleware cookies/headers + redirect on _welt_data=1 + nested SSR error/404 preserve ancestor layouts + <html lang>", async () => {
  const tree = compileFromFiles([
    { relativePath: "_layout.tsx", file: "app/_layout.tsx" },
    { relativePath: "+not-found.tsx", file: "app/+not-found.tsx" },
    { relativePath: "[lang]/_layout.tsx", file: "app/[lang]/_layout.tsx" },
    { relativePath: "[lang]/admin/_middleware.ts", file: "app/[lang]/admin/_middleware.ts" },
    { relativePath: "[lang]/admin/+error.tsx", file: "app/[lang]/admin/+error.tsx" },
    { relativePath: "[lang]/admin/index+server.tsx", file: "app/[lang]/admin/index+server.tsx" },
  ]);

  const handler = createRequestHandler({
    tree,
    dev: false,
    clientEntryScripts: ["/assets/entry.js"],
    loadModule: async (id) => {
      switch (id) {
        case "_layout":
          return {
            loader: () => ({ brand: "WeltShop" }),
            default: () => {
              const d = useLoaderData();
              return React.createElement(
                "div",
                { "data-outer-layout": d?.brand ?? "missing" },
                React.createElement(Outlet, null),
              );
            },
          };
        case "+not-found":
          return { default: () => React.createElement("h1", null, "Custom 404 Page") };
        case "[lang]/_layout":
          return {
            meta: ({ params }) => [{ tagName: "html", lang: params.lang ?? "en", "data-theme": "dark" }],
            default: () =>
              React.createElement("section", { "data-lang-layout": "1" }, React.createElement(Outlet, null)),
          };
        case "[lang]/admin/_middleware":
          return {
            middleware: (ctx, next) => {
              if (ctx.cookies?.get("session") !== "ok") {
                return redirect(`/${ctx.params.lang}/sign-in`);
              }
              return next();
            },
          };
        case "[lang]/admin/+error":
          return {
            default: ({ error }) =>
              React.createElement("div", { "data-admin-error": "1" }, `Admin Error ${error.status}`),
          };
        case "[lang]/admin/index+server":
          return {
            loader: () => {
              throw new Error("SECRET_ADMIN_FAILURE");
            },
            default: () => React.createElement("h1", null, "Admin"),
          };
        default:
          return undefined;
      }
    },
  });

  // 1. Middleware redirect on client navigation (_welt_data=1) must return JSON __weltRedirect!
  const mwData = await handler(
    new Request("https://shop.example/it/admin?_welt_data=1", {
      headers: { "x-welt-data": "1" },
    }),
  );
  assert.equal(mwData.status, 200);
  const mwJson = await mwData.json();
  assert.equal(mwJson.__weltRedirect, "/it/sign-in");

  // 2. Authed admin loader crash -> SSR renders admin/+error.tsx INSIDE outer layouts, with <html lang="it" data-theme="dark">!
  const errRes = await handler(
    new Request("https://shop.example/it/admin", {
      headers: { cookie: "session=ok" },
    }),
  );
  assert.equal(errRes.status, 500);
  const errHtml = await errRes.text();
  assert.match(errHtml, /data-outer-layout="WeltShop"/, "SSR error page must keep root _layout");
  assert.match(errHtml, /data-lang-layout="1"/, "SSR error page must keep parent [lang]/_layout");
  assert.match(errHtml, /data-admin-error="1"/, "SSR error page must render scoped admin/+error.tsx");
  assert.equal(errHtml.includes("SECRET_ADMIN_FAILURE"), false, "Must never leak error message in prod");

  // 3. Unmatched 404 renders inside root _layout AND returns 404 JSON on _welt_data=1!
  const nfHtml = await (await handler(new Request("https://shop.example/does/not/exist"))).text();
  assert.match(nfHtml, /data-outer-layout="WeltShop"/, "SSR 404 must render inside root _layout");
  assert.match(nfHtml, /Custom 404 Page/);

  const nfData = await handler(
    new Request("https://shop.example/does/not/exist?_welt_data=1", {
      headers: { "x-welt-data": "1" },
    }),
  );
  assert.equal(nfData.status, 404);
  assert.match(nfData.headers.get("content-type") ?? "", /application\/json/);

  // 4. Built-in /sitemap.xml and /robots.txt still work even when a top-level /[lang] dynamic route exists!
  const smRes = await handler(new Request("https://shop.example/sitemap.xml"));
  assert.equal(smRes.status, 200);
  assert.match(smRes.headers.get("content-type") ?? "", /application\/xml/);
  const robRes = await handler(new Request("https://shop.example/robots.txt"));
  assert.equal(robRes.status, 200);
  assert.match(await robRes.text(), /Sitemap:/);

  // 5. Private helper folders prefixed with `_` (e.g. app/_lib/i18n.ts) are ignored by route discovery!
  const treeWithLib = compileFromFiles([
    { relativePath: "index.tsx", file: "app/index.tsx" },
    { relativePath: "_lib/i18n.ts", file: "app/_lib/i18n.ts" },
    { relativePath: "[lang]/_components/Card.tsx", file: "app/[lang]/_components/Card.tsx" },
  ]);
  assert.equal(treeWithLib.routes.length, 1);
  assert.equal(treeWithLib.routes[0].fullPattern, "/");
});

test("stranger fault: mixed `import { type X, serverFn }` from *.server.ts builds without WELT_ERR_SERVER_LEAK", async () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-mixed-import-"));
  try {
    symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "mix", type: "module" }));
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(
      join(dir, "app/store.server.ts"),
      `export interface Product { id: string; title: string; }
export function listProducts(): Product[] { return [{ id: "1", title: "Boot" }]; }
`,
    );
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { useLoaderData } from "welt";
import { type Product, listProducts } from "./store.server";
export async function loader() { return { items: listProducts() }; }
export default function Home() {
  const data = useLoaderData<{ items: Product[] }>();
  return <ul>{(data?.items ?? []).map((p) => <li key={p.id}>{p.title}</li>)}</ul>;
}
`,
    );
    const res = await buildProject(resolveWeltConfig(dir));
    assert.ok(res.manifest.buildId);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
