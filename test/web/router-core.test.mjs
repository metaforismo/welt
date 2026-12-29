import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  RouteTreeError,
  applyNativeNavEvent,
  canGoBack,
  compileFromConfig,
  compileFromFiles,
  createMatcher,
  createNavigationState,
  createRouterStore,
  defineRoutes,
  deserializeNavigationState,
  getActiveEntry,
  getEffectiveEntry,
  getScreenVisibility,
  group,
  href,
  index,
  layout,
  loading,
  matchApiRoute,
  matchRoute,
  middleware,
  notFound,
  errorBoundary,
  parseSafeSearchParams,
  route,
  serializeNavigationState,
  sheet,
  api,
  transitionNavigation,
  validateWithSchema,
  validateWithSchemaSync,
} from "welt/router/core";
import { resolveWeltConfig } from "welt/config";
import { discoverRouteTree } from "../../packages/welt/dist/router/scan.js";
import { generateRouteTypes } from "../../packages/welt/dist/router/typegen.js";

// Independent slow brute-force reference matcher for randomized property testing.
function slowReferenceMatch(routes, pathname) {
  const clean = pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
  const urlParts = clean === "/" ? [] : clean.slice(1).split("/").map(decodeURIComponent);

  function enumerateMatches(segments, si, ui, accParams, accScores, omitted) {
    if (si === segments.length) {
      return ui === urlParts.length
        ? [{ params: accParams, score: [...accScores, -omitted] }]
        : [];
    }
    const seg = segments[si];
    if (seg.kind === "static") {
      if (ui >= urlParts.length || urlParts[ui] !== seg.value) return [];
      return enumerateMatches(segments, si + 1, ui + 1, accParams, [...accScores, 4], omitted);
    }
    if (seg.kind === "param") {
      if (ui >= urlParts.length) return [];
      return enumerateMatches(
        segments,
        si + 1,
        ui + 1,
        { ...accParams, [seg.name]: urlParts[ui] },
        [...accScores, 3],
        omitted,
      );
    }
    if (seg.kind === "optional") {
      const results = [];
      if (ui < urlParts.length) {
        results.push(
          ...enumerateMatches(
            segments,
            si + 1,
            ui + 1,
            { ...accParams, [seg.name]: urlParts[ui] },
            [...accScores, 2],
            omitted,
          ),
        );
      }
      results.push(
        ...enumerateMatches(
          segments,
          si + 1,
          ui,
          { ...accParams, [seg.name]: undefined },
          accScores,
          omitted + 1,
        ),
      );
      return results;
    }
    if (seg.kind === "rest") {
      const rem = urlParts.length - ui;
      if (!seg.optional && rem === 0) return [];
      const restScores = Array.from({ length: rem }, () => 1);
      const val = rem > 0 ? urlParts.slice(ui).join("/") : undefined;
      return enumerateMatches(
        segments,
        si + 1,
        urlParts.length,
        { ...accParams, [seg.name]: val },
        [...accScores, ...restScores],
        rem === 0 ? omitted + 1 : omitted,
      );
    }
    return [];
  }

  function cmpScore(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return a.length - b.length;
  }

  let best = null;
  for (const r of routes) {
    const candidates = enumerateMatches(r.segments, 0, 0, {}, [], 0);
    if (candidates.length === 0) continue;
    // Left-to-right greedy means first enumerated match for that route.
    const chosen = candidates[0];
    if (!best) {
      best = { route: r, params: chosen.params, score: chosen.score };
    } else {
      const c = cmpScore(chosen.score, best.score);
      if (c > 0 || (c === 0 && r.id < best.route.id)) {
        best = { route: r, params: chosen.params, score: chosen.score };
      }
    }
  }
  return best;
}

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test("router core runs with zero DOM globals", () => {
  assert.equal(typeof globalThis.window, "undefined");
  assert.equal(typeof globalThis.document, "undefined");
});

