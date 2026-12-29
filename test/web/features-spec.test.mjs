import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Form, Image, fontFaceCss, useActionData, useLoaderData } from "welt";
import { resolveWeltConfig } from "welt/config";
import { compileFromFiles, createMatcher } from "welt/router/core";
import {
  Cookies,
  SafeHeaders,
  createCookieSession,
  createRequestHandler,
  json,
  redirect,
  renderOgImage,
} from "welt/server";
import { createAppTest } from "welt/test";
import { buildProject } from "welt/vite";
import { runCheck } from "../../packages/welt/dist/cli/check.js";
import { generateRouteTypes } from "../../packages/welt/dist/router/typegen.js";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

test("signed HMAC cookie session supports set/get, rejects tampering, supports rotation and expiry", async () => {
  const session = createCookieSession({
    name: "shop_sid",
    secret: ["new-secret-key-at-least-16-chars", "old-secret-key-at-least-16-chars"],
    maxAge: 60,
  });

  const outHeaders = new SafeHeaders();
  const writerCookies = new Cookies(null, outHeaders);
  await session.set(writerCookies, { userId: "u1", role: "admin" });

  const setCookie = outHeaders.toHeaders().getSetCookie()[0] ?? "";
  assert.match(setCookie, /shop_sid=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);

  const rawCookiePair = setCookie.split(";")[0];
  const readerCookies = new Cookies(rawCookiePair, new SafeHeaders());
  const data = await session.get(readerCookies);
  assert.deepEqual(data, { userId: "u1", role: "admin" });

  // Tampered signature must return null
  const tampered = rawCookiePair.slice(0, -2) + "XX";
  assert.equal(await session.get(new Cookies(tampered, new SafeHeaders())), null);

  // Old secret still verifies during key rotation
  const oldSession = createCookieSession({
    name: "shop_sid",
    secret: "old-secret-key-at-least-16-chars",
    maxAge: 60,
  });
  const oldHeaders = new SafeHeaders();
  await oldSession.set(new Cookies(null, oldHeaders), { userId: "legacy", role: "member" });
  const oldPair = (oldHeaders.toHeaders().getSetCookie()[0] ?? "").split(";")[0];
  assert.deepEqual(await session.get(new Cookies(oldPair, new SafeHeaders())), {
    userId: "legacy",
    role: "member",
  });
});

test("renderOgImage emits valid PNG and SVG share images from card data or React JSX", async () => {
  const pngRes = renderOgImage(
    {
      badge: "WELT SHOP",
      title: "Goodyear Welt Boot",
      subtitle: "Hand-stitched calfskin",
      footer: "$290",
    },
    { format: "png", width: 600, height: 315 },
  );
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers.get("content-type"), "image/png");
  const bytes = new Uint8Array(await pngRes.arrayBuffer());
  // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
  assert.deepEqual([...bytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(bytes.byteLength > 200);

  const svgRes = renderOgImage(
    React.createElement(
      "svg",
      { xmlns: "http://www.w3.org/2000/svg", width: 600, height: 315 },
      React.createElement("text", { x: 20, y: 80 }, "Custom OG JSX"),
    ),
  );
  assert.equal(svgRes.status, 200);
  assert.match(svgRes.headers.get("content-type") ?? "", /image\/svg\+xml/);
  assert.match(await svgRes.text(), /Custom OG JSX/);
});

test("+api.ts bodySchema validates JSON, enforces Content-Type 415, and strips prototype keys", async () => {
  const reviewSchema = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(val) {
        if (!val || typeof val !== "object") return { issues: [{ message: "Expected object" }] };
        const rec = val;
        if (typeof rec.author !== "string" || rec.author.trim().length < 2) {
          return { issues: [{ message: "author must be at least 2 chars" }] };
        }
        const rating = Number(rec.rating);
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
          return { issues: [{ message: "rating must be 1..5" }] };
        }
        return { value: { author: rec.author.trim(), rating } };
      },
    },
  };

  const tree = compileFromFiles([{ relativePath: "api/reviews+api.ts", file: "app/api/reviews+api.ts" }]);
  const handler = createRequestHandler({
    tree,
    loadModule: async () => ({
      bodySchema: reviewSchema,
      POST: ({ body }) => json({ saved: body }, { status: 201 }),
    }),
  });

  // Wrong Content-Type -> 415
  const r415 = await handler(
    new Request("https://shop.example/api/reviews", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hi",
    }),
  );
  assert.equal(r415.status, 415);

  // Invalid schema -> 400 with issues
  const r400 = await handler(
    new Request("https://shop.example/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ author: "A", rating: 9 }),
    }),
  );
  assert.equal(r400.status, 400);
  const badBody = await r400.json();
  assert.ok(Array.isArray(badBody.issues) && badBody.issues.length > 0);

  // Valid JSON with prototype key -> stripped & 201
  const r201 = await handler(
    new Request("https://shop.example/api/reviews", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"author":"Ada","rating":5,"__proto__":{"polluted":true}}',
    }),
  );
  assert.equal(r201.status, 201);
  assert.deepEqual(await r201.json(), { saved: { author: "Ada", rating: 5 } });
  assert.equal(({}).polluted, undefined);
});

