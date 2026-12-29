import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { Await, Form, Link, Outlet, defer, useActionData, useLoaderData, useParams } from "welt";
import { compileFromFiles } from "welt/router/core";
import {
  RevalidationCache,
  createRequestHandler,
  json,
  notFound,
  redirect,
} from "welt/server";

function buildTestApp(cache = new RevalidationCache()) {
  const tree = compileFromFiles([
    { relativePath: "_layout.tsx", file: "app/_layout.tsx" },
    { relativePath: "_middleware.ts", file: "app/_middleware.ts" },
    { relativePath: "+error.tsx", file: "app/+error.tsx" },
    { relativePath: "+not-found.tsx", file: "app/+not-found.tsx" },
    { relativePath: "index+server.tsx", file: "app/index+server.tsx" },
    { relativePath: "static+static.tsx", file: "app/static+static.tsx" },
    { relativePath: "spa+client.tsx", file: "app/spa+client.tsx" },
    { relativePath: "stream+server.tsx", file: "app/stream+server.tsx" },
    { relativePath: "cached+server.tsx", file: "app/cached+server.tsx" },
    { relativePath: "form+server.tsx", file: "app/form+server.tsx" },
    { relativePath: "redir+server.tsx", file: "app/redir+server.tsx" },
    { relativePath: "boom+server.tsx", file: "app/boom+server.tsx" },
    { relativePath: "missing+server.tsx", file: "app/missing+server.tsx" },
    { relativePath: "items/[id]+static.tsx", file: "app/items/[id]+static.tsx" },
    { relativePath: "admin/_middleware.ts", file: "app/admin/_middleware.ts" },
    { relativePath: "admin/index+server.tsx", file: "app/admin/index+server.tsx" },
    { relativePath: "api/echo+api.ts", file: "app/api/echo+api.ts" },
  ]);

  let cacheHits = 0;
  const savedItems = [];

  const modules = {
    _layout: {
      meta: [{ title: "Site" }],
      loader: () => ({ site: "WeltTest" }),
      default: () =>
        React.createElement(
          "div",
          { "data-layout": "root" },
          React.createElement(Link, { href: "/" }, "Home"),
          React.createElement(Outlet, null),
        ),
    },
    _middleware: {
      middleware: async (ctx, next) => {
        ctx.context.traceId = "trace-123";
        const res = await next();
        const headers = new Headers(res.headers);
        headers.set("x-middleware", "ran");
        return new Response(res.body, { status: res.status, headers });
      },
    },
    "+error": {
      default: ({ error }) =>
        React.createElement("div", { "data-boundary": "error" }, `Err ${error.status}: ${error.message}`),
    },
    "+not-found": {
      default: () => React.createElement("div", { "data-boundary": "not-found" }, "Custom 404"),
    },
    "index+server": {
      meta: ({ data }) => [
        { title: `Home - ${data.user}` },
        { name: "description", content: "Dynamic meta" },
      ],
      loader: (ctx) => {
        ctx.cookies.set("session", "abc", { httpOnly: true });
        return { user: "Ada", trace: ctx.context.traceId };
      },
      default: () => {
        const d = useLoaderData();
        return React.createElement("h1", null, `Hello ${d.user} (${d.trace})`);
      },
    },
    "static+static": {
      client: false,
      meta: [{ title: "Zero JS" }],
      default: () => React.createElement("article", null, "Pure static HTML"),
    },
    "spa+client": {
      meta: [{ title: "Client Only" }],
      default: () => React.createElement("div", null, "SPA View"),
    },
    "stream+server": {
      loader: () => {
        const slow = new Promise((resolve) => setTimeout(() => resolve("SLOW_STREAMED_VALUE"), 40));
        return defer({ fast: "FAST_VALUE", slow });
      },
      default: () => {
        const d = useLoaderData();
        return React.createElement(
          "div",
          null,
          React.createElement("p", null, d.fast),
          React.createElement(
            Await,
            { resolve: d.slow, fallback: React.createElement("span", null, "Loading slow...") },
            (val) => React.createElement("strong", null, val),
          ),
        );
      },
    },
    "cached+server": {
      revalidate: 60,
      tags: ["catalog"],
      loader: (ctx) => {
        ctx.tags("item:1");
        cacheHits++;
        return { count: cacheHits };
      },
      default: () => {
        const d = useLoaderData();
        return React.createElement("p", null, `Render #${d.count}`);
      },
    },
    "form+server": {
      loader: () => ({ items: [...savedItems] }),
      action: (ctx) => {
        const name = String(ctx.fields.name ?? "").trim();
        if (name === "redirect-me") return redirect("/static");
        if (!name) return { error: "Name required" };
        savedItems.push(name);
        return { added: name };
      },
      default: () => {
        const d = useLoaderData();
        const a = useActionData();
        return React.createElement(
          "div",
          null,
          React.createElement(Form, { method: "post" }, React.createElement("input", { name: "name" })),
          a?.added ? React.createElement("p", null, `Added ${a.added}`) : null,
          React.createElement("ul", null, d.items.map((x, i) => React.createElement("li", { key: i }, x))),
        );
      },
    },
    "redir+server": {
      loader: () => redirect("/static", 301),
      default: () => null,
    },
    "boom+server": {
      loader: () => {
        throw new Error("INTERNAL_SECRET_42 /private/db.ts");
      },
      default: () => null,
    },
    "missing+server": {
      loader: () => notFound(),
      default: () => null,
    },
    "items/[id]+static": {
      generateStaticParams: () => [{ id: "1" }, { id: "2" }],
      default: () => {
        const p = useParams();
        return React.createElement("p", null, `Item ${p.id}`);
      },
    },
    "admin/_middleware": {
      middleware: (ctx, next) => {
        if (ctx.request.headers.get("authorization") !== "Bearer ok") {
          return new Response("Unauthorized", { status: 401 });
        }
        return next();
      },
    },
    "admin/index+server": {
      sitemap: false,
      default: () => React.createElement("h1", null, "Admin Panel"),
    },
    "api/echo+api": {
      GET: ({ url }) => json({ method: "GET", q: url.searchParams.get("q") }),
      POST: async ({ request }) => json({ method: "POST", body: await request.json() }, { status: 201 }),
    },
  };

  const handler = createRequestHandler({
    tree,
    loadModule: async (id) => modules[id],
    clientEntryScripts: ["/assets/entry-abc.js"],
    siteUrl: "https://example.test",
    dev: false,
    cache,
  });

  return { handler, cache, getCacheHits: () => cacheHits };
}