test("files and routes.ts compile to the same route tree semantics", () => {
  const fileTree = compileFromFiles([
    { relativePath: "_layout.tsx", file: "app/_layout.tsx" },
    { relativePath: "_middleware.ts", file: "app/_middleware.ts" },
    { relativePath: "+error.tsx", file: "app/+error.tsx" },
    { relativePath: "+not-found.tsx", file: "app/+not-found.tsx" },
    { relativePath: "+loading.tsx", file: "app/+loading.tsx" },
    { relativePath: "index.tsx", file: "app/index.tsx" },
    { relativePath: "posts/[id].tsx", file: "app/posts/[id].tsx" },
    { relativePath: "posts/[[page]].tsx", file: "app/posts/[[page]].tsx" },
    { relativePath: "docs/[...path].tsx", file: "app/docs/[...path].tsx" },
    { relativePath: "(auth)/_layout.tsx", file: "app/(auth)/_layout.tsx" },
    { relativePath: "(auth)/sign-in+server.tsx", file: "app/(auth)/sign-in+server.tsx" },
    { relativePath: "settings.sheet.tsx", file: "app/settings.sheet.tsx" },
    { relativePath: "feed+static.tsx", file: "app/feed+static.tsx" },
    { relativePath: "dashboard+client/index.tsx", file: "app/dashboard+client/index.tsx" },
    { relativePath: "posts+api.ts", file: "app/posts+api.ts" },
  ]);

  const configTree = compileFromConfig(
    defineRoutes([
      errorBoundary("app/+error.tsx"),
      notFound("app/+not-found.tsx"),
      loading("app/+loading.tsx"),
      middleware("app/_middleware.ts", [
        layout("app/_layout.tsx", [
          index("app/index.tsx"),
          route("posts/[id]", "app/posts/[id].tsx"),
          route("posts/[[page]]", "app/posts/[[page]].tsx"),
          route("docs/[...path]", "app/docs/[...path].tsx"),
          group("auth", [
            layout("app/(auth)/_layout.tsx", [
              route("sign-in", "app/(auth)/sign-in+server.tsx", { mode: "server" }),
            ]),
          ]),
          sheet("settings", "app/settings.sheet.tsx"),
          route("feed", "app/feed+static.tsx", { mode: "static" }),
          route("dashboard", "app/dashboard+client/index.tsx", { mode: "client" }),
          api("posts", "app/posts+api.ts"),
        ]),
      ]),
    ]),
  );

  for (const url of [
    "/",
    "/posts/42",
    "/posts",
    "/docs/a/b/c",
    "/sign-in",
    "/settings",
    "/feed",
    "/dashboard",
  ]) {
    const m1 = matchRoute(fileTree, url);
    const m2 = matchRoute(configTree, url);
    assert.ok(m1, `fileTree should match ${url}`);
    assert.ok(m2, `configTree should match ${url}`);
    assert.equal(m1.route.fullPattern, m2.route.fullPattern);
    assert.equal(m1.route.mode, m2.route.mode);
    assert.equal(m1.route.isSheet, m2.route.isSheet);
    assert.deepEqual({ ...m1.params }, { ...m2.params });
    assert.equal(m1.layouts.length, m2.layouts.length);
    assert.equal(m1.middlewares.length, m2.middlewares.length);
  }

  assert.equal(matchRoute(fileTree, "/sign-in")?.layouts.length, 2);
  assert.equal(matchRoute(fileTree, "/settings")?.route.isSheet, true);
  assert.equal(matchRoute(fileTree, "/dashboard")?.route.mode, "client");
  assert.equal(matchApiRoute(fileTree, "/posts")?.route.mode, "api");
  assert.equal(matchApiRoute(configTree, "/posts")?.route.mode, "api");
});

test("rejects having both routes.ts and app/ directory, plus invalid route definitions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-both-"));
  try {
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(join(dir, "app/index.tsx"), "export default function Home() { return null; }");
    writeFileSync(join(dir, "routes.ts"), "export default [];");
    await assert.rejects(
      () => discoverRouteTree(resolveWeltConfig(dir)),
      (err) => err instanceof RouteTreeError && err.code === "WELT_ERR_ROUTES_BOTH",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Duplicate pattern collision
  assert.throws(
    () =>
      compileFromFiles([
        { relativePath: "posts/[id].tsx", file: "app/posts/[id].tsx" },
        { relativePath: "posts/[slug].tsx", file: "app/posts/[slug].tsx" },
      ]),
    (err) => err instanceof RouteTreeError && err.code === "WELT_ERR_ROUTE_CONFLICT",
  );

  // Rest segment not last
  assert.throws(
    () => compileFromFiles([{ relativePath: "[...a]/tail.tsx", file: "app/[...a]/tail.tsx" }]),
    (err) => err instanceof RouteTreeError && err.code === "WELT_ERR_ROUTE_REST",
  );

  // Duplicate param name
  assert.throws(
    () => compileFromFiles([{ relativePath: "[id]/sub/[id].tsx", file: "app/[id]/sub/[id].tsx" }]),
    (err) => err instanceof RouteTreeError && err.code === "WELT_ERR_ROUTE_DUP_PARAM",
  );

  // Forbidden prototype param name
  assert.throws(
    () => compileFromFiles([{ relativePath: "[__proto__].tsx", file: "app/[__proto__].tsx" }]),
    (err) => err instanceof RouteTreeError && err.code === "WELT_ERR_ROUTE_PARAM",
  );
});

