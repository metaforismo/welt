import test from "node:test";
import assert from "node:assert/strict";
import { loadWeltConfig } from "../../packages/welt/dist/config.js";
import { discoverRouteTree } from "../../packages/welt/dist/router/scan.js";
import { compileFromFiles } from "../../packages/welt/dist/router/core/tree.js";
import { createMatcher } from "../../packages/welt/dist/router/core/matcher.js";
import { createPhoneRouter } from "../../packages/welt/dist/native/phone-router.js";

const shop = await discoverRouteTree(await loadWeltConfig("examples/shop"));
const matcher = createMatcher(shop.routes, shop);
for (const path of [
  "/",
  "/shop",
  "/en",
  "/it",
  "/en/search",
  "/it/search",
  "/en/cart",
  "/it/cart",
  "/fr/sign-in",
  "/de/admin",
  "/it/admin",
  "/en/manifesto",
  "/es/products/shoe",
  "/it/products/a%20b",
  "/en/products/123",
  "/de/products/c",
  "/fr/manifesto",
  "/it/sign-in",
  "/en/unknown",
  "/missing/page/here",
])
  test("website parity " + path, () => {
    const entry = createPhoneRouter(shop, path).getState().stack.at(-1);
    const match = matcher.match(path);
    assert.equal(entry.routeId, match?.route.id);
    assert.deepEqual({ ...entry.params }, { ...match?.params });
    if (!match) assert.equal(entry.title, path);
  });
const tree = compileFromFiles(
  [
    "index",
    "(store)/items/index",
    "(store)/items/[id]",
    "settings.sheet",
    "docs/[[page]]",
    "files/[...path]",
    "+not-found",
  ].map((name) => ({ relativePath: name + ".tsx", file: "app/" + name + ".tsx" })),
);
const tabs = [
  { id: "home", title: "Home", initialUrl: "/" },
  { id: "items", title: "Items", initialUrl: "/items" },
];
test("cold detail, group, search, optional and rest", () => {
  const router = createPhoneRouter(tree, "/items/3?q=yes");
  const stack = router.getState().stack;
  assert.deepEqual(
    stack.map((e) => e.pathname),
    ["/items", "/items/3"],
  );
  assert.equal(stack[1].search.q, "yes");
  router.back();
  assert.equal(router.getState().stack.at(-1).pathname, "/items");
  router.navigate("/files/a/b");
  assert.equal(router.getState().stack.at(-1).params.path, "a/b");
  router.replace("/docs/help");
  assert.equal(router.getState().stack.at(-1).params.page, "help");
  const before = router.getState();
  router.navigate("bad://no");
  router.replace({ __weltRedirect: "/" });
  assert.equal(router.getState(), before);
});
test("tabs, native events and cold sheet", () => {
  const router = createPhoneRouter(tree, "/items/3", { tabs });
  assert.equal(router.getState().activeTab, 1);
  assert.equal(router.getState().tabs[1].stack.length, 2);
  router.syncFromNative({ type: "navPop", count: 1 });
  assert.equal(router.getState().tabs[1].stack.length, 1);
  router.syncFromNative({ type: "tabSelect", index: 0 });
  assert.equal(router.getState().activeTab, 0);
  router.navigate("/settings");
  router.syncFromNative({ type: "sheetDismiss", key: router.getState().sheets[0].key });
  assert.equal(router.getState().sheets.length, 0);
  const cold = createPhoneRouter(tree, "/settings").getState();
  assert.equal(cold.stack[0].pathname, "/");
  assert.equal(cold.sheets[0].pathname, "/settings");
});
test("500 deterministic walks keep unique keys and a page on each stack", () => {
  let seed = 31;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let walk = 0; walk < 500; walk++) {
    const r = createPhoneRouter(tree, "/", walk % 2 ? { tabs } : {});
    const ops = [
      () => r.navigate("/items/" + rand()),
      () => r.back(),
      () => r.selectTab(rand() % 2),
      () => r.openSheet({ pathname: "/settings", params: {}, search: {} }),
      () => r.dismissSheet(),
      () => r.replace("/docs"),
    ];
    for (let i = 0; i < 30; i++) {
      ops[rand() % ops.length]();
      const s = r.getState(),
        stacks = s.kind === "tabs" ? s.tabs.map((t) => t.stack) : [s.stack];
      assert.ok(stacks.length && stacks.every((a) => a.length));
      const keys = [...stacks.flat(), ...s.sheets].map((e) => e.key);
      assert.equal(new Set(keys).size, keys.length);
    }
  }
});