test("render modes: +server, +static (client=false zero-JS), +client, +api", async () => {
  const { handler } = buildTestApp();

  // +server with middleware, metadata, cookies, security headers & CSP nonce
  const ssrRes = await handler(new Request("https://example.test/"));
  assert.equal(ssrRes.status, 200);
  assert.equal(ssrRes.headers.get("x-middleware"), "ran");
  assert.match(ssrRes.headers.get("set-cookie") ?? "", /session=abc/);
  const csp = ssrRes.headers.get("content-security-policy") ?? "";
  const nonceMatch = /'nonce-([^']+)'/.exec(csp);
  assert.ok(nonceMatch, "CSP must contain script nonce");
  const ssrHtml = await ssrRes.text();
  assert.match(ssrHtml, /Hello Ada \(trace-123\)/);
  assert.match(ssrHtml, /<title>Home - Ada<\/title>/);
  assert.ok(ssrHtml.includes(`nonce="${nonceMatch[1]}"`), "HTML script tag must carry exact CSP nonce");

  // +static with client = false has ZERO <script> tags!
  const zeroRes = await handler(new Request("https://example.test/static"));
  assert.equal(zeroRes.status, 200);
  const zeroHtml = await zeroRes.text();
  assert.match(zeroHtml, /Pure static HTML/);
  assert.equal(zeroHtml.includes("<script"), false, "client=false page must emit zero scripts");

  // +client emits shell without SSR body
  const spaRes = await handler(new Request("https://example.test/spa"));
  assert.equal(spaRes.status, 200);
  const spaHtml = await spaRes.text();
  assert.match(spaHtml, /<div id="welt-root"><\/div>/);
  assert.match(spaHtml, /\/assets\/entry-abc\.js/);

  // +api GET, POST, HEAD fallback, and 405 Allow
  const apiGet = await handler(new Request("https://example.test/api/echo?q=hi"));
  assert.equal(apiGet.status, 200);
  assert.deepEqual(await apiGet.json(), { method: "GET", q: "hi" });

  const apiHead = await handler(new Request("https://example.test/api/echo", { method: "HEAD" }));
  assert.equal(apiHead.status, 200);
  assert.equal(await apiHead.text(), "");

  const apiPost = await handler(
    new Request("https://example.test/api/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 7 }),
    }),
  );
  assert.equal(apiPost.status, 201);
  assert.deepEqual(await apiPost.json(), { method: "POST", body: { n: 7 } });

  const api405 = await handler(new Request("https://example.test/api/echo", { method: "DELETE" }));
  assert.equal(api405.status, 405);
  assert.match(api405.headers.get("allow") ?? "", /GET/);
  assert.match(api405.headers.get("allow") ?? "", /POST/);
});