test("ranked matcher agrees with slow plain reference matcher on 300 random trees (6,000 queries)", () => {
  const rand = makePrng(20261229);
  const words = ["alpha", "beta", "posts", "users", "new", "edit", "docs", "v1"];

  for (let t = 0; t < 300; t++) {
    const routeCount = 6 + Math.floor(rand() * 12);
    const files = [];
    const usedSigs = new Set();

    for (let r = 0; r < routeCount; r++) {
      const len = Math.floor(rand() * 4);
      const parts = [];
      const sigParts = [];
      let pIdx = 0;
      let hasRest = false;

      for (let s = 0; s < len; s++) {
        const pick = rand();
        if (pick < 0.48) {
          const w = words[Math.floor(rand() * words.length)];
          parts.push(w);
          sigParts.push(`s:${w}`);
        } else if (pick < 0.72) {
          parts.push(`[p${pIdx++}]`);
          sigParts.push("p");
        } else if (pick < 0.88) {
          parts.push(`[[o${pIdx++}]]`);
          sigParts.push("o");
        } else {
          const opt = rand() < 0.4;
          parts.push(opt ? `[[...r${pIdx++}]]` : `[...r${pIdx++}]`);
          sigParts.push(opt ? "ro" : "r");
          hasRest = true;
          break;
        }
      }

      const sig = sigParts.length === 0 ? "/" : sigParts.join("/");
      if (usedSigs.has(sig)) continue;
      usedSigs.add(sig);

      const rel = parts.length === 0 ? "index.tsx" : `${parts.join("/")}.tsx`;
      files.push({ relativePath: rel, file: `app/${rel}` });
      if (hasRest && files.length > 20) break;
    }

    if (files.length === 0) continue;
    const tree = compileFromFiles(files);
    const matcher = createMatcher(tree.routes, tree);

    for (let q = 0; q < 20; q++) {
      const depth = Math.floor(rand() * 5);
      const segs = [];
      for (let k = 0; k < depth; k++) {
        segs.push(rand() < 0.7 ? words[Math.floor(rand() * words.length)] : `val${Math.floor(rand() * 9)}`);
      }
      const url = segs.length === 0 ? "/" : "/" + segs.join("/");
      const fast = matcher.match(url);
      const slow = slowReferenceMatch(tree.routes, url);
      if (!slow) {
        assert.equal(fast, null, `tree ${t} url ${url}: expected no match`);
      } else {
        assert.ok(fast, `tree ${t} url ${url}: expected match ${slow.route.id}`);
        assert.equal(fast.route.id, slow.route.id, `tree ${t} url ${url}: route mismatch`);
        assert.deepEqual({ ...fast.params }, slow.params, `tree ${t} url ${url}: params mismatch`);
      }
    }
  }
});