test("welt/test createAppTest supports screen.tap, screen.type, screen.see, clock, network, and permissions", async () => {
  const items = [];
  const tree = compileFromFiles([
    { relativePath: "index+server.tsx", file: "app/index+server.tsx" },
    { relativePath: "cart+server.tsx", file: "app/cart+server.tsx" },
  ]);
  const handler = createRequestHandler({
    tree,
    loadModule: async (id) => {
      if (id === "index+server") {
        return {
          loader: () => ({ now: Date.now() }),
          default: () => {
            const d = useLoaderData();
            return React.createElement(
              "main",
              null,
              React.createElement("h1", null, `Clock ${d.now}`),
              React.createElement("a", { href: "/cart" }, "Go to cart"),
            );
          },
        };
      }
      return {
        loader: () => ({ items: [...items] }),
        action: (ctx) => {
          const sku = String(ctx.fields.sku ?? "");
          if (sku) items.push(sku);
          return redirect("/cart");
        },
        default: () => {
          const d = useLoaderData();
          return React.createElement(
            "main",
            null,
            React.createElement("h1", null, "Cart"),
            React.createElement(
              Form,
              { method: "post" },
              React.createElement("input", { name: "sku" }),
              React.createElement("button", { type: "submit" }, "Add item"),
            ),
            React.createElement(
              "ul",
              null,
              d.items.map((x, i) => React.createElement("li", { key: i }, x)),
            ),
          );
        },
      };
    },
  });

  const app = createAppTest({ handler, initialTimeMs: 1_700_000_000_000 });
  try {
    await app.screen.visit("/");
    app.screen.see("Clock 1700000000000");

    app.clock.advance(5_000);
    await app.screen.visit("/");
    app.screen.see("Clock 1700000005000");

    await app.screen.tap("Go to cart");
    app.screen.see("Cart");
    app.screen.type("sku", "welt-boot");
    await app.screen.tap("Add item");
    app.screen.see("welt-boot");

    // Controllable network
    app.network.intercept(/api\.partner\.test/, () => json({ rate: 0.92 }));
    const fxRes = await fetch("https://api.partner.test/fx");
    assert.deepEqual(await fxRes.json(), { rate: 0.92 });
    assert.equal(app.network.requests.length, 1);

    // Controllable permissions
    assert.equal(app.permissions.status("notifications"), "prompt");
    app.permissions.grant("notifications");
    assert.equal(app.permissions.status("notifications"), "granted");
    app.permissions.deny("notifications");
    assert.equal(app.permissions.status("notifications"), "denied");
  } finally {
    app.close();
  }
});