test("<Form> action works without JavaScript and with JavaScript", async () => {
  const { handler } = buildTestApp();

  // Pure HTML POST without JS -> SSR re-render with actionData and updated loader!
  const noJsRes = await handler(
    new Request("https://example.test/form", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://example.test",
      },
      body: "name=Boots",
    }),
  );
  assert.equal(noJsRes.status, 200);
  const html = await noJsRes.text();
  assert.match(html, /Added Boots/);
  assert.match(html, /<li>Boots<\/li>/);

  // Pure HTML POST returning redirect -> 303 See Other PRG redirect!
  const prgRes = await handler(
    new Request("https://example.test/form", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://example.test",
      },
      body: "name=redirect-me",
    }),
  );
  assert.equal(prgRes.status, 303);
  assert.equal(prgRes.headers.get("location"), "/static");

  // JS-enhanced form submit -> JSON envelope
  const jsRes = await handler(
    new Request("https://example.test/form", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://example.test",
        "x-welt-action": "1",
        accept: "application/json",
      },
      body: "name=Welt",
    }),
  );
  assert.equal(jsRes.status, 200);
  assert.deepEqual(await jsRes.json(), { actionData: { added: "Welt" } });
});

test("middleware short-circuit, redirects, deferred streaming, errors, not-found, cache revalidation, sitemap", async () => {
  const cache = new RevalidationCache();
  const { handler, getCacheHits } = buildTestApp(cache);

  // Nested middleware auth gate
  const unauth = await handler(new Request("https://example.test/admin"));
  assert.equal(unauth.status, 401);
  const authed = await handler(
    new Request("https://example.test/admin", { headers: { authorization: "Bearer ok" } }),
  );
  assert.equal(authed.status, 200);
  assert.match(await authed.text(), /Admin Panel/);

  // Loader redirect
  const redir = await handler(new Request("https://example.test/redir"));
  assert.equal(redir.status, 301);
  assert.equal(redir.headers.get("location"), "/static");

  // Deferred data + HTML streaming
  const streamRes = await handler(new Request("https://example.test/stream"));
  assert.equal(streamRes.status, 200);
  const streamHtml = await streamRes.text();
  assert.match(streamHtml, /FAST_VALUE/);
  assert.match(streamHtml, /SLOW_STREAMED_VALUE/);
  assert.match(streamHtml, /__WELT_DEFER__/);

  // Deferred NDJSON streaming for client navigation
  const ndjsonRes = await handler(
    new Request("https://example.test/stream?_welt_data=1", {
      headers: { "x-welt-data": "1" },
    }),
  );
  assert.match(ndjsonRes.headers.get("content-type") ?? "", /application\/x-ndjson/);
  const lines = (await ndjsonRes.text()).trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines[0].type, "initial");
  assert.equal(lines[1].type, "defer");
  assert.equal(lines[1].value, "SLOW_STREAMED_VALUE");

  // Error boundary + production sanitization
  const errRes = await handler(new Request("https://example.test/boom"));
  assert.equal(errRes.status, 500);
  const errHtml = await errRes.text();
  assert.match(errHtml, /data-boundary="error"/);
  assert.equal(errHtml.includes("INTERNAL_SECRET_42"), false);

  // Not found boundary (loader notFound + unmatched URL)
  const nf1 = await handler(new Request("https://example.test/missing"));
  assert.equal(nf1.status, 404);
  assert.match(await nf1.text(), /Custom 404/);
  const nf2 = await handler(new Request("https://example.test/nope/here"));
  assert.equal(nf2.status, 404);

  // Revalidation by time + ETag 304 + revalidateTag
  const c1 = await handler(new Request("https://example.test/cached"));
  assert.equal(c1.headers.get("x-welt-cache"), "MISS");
  const etag = c1.headers.get("etag");
  assert.ok(etag);
  assert.match(await c1.text(), /Render #1/);
  assert.equal(getCacheHits(), 1);

  const c2 = await handler(new Request("https://example.test/cached"));
  assert.equal(c2.headers.get("x-welt-cache"), "HIT");
  assert.match(await c2.text(), /Render #1/);
  assert.equal(getCacheHits(), 1);

  const c304 = await handler(
    new Request("https://example.test/cached", { headers: { "if-none-match": etag } }),
  );
  assert.equal(c304.status, 304);

  cache.revalidateTag("item:1");
  const c3 = await handler(new Request("https://example.test/cached"));
  assert.equal(c3.headers.get("x-welt-cache"), "MISS");
  assert.match(await c3.text(), /Render #2/);
  assert.equal(getCacheHits(), 2);

  // Sitemap + robots.txt
  const smRes = await handler(new Request("https://example.test/sitemap.xml"));
  assert.equal(smRes.status, 200);
  const smXml = await smRes.text();
  assert.match(smXml, /<loc>https:\/\/example\.test\/<\/loc>/);
  assert.match(smXml, /<loc>https:\/\/example\.test\/items\/1<\/loc>/);
  assert.match(smXml, /<loc>https:\/\/example\.test\/items\/2<\/loc>/);
  assert.equal(smXml.includes("/admin"), false, "sitemap: false route must be excluded");

  const robRes = await handler(new Request("https://example.test/robots.txt"));
  assert.equal(robRes.status, 200);
  assert.match(await robRes.text(), /Sitemap: https:\/\/example\.test\/sitemap\.xml/);
});

test("a long page is readable without its script, static or not", async () => {
  // React holds back a finished part of more than 12 kB and lets a script put it in place. A reader without
  // the script, or a search engine, would get an empty page, and everybody sees the footer jump.
  const tree = compileFromFiles([
    { relativePath: "_layout.tsx", file: "app/_layout.tsx" },
    { relativePath: "long+static.tsx", file: "app/long+static.tsx" },
    { relativePath: "live+server.tsx", file: "app/live+server.tsx" },
  ]);
  const rows = Array.from({ length: 900 }, (_, i) => `Row ${i} of a page that is much longer than one packet`);
  const Long = () => React.createElement("ul", null, rows.map((row) => React.createElement("li", { key: row }, row)));
  const modules = {
    _layout: {
      default: () => React.createElement("div", null, React.createElement(Outlet, null), React.createElement("footer", null, "The end")),
    },
    "long+static": { default: Long },
    "live+server": { default: Long },
  };
  const handler = createRequestHandler({
    tree,
    loadModule: async (id) => modules[id],
    clientEntryScripts: ["/assets/entry-abc.js"],
    siteUrl: "https://example.test",
    dev: false,
    cache: new RevalidationCache(),
  });
  for (const path of ["/long", "/live"]) {
    const html = await (await handler(new Request(`https://example.test${path}`))).text();
    assert.ok(!/<div hidden(="")? id="S:/.test(html), `${path} hides its content until a script runs`);
    assert.ok(html.indexOf("Row 899") < html.indexOf("The end"), `${path} sends the footer before the content`);
  }
});