test("href builder, Standard Schema validation, and typegen", async () => {
  assert.equal(href("/posts/[id]", { id: "42" }), "/posts/42");
  assert.equal(href("/posts/[id]", { id: "a b" }, { q: "x", tag: ["1", "2"] }), "/posts/a%20b?q=x&tag=1&tag=2");
  assert.equal(href("/posts/[[page]]", {}), "/posts");
  assert.equal(href("/posts/[[page]]", { page: "3" }), "/posts/3");
  assert.equal(href("/docs/[...path]", { path: "guide/getting started" }), "/docs/guide/getting%20started");
  assert.throws(() => href("/posts/[id]", {}));

  // Standard Schema v1 validator (sync + async)
  const syncSchema = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate(val) {
        const obj = val;
        const page = Number(obj?.page ?? 1);
        if (!Number.isInteger(page) || page < 1) {
          return { issues: [{ message: "page must be a positive integer" }] };
        }
        return { value: { page } };
      },
    },
  };

  const okSync = validateWithSchemaSync(syncSchema, { page: "4", __proto__: { hacked: true } });
  assert.equal(okSync.ok, true);
  assert.deepEqual(okSync.value, { page: 4 });
  assert.equal(({}).hacked, undefined);

  const badSync = validateWithSchemaSync(syncSchema, { page: "zero" });
  assert.equal(badSync.ok, false);
  assert.equal(badSync.issues[0].message, "page must be a positive integer");

  const asyncSchema = {
    "~standard": {
      version: 1,
      vendor: "test-async",
      async validate(val) {
        return { value: { id: String(val.id).toUpperCase() } };
      },
    },
  };
  const okAsync = await validateWithSchema(asyncSchema, { id: "abc" });
  assert.equal(okAsync.ok, true);
  assert.deepEqual(okAsync.value, { id: "ABC" });

  // Prototype keys stripped from search params
  const sp = parseSafeSearchParams("?__proto__=1&constructor[prototype]=2&ok=yes");
  assert.equal(sp.ok, "yes");
  assert.equal(sp["__proto__"], undefined);
  assert.equal(Object.getPrototypeOf(sp), null);

  // Typegen emits .welt/routes.d.ts
  const tmp = mkdtempSync(join(tmpdir(), "welt-typegen-"));
  try {
    mkdirSync(join(tmp, "app/posts"), { recursive: true });
    writeFileSync(
      join(tmp, "app/posts/[id].tsx"),
      "export async function loader() { return { title: 'Hi' }; }\nexport default function P() { return null; }\n",
    );
    const tree = await discoverRouteTree(resolveWeltConfig(tmp));
    const gen = generateRouteTypes(tmp, tree);
    assert.equal(gen.routeCount, 1);
    const { readFileSync } = await import("node:fs");
    const dts = readFileSync(gen.file, "utf8");
    assert.match(dts, /"\/posts\/\[id\]"/);
    assert.match(dts, /ReturnType<typeof R0\.loader>/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("pure serializable navigation state for stacks, tabs, sheets, and phone RouterStore seam", () => {
  const tree = compileFromFiles([
    { relativePath: "index.tsx", file: "app/index.tsx" },
    { relativePath: "items/index.tsx", file: "app/items/index.tsx" },
    { relativePath: "items/[id].tsx", file: "app/items/[id].tsx" },
    { relativePath: "settings.sheet.tsx", file: "app/settings.sheet.tsx" },
  ]);

  let nav = createNavigationState({
    tree,
    tabs: [
      { id: "home", initialUrl: "/" },
      { id: "items", initialUrl: "/items" },
    ],
    initialTab: "home",
  });

  const homeKey = getActiveEntry(nav).key;
  assert.equal(getScreenVisibility(nav, homeKey), "focused");

  // Switch to items tab and push detail
  nav = transitionNavigation(nav, { type: "SWITCH_TAB", tab: "items" }, tree);
  assert.equal(getScreenVisibility(nav, homeKey), "hidden");
  nav = transitionNavigation(nav, { type: "PUSH", to: "/items/42" }, tree);
  assert.equal(getActiveEntry(nav).pathname, "/items/42");
  assert.equal(getActiveEntry(nav).params.id, "42");
  assert.equal(canGoBack(nav), true);

  // Open sheet route over /items/42
  nav = transitionNavigation(nav, { type: "PUSH", to: "/settings" }, tree);
  assert.equal(nav.sheets.length, 1);
  assert.equal(getEffectiveEntry(nav).pathname, "/settings");
  const detailKey = getActiveEntry(nav).key;
  const sheetKey = getEffectiveEntry(nav).key;
  assert.equal(getScreenVisibility(nav, sheetKey), "focused");
  assert.equal(getScreenVisibility(nav, detailKey), "visible");

  // Serialize and deserialize round-trip
  const jsonText = serializeNavigationState(nav);
  const restored = deserializeNavigationState(jsonText);
  assert.ok(restored);
  assert.deepEqual(JSON.parse(serializeNavigationState(restored)), JSON.parse(jsonText));

  // Dismiss sheet, switch back to home, switch back to items -> stack preserved at /items/42!
  nav = transitionNavigation(nav, { type: "POP" }, tree);
  assert.equal(nav.sheets.length, 0);
  assert.equal(getEffectiveEntry(nav).pathname, "/items/42");
  nav = transitionNavigation(nav, { type: "SWITCH_TAB", tab: "home" }, tree);
  assert.equal(getActiveEntry(nav).pathname, "/");
  nav = transitionNavigation(nav, { type: "SWITCH_TAB", tab: "items" }, tree);
  assert.equal(getActiveEntry(nav).pathname, "/items/42");

  // Untrusted JSON rejected cleanly
  assert.equal(deserializeNavigationState("not-json"), null);
  assert.equal(deserializeNavigationState('{"version":2}'), null);

  // Phone-compatible RouterStore seam
  const store = createRouterStore({
    tree,
    tabs: [
      { id: "home", title: "Home", initialUrl: "/" },
      { id: "items", title: "Items", initialUrl: "/items" },
    ],
  });
  let changes = 0;
  const unsub = store.subscribe(() => changes++);
  store.selectTab(1);
  store.navigate("/items/7");
  assert.equal(store.getState().tabs[1].stack.length, 2);
  store.navigate("/settings");
  assert.equal(store.getState().sheets.length, 1);
  const sKey = store.getState().sheets[0].key;
  store.syncFromNative({ type: "sheetDismiss", key: sKey });
  assert.equal(store.getState().sheets.length, 0);
  store.syncFromNative({ type: "navPop", count: 1 });
  assert.equal(store.getState().tabs[1].stack.length, 1);
  assert.equal(applyNativeNavEvent(store.getState(), { type: "tabSelect", index: 99 }).activeTab, 1);
  assert.ok(changes >= 4);
  unsub();
});