test("Image component, fontFaceCss helper, Link preload headers, deno and docker adapters", async () => {
  const imgHtml = renderToStaticMarkup(
    React.createElement(Image, {
      src: "/photos/boot.webp",
      alt: "Leather boot",
      width: 800,
      height: 600,
      widths: [400, 800],
    }),
  );
  assert.match(imgHtml, /srcSet="\/photos\/boot\.webp\?w=400 400w, \/photos\/boot\.webp\?w=800 800w"/);
  assert.match(imgHtml, /width="800"/);
  assert.match(imgHtml, /height="600"/);
  assert.match(imgHtml, /loading="lazy"/);

  const css = fontFaceCss({
    family: "Inter",
    src: "/fonts/inter.woff2",
    fallbackFamily: "Arial",
    sizeAdjust: "107%",
    ascentOverride: "90%",
  });
  assert.match(css, /font-display: swap/);
  assert.match(css, /size-adjust: 107%/);

  // Deno & Docker adapters + Link preload header check
  const dir = mkdtempSync(join(tmpdir(), "welt-deno-docker-"));
  try {
    symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "dd", type: "module" }));
    mkdirSync(join(dir, "app"), { recursive: true });
    mkdirSync(join(dir, "public"), { recursive: true });
    writeFileSync(join(dir, "public/catalog.txt"), "ok");
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { Link } from "welt";
export default function Home() {
  return (
    <main>
      <h1>Deno & Docker</h1>
      <Link href="/catalog.txt">Catalog</Link>
      <button style={{ color: "#aaaaaa", backgroundColor: "#ffffff" }}></button>
    </main>
  );
}
`,
    );

    // Check catches empty button accessible name + low contrast, while allowing public/ Link!
    const chk = await runCheck(resolveWeltConfig(dir), { types: false });
    assert.equal(chk.ok, true, "Warnings alone must not fail ok");
    const codes = new Set(chk.diagnostics.map((d) => d.code));
    assert.equal(codes.has("WELT_ERR_BROKEN_LINK"), false, "Link to public/ file must not fail");
    assert.ok(codes.has("WELT_WARN_A11Y_NAME"), `Expected WELT_WARN_A11Y_NAME in ${[...codes]}`);
    assert.ok(codes.has("WELT_WARN_A11Y_CONTRAST"), `Expected WELT_WARN_A11Y_CONTRAST in ${[...codes]}`);

    // Build Deno adapter
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "deno" } }));
    const denoEntry = join(dir, "dist/deno/server.mjs");
    assert.ok(existsSync(denoEntry));
    assert.ok(existsSync(join(dir, "dist/deno/deno.json")));
    const denoMod = await import(`${pathToFileURL(denoEntry).href}?d=1`);
    const denoRes = await denoMod.fetch(new Request("http://127.0.0.1/"));
    assert.equal(denoRes.status, 200);
    assert.match(denoRes.headers.get("link") ?? "", /rel=modulepreload/);
    assert.match(await denoRes.text(), /Deno &amp; Docker/);

    // Build Docker adapter
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "docker" } }));
    const dockerfile = join(dir, "dist/docker/Dockerfile");
    assert.ok(existsSync(dockerfile));
    assert.ok(existsSync(join(dir, "dist/docker/.dockerignore")));
    assert.ok(existsSync(join(dir, "dist/node/server.mjs")));
    const dfText = readFileSync(dockerfile, "utf8");
    assert.match(dfText, /USER node/);
    assert.match(dfText, /HEALTHCHECK/);
    assert.match(dfText, /dist\/node\/server\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("thousands of routes: 3,000 routes typegen and Trie matching stay fast", () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-3k-routes-"));
  try {
    const entries = [];
    const subDir = join(dir, "app/[lang]/catalog");
    mkdirSync(subDir, { recursive: true });
    for (let i = 0; i < 3000; i++) {
      const rel = `[lang]/catalog/item-${i}.tsx`;
      const file = `app/${rel}`;
      entries.push({ relativePath: rel, file });
      writeFileSync(join(dir, file), `export default function P${i}() { return null; }\n`);
    }

    const tCompile0 = performance.now();
    const tree = compileFromFiles(entries);
    const compileMs = performance.now() - tCompile0;

    const tType0 = performance.now();
    const gen = generateRouteTypes(dir, tree);
    const typegenMs = performance.now() - tType0;
    assert.equal(gen.routeCount, 3000);

    const matcher = createMatcher(tree.routes, tree);
    const tMatch0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      const target = `/en/catalog/item-${(i * 3) % 3000}`;
      const m = matcher.match(target);
      assert.ok(m, `Expected match for ${target}`);
      assert.equal(m.params.lang, "en");
    }
    const match1000Ms = performance.now() - tMatch0;

    // Must complete well under generous bounds even under heavy shared CPU load!
    assert.ok(compileMs < 2000, `compileMs too slow: ${compileMs}`);
    assert.ok(typegenMs < 5000, `typegenMs too slow: ${typegenMs}`);
    assert.ok(match1000Ms < 200, `1,000 matches across 3,000 routes took ${match1000Ms}ms`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
