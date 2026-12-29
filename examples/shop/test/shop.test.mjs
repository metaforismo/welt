import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { resolveWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { createAppTest } from "welt/test";
import { buildProject } from "welt/vite";
import { launchChrome } from "../../../test/web/chrome.mjs";

const SHOP_ROOT = resolve(import.meta.dirname, "..");

// Minimal valid 1x1 PNG (67 bytes) for upload tests.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function rawHttpGet(host, port, rawPath) {
  return new Promise((resolveRes, rejectRes) => {
    const req = http.request({ host, port, path: rawPath, method: "GET" }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolveRes({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", rejectRes);
    req.end();
  });
}

test("examples/shop: full 18-feature suite, no-JS forms, security attacks, and Chrome E2E (back/forward, concurrent nav, skew)", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "welt-shop-data-"));
  const prevDataDir = process.env.SHOP_DATA_DIR;
  const prevDelay = process.env.SHOP_RECOMMEND_DELAY_MS;
  process.env.SHOP_DATA_DIR = dataDir;
  process.env.SHOP_RECOMMEND_DELAY_MS = "120";

  const cfg = resolveWeltConfig(SHOP_ROOT, {
    routesDir: "app",
    web: { defaultRenderMode: "server", adapter: "node", siteUrl: "http://127.0.0.1:3000", skewProtection: true },
    security: { maxBodyBytes: 2 * 1024 * 1024, bodyTimeoutMs: 5000, csrfProtection: true },
  });

  const build1 = await buildProject(cfg);
  assert.ok(build1.manifest.buildId.length >= 8);
  assert.ok(build1.manifest.zeroJsPages.includes("/en/manifesto"));
  assert.ok(build1.manifest.zeroJsPages.includes("/it/manifesto"));
  assert.ok(build1.manifest.staticPages.includes("/en/products/goodyear-boot"));
  assert.ok(build1.manifest.staticPages.includes("/it/products/goodyear-boot"));

  const srv1 = await startBuiltServer(cfg, { port: 0 });
  const chrome = await launchChrome();

  try {
    const base = srv1.url;

    // 1. Redirects: / -> 302 /en, /shop -> 301 /en
    const rRoot = await fetch(`${base}/`, { redirect: "manual" });
    assert.equal(rRoot.status, 302);
    assert.equal(rRoot.headers.get("location"), "/en");
    const rShop = await fetch(`${base}/shop`, { redirect: "manual" });
    assert.equal(rShop.status, 301);
    assert.equal(rShop.headers.get("location"), "/en");

    // 2. Two languages in path (<html lang="en"> vs <html lang="it">) + 404 for unsupported locale
    const enHtml = await (await fetch(`${base}/en`)).text();
    assert.match(enHtml, /<html[^>]*lang="en"/);
    assert.match(enHtml, /Workshop catalog/);
    assert.match(enHtml, /Goodyear Welt Boot/);
    assert.match(enHtml, /Recommended pairings/); // streamed defer() resolved in HTML

    const itHtml = await (await fetch(`${base}/it`)).text();
    assert.match(itHtml, /<html[^>]*lang="it"/);
    assert.match(itHtml, /Catalogo della bottega/);
    assert.match(itHtml, /Stivale Guardolo Goodyear/);

    const frRes = await fetch(`${base}/fr`);
    assert.equal(frRes.status, 404);
    assert.match(await frRes.text(), /data-testid="root-shell"/);

    // 3. Static [slug] product page + metadata + real PNG OG share image + caching + ETag
    const prod1 = await fetch(`${base}/en/products/goodyear-boot`);
    assert.equal(prod1.status, 200);
    assert.equal(prod1.headers.get("x-welt-cache"), "MISS");
    const etag1 = prod1.headers.get("etag");
    assert.ok(etag1);
    const prod1Html = await prod1.text();
    assert.match(prod1Html, /property="og:image" content="\/api\/og\/goodyear-boot"/);
    assert.match(prod1Html, /\$290\.00/);

    const prod2 = await fetch(`${base}/en/products/goodyear-boot`);
    assert.equal(prod2.headers.get("x-welt-cache"), "HIT");

    const prod304 = await fetch(`${base}/en/products/goodyear-boot`, {
      headers: { "if-none-match": etag1 },
    });
    assert.equal(prod304.status, 304);

    // Cache isolation: request with Cookie must BYPASS public cache, never mix users!
    const prodAuth = await fetch(`${base}/en/products/goodyear-boot`, {
      headers: { cookie: "welt_theme=dark" },
    });
    assert.equal(prodAuth.headers.get("x-welt-cache"), "BYPASS");
    assert.match(await prodAuth.text(), /data-theme="dark"/);

    // OG share image is real valid PNG!
    const ogRes = await fetch(`${base}/api/og/goodyear-boot`);
    assert.equal(ogRes.status, 200);
    assert.equal(ogRes.headers.get("content-type"), "image/png");
    const ogBytes = new Uint8Array(await ogRes.arrayBuffer());
    assert.deepEqual([...ogBytes.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

    // 4. Sitemap & robots.txt
    const sm = await (await fetch(`${base}/sitemap.xml`)).text();
    assert.match(sm, /\/en\/products\/goodyear-boot/);
    assert.match(sm, /\/it\/products\/goodyear-boot/);
    assert.match(sm, /\/en\/manifesto/);
    assert.equal(sm.includes("/admin"), false, "Admin must be excluded from sitemap");
    assert.match(await (await fetch(`${base}/robots.txt`)).text(), /Sitemap:/);

    // 5. API route with schema (+ wrong Content-Type 415, bad schema 400, prototype pollution stripped, valid 201)
    const apiSearch = await (await fetch(`${base}/api/products?q=cedar`)).json();
    assert.equal(apiSearch.products.length, 1);
    assert.equal(apiSearch.products[0].slug, "cedar-shoe-trees");

    const apiWrongCt = await fetch(`${base}/api/products`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "not json",
    });
    assert.equal(apiWrongCt.status, 415);

    const apiBadSchema = await fetch(`${base}/api/products`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: "BAD SLUG!", name: "x", summary: "no", priceCents: 10 }),
    });
    assert.equal(apiBadSchema.status, 400);
    const badJson = await apiBadSchema.json();
    assert.ok(badJson.issues.length >= 2);

    const apiOk = await fetch(`${base}/api/products`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"slug":"wax-tin","name":"Beeswax Tin","summary":"Waterproof leather dressing.","priceCents":1800,"category":"care","__proto__":{"polluted":true}}',
    });
    assert.equal(apiOk.status, 201);
    assert.equal(({}).polluted, undefined);

    // 6. Cart WITHOUT JavaScript (driven with welt/test createAppTest!)
    const noJsTest = createAppTest({
      origin: base,
      handler: (req) => fetch(req, { redirect: "manual" }),
    });
    try {
      await noJsTest.screen.visit("/en");
      noJsTest.screen.see("Goodyear Welt Boot");
      await noJsTest.screen.tap("Add to cart");
      await noJsTest.screen.visit("/en/cart");
      noJsTest.screen.see("Goodyear Welt Boot");
      noJsTest.screen.see("$290.00");
      // Increment without JS using submitter button name="intent" value="inc"
      await noJsTest.screen.tap("+");
      noJsTest.screen.see("$580.00");
      await noJsTest.screen.tap("Clear cart");
      noJsTest.screen.see("Your cart is empty.");

      // Guarded admin redirects unauthenticated user to sign-in, then signed cookie lets them in!
      await noJsTest.screen.visit("/en/admin");
      noJsTest.screen.see("Staff sign in");
      noJsTest.screen.type("email", "admin@welt.shop");
      noJsTest.screen.type("password", "welt-shop-pass");
      await noJsTest.screen.tap("Sign in");
      noJsTest.screen.see("Workshop admin");

      // Image upload via multipart/form-data on admin!
      const fd = new FormData();
      fd.set("intent", "upload");
      fd.set("photo", new File([TINY_PNG], "bench-photo.png", { type: "image/png" }));
      const upRes = await noJsTest.fetch("/en/admin", {
        method: "POST",
        headers: { origin: base },
        body: fd,
      });
      assert.equal(upRes.status, 200);
      const upHtml = await upRes.text();
      const mUpload = /\/api\/uploads\/(bench-photo-[a-z0-9]+\.png)/.exec(upHtml);
      assert.ok(mUpload, "Expected uploaded image URL in admin response");
      const servedImg = await fetch(`${base}/api/uploads/${mUpload[1]}`);
      assert.equal(servedImg.status, 200);
      assert.equal(servedImg.headers.get("content-type"), "image/png");
      assert.equal((await servedImg.arrayBuffer()).byteLength, TINY_PNG.byteLength);

      // Admin intentional action failure -> scoped admin/+error.tsx, outer shell intact, no secret leak!
      const failRes = await noJsTest.fetch("/en/admin", {
        method: "POST",
        headers: {
          origin: base,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "intent=fail",
      });
      assert.equal(failRes.status, 500);
      const failHtml = await failRes.text();
      assert.match(failHtml, /data-testid="root-shell"/);
      assert.match(failHtml, /data-testid="lang-layout"/);
      assert.match(failHtml, /data-testid="admin-error-boundary"/);
      assert.equal(failHtml.includes("DB_SECRET_KEY"), false, "Prod error leaked secret!");
    } finally {
      noJsTest.close();
    }

    // 7. Raw wire HTTP attacks against live Node server
    const u = new URL(base);
    for (const badRaw of [
      "//evil.example/en",
      "/en//cart",
      "/en/products/%2e%2e",
      "/en/products/..%2fadmin",
      "/en/products/%252e%252e",
      "/api/uploads/..%2fshop-db.json",
    ]) {
      const r = await rawHttpGet(u.hostname, Number(u.port), badRaw);
      assert.equal(r.status, 400, `Expected 400 for raw wire path ${badRaw}, got ${r.status}`);
    }
    const crossSiteCart = await fetch(`${base}/en/cart`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "intent=add&slug=goodyear-boot",
    });
    assert.equal(crossSiteCart.status, 403);

    // 8. Real Chrome E2E: optimistic cart, defer streaming, search, admin error recovery,
    //    zero-JS <Link>, flash-free dark mode, back/forward scroll + form state, concurrent nav, skew!
    const page = await chrome.openPage(`${base}/en`);
    try {
      await page.waitFor(
        () =>
          document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1" &&
          Boolean(document.querySelector('[data-testid="recs-list"]')),
      );

      // Optimistic add to cart -> header badge updates to 1
      await page.clickSelector('[data-testid="add-goodyear-boot"]');
      await page.waitFor(() => document.querySelector('[data-testid="cart-count"]')?.textContent === "1");

      // Navigate to Cart -> verify item and increment with JS submitter button!
      await page.clickText("Cart (1)");
      await page.waitFor(() => window.location.pathname === "/en/cart");
      await page.clickSelector('button[aria-label="Increase goodyear-boot"]');
      await page.waitFor(() => document.querySelector('[data-testid="qty-goodyear-boot"]')?.textContent === "2");

      // Language switch preserving path (/en/cart -> /it/cart) + <html lang="it">!
      await page.clickSelector('[data-testid="lang-switch"]');
      await page.waitFor(
        () =>
          window.location.pathname === "/it/cart" &&
          document.documentElement.getAttribute("lang") === "it",
      );
      await page.clickSelector('[data-testid="lang-switch"]');
      await page.waitFor(() => window.location.pathname === "/en/cart");

      // Dark mode toggle + reload without flash (handles macOS headless Chrome defaulting to dark OR light!)
      const beforeToggle = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
      const expectedAfterToggle = beforeToggle === "dark" ? "light" : "dark";
      await page.clickSelector('[data-testid="theme-toggle"]');
      assert.equal(
        await page.evaluate(() => document.documentElement.getAttribute("data-theme")),
        expectedAfterToggle,
      );
      await page.goto(`${base}/en`);
      await page.waitFor(() => document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1");
      assert.equal(
        await page.evaluate(() => document.documentElement.getAttribute("data-theme")),
        expectedAfterToggle,
        "Toggled theme must persist across reload via cookie SSR without flash",
      );
      // Toggle back to confirm both dark and light transitions work!
      await page.clickSelector('[data-testid="theme-toggle"]');
      assert.equal(
        await page.evaluate(() => document.documentElement.getAttribute("data-theme")),
        expectedAfterToggle === "dark" ? "light" : "dark",
      );

      // Search with query in address + Back/Forward restoring BOTH scroll and typed form state!
      await page.clickText("Search");
      await page.waitFor(() => window.location.pathname === "/en/search");
      await page.fillInput('input[name="q"]', "boot");
      await page.clickSelector('button[type="submit"]');
      await page.waitFor(
        () =>
          window.location.search.includes("q=boot") &&
          document.querySelector('[data-testid="search-results"]')?.textContent?.includes("Goodyear Welt Boot"),
      );

      // Fill draft input, wait for post-navigation rAF focus/scroll to settle, add spacer, scroll to 420, then Back & Forward!
      await page.fillInput('input[name="q"]', "unsaved draft query");
      await page.evaluate(
        () =>
          new Promise((resolveRaf) => {
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const spacer = document.createElement("div");
                spacer.id = "scroll-test-spacer";
                spacer.style.height = "1800px";
                document.body.appendChild(spacer);
                window.scrollTo(0, 420);
                resolveRaf();
              }),
            );
          }),
      );
      assert.equal(await page.evaluate(() => window.scrollY), 420);

      // Navigate via link click without scrollIntoView resetting scrollY before snapshot.
      await page.evaluate(() => {
        const link = document.querySelector('a[href="/en/products/goodyear-boot"]');
        if (!(link instanceof HTMLElement)) throw new Error("Missing product link");
        link.click();
      });
      await page.waitFor(() => window.location.pathname === "/en/products/goodyear-boot");
      await page.waitFor(() => window.scrollY === 0);

      // Go Back -> restore BOTH scrollY (420) and typed draft input!
      await page.evaluate(() => window.history.back());
      await page.waitFor(
        () =>
          window.location.pathname === "/en/search" &&
          document.querySelector('input[name="q"]')?.value === "unsaved draft query" &&
          window.scrollY === 420,
      );
      await page.evaluate(() => document.getElementById("scroll-test-spacer")?.remove());
      // Forward returns to product page cleanly
      await page.evaluate(() => window.history.forward());
      await page.waitFor(() => window.location.pathname === "/en/products/goodyear-boot");

      // Concurrent navigations: slow /en (120ms defer) started first, fast /en/search started right after -> fast wins!
      await page.evaluate(() => {
        const catalogLink = [...document.querySelectorAll("a")].find((a) => a.getAttribute("href") === "/en");
        const searchLink = [...document.querySelectorAll("a")].find((a) => a.getAttribute("href") === "/en/search");
        catalogLink?.click();
        setTimeout(() => searchLink?.click(), 10);
      });
      await page.waitFor(() => window.location.pathname === "/en/search");
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(
        await page.evaluate(() => window.location.pathname),
        "/en/search",
        "Slow concurrent navigation overwrote newer navigation!",
      );

      // Client navigation to guarded /en/admin redirects smoothly to /en/sign-in, then sign in & trigger intentional fault!
      await page.clickText("Admin");
      await page.waitFor(() => window.location.pathname === "/en/sign-in");
      await page.fillInput('input[name="password"]', "welt-shop-pass");
      await page.clickSelector('button[name="intent"][value="sign-in"]');
      await page.waitFor(() => window.location.pathname === "/en/admin");

      // Update price -> revalidates cached static product page!
      await page.fillInput('input[name="priceCents"]', "31500");
      await page.clickSelector('button[name="intent"][value="reprice"]');
      await page.waitFor(() => Boolean(document.querySelector('[data-testid="admin-status"]')));
      const revalidatedHtml = await (await fetch(`${base}/en/products/goodyear-boot`)).text();
      assert.match(revalidatedHtml, /\$315\.00/, "Static product page must reflect revalidated price");

      // Trigger intentional failing action -> scoped error boundary appears inside intact outer layouts, reset recovers!
      await page.clickSelector('[data-testid="trigger-fail"]');
      await page.waitFor(() => Boolean(document.querySelector('[data-testid="admin-error-boundary"]')));
      assert.equal(
        await page.evaluate(() => Boolean(document.querySelector('[data-testid="lang-layout"]'))),
        true,
        "Outer layout must remain intact when admin error boundary triggers",
      );
      await page.clickSelector('[data-testid="admin-error-reset"]');
      await page.waitFor(() => Boolean(document.querySelector('[data-testid="admin-page"]')));

      // Clicking <Link href="/en/manifesto"> (client = false zero-JS page!) navigates cleanly and ships 0 scripts!
      await page.clickText("Manifesto");
      await page.waitFor(() => window.location.pathname === "/en/manifesto" && Boolean(document.querySelector('[data-testid="manifesto-page"]')));
      assert.equal(
        await page.evaluate(() => document.querySelectorAll("script").length),
        0,
        "Zero-JS manifesto page must ship 0 script tags",
      );

      assert.deepEqual(page.errors, [], `Chrome reported console/page errors: ${page.errors.join("; ")}`);
    } finally {
      await page.close();
    }

    // 9. Version Skew Protection: open tab on v1, deploy v2 on same port -> typing stays intact, next click reloads into v2!
    const skewPage = await chrome.openPage(`${base}/en/search`);
    try {
      await skewPage.waitFor(
        () => document.getElementById("welt-root")?.getAttribute("data-welt-hydrated") === "1",
      );
      await skewPage.fillInput('input[name="q"]', "typing while deploying");
      await skewPage.evaluate(() => {
        window.__V1_TAB_MARKER__ = "still-open";
      });
      const v1Port = srv1.port;

      // Modify a real interactive route to produce a genuinely new client bundle + buildId, rebuild v2, restart on same port!
      const catalogFile = join(SHOP_ROOT, "app/[lang]/index+server.tsx");
      const origCatalog = readFileSync(catalogFile, "utf8");
      try {
        await srv1.close();
        writeFileSync(
          catalogFile,
          origCatalog.replace("<section>", '<section data-release="v2">'),
          "utf8",
        );
        const build2 = await buildProject(cfg);
        assert.notEqual(build2.manifest.buildId, build1.manifest.buildId);
        const srv2 = await startBuiltServer(cfg, { port: v1Port });
        try {
          // While user is still typing on v1 tab: NO unsolicited reload, input preserved!
          await new Promise((r) => setTimeout(r, 150));
          const whileTyping = await skewPage.evaluate(() => ({
            marker: window.__V1_TAB_MARKER__,
            val: document.querySelector('input[name="q"]')?.value,
          }));
          assert.equal(whileTyping.marker, "still-open", "Tab must NOT reload while typing");
          assert.equal(whileTyping.val, "typing while deploying");

          // On next navigation click -> skew detected -> clean full reload into v2!
          await skewPage.clickText("Catalog");
          await skewPage.waitFor(
            (expectedBuildId) =>
              window.location.pathname === "/en" &&
              window.__WELT_DATA__?.buildId === expectedBuildId &&
              document.querySelector('[data-release="v2"]') !== null &&
              window.__V1_TAB_MARKER__ === undefined,
            [build2.manifest.buildId],
            10_000,
          );
          assert.deepEqual(skewPage.errors, [], `Skew test Chrome errors: ${skewPage.errors.join("; ")}`);
        } finally {
          await srv2.close();
        }
      } finally {
        writeFileSync(catalogFile, origCatalog, "utf8");
      }
    } finally {
      await skewPage.close();
    }
  } finally {
    await chrome.close();
    try {
      await srv1.close();
    } catch {
      // Already closed during skew swap
    }
    if (prevDataDir === undefined) delete process.env.SHOP_DATA_DIR;
    else process.env.SHOP_DATA_DIR = prevDataDir;
    if (prevDelay === undefined) delete process.env.SHOP_RECOMMEND_DELAY_MS;
    else process.env.SHOP_RECOMMEND_DELAY_MS = prevDelay;
    rmSync(dataDir, { recursive: true, force: true });
  }
});
