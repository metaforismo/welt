import test from "node:test";
import assert from "node:assert/strict";
import { createRequestHandler } from "welt/server";
import { defer } from "welt";
import { compileFromFiles } from "../../packages/welt/dist/router/core/tree.js";
import { createPhoneData } from "../../packages/welt/dist/native/phone-data.js";
const storeModule = () => import("../../packages/welt/dist/native/phone-store.js");
const tree = compileFromFiles([{ relativePath: "index+server.tsx", file: "app/index+server.tsx" }], {
  rootDir: "app",
  defaultMode: "server",
});
const handler = (loader) => createRequestHandler({ tree, loadModule: async () => ({ loader }) });
const server = "https://app.example";
const shared = { "x-welt-shared": "1", "cache-control": "public, max-age=60" };
const answer = (values) => ({ headers: new Headers(shared), status: 200, values });
function disk() {
  const data = new Map(),
    written = [];
  let tick = 100;
  const opts = {
    build: 1,
    now: () => ++tick,
    async files({ action, path, data: text }) {
      if (action === "read") return { ok: data.has(path), value: data.get(path) };
      if (action === "delete") data.delete(path);
      if (action === "write") {
        written.push([path, text]);
        data.set(path, text);
      }
      return { ok: true };
    },
  };
  return { data, written, opts };
}
for (const type of ["json", "stream", "returned", "thrown", "cookie"]) {
  test("phone sharing header " + type, async () => {
    const handle = handler(({ headers }) => {
      headers.set("cache-control", "max-age=60");
      if (type === "cookie") headers.set("set-cookie", "session=test");
      if (type === "stream") return defer({ value: Promise.resolve(2) });
      const early = new Response("early", { headers: shared });
      if (type === "returned") return early;
      if (type === "thrown") throw early;
      return {};
    });
    for (const extra of [{}, { cookie: "session=test" }, { authorization: "example" }]) {
      const res = await handle(
        new Request(server + "/?_welt_data=1", {
          headers: { "x-welt-app": "welt", "x-welt-data": "1", ...extra },
        }),
      );
      const ok = !Object.keys(extra).length && type !== "cookie";
      assert.equal(res.headers.get("x-welt-shared"), ok ? "1" : "0");
      if (!ok) assert.equal(res.headers.get("cache-control"), "private, no-store");
      if (type === "returned" || type === "thrown") assert.equal(await res.text(), "early");
      else await res.text();
    }
  });
}
test("sharing policy", async () => {
  const { mayKeep } = await storeModule();
  for (const [changes, expected, status = 200, phoneCache = false] of [
    [{}, true],
    [{ "set-cookie": "id=1" }, false],
    [{ "x-welt-shared": null }, false],
    [{ "x-welt-shared": "0" }, false],
    [{ "x-welt-shared": "true" }, false],
    [{ "cache-control": "private, max-age=60" }, false],
    [{ "cache-control": "no-store" }, false, 200, true],
    [{ "cache-control": "No-Cache, max-age=60" }, false],
    [{ "cache-control": "public" }, false],
    [{ "cache-control": "max-age=0" }, false],
    [{ "cache-control": null }, true, 200, true],
    [{ vary: "Cookie" }, false],
    [{ vary: "Accept, Authorization" }, false],
    [{ vary: "*" }, false],
    [{ vary: "Accept" }, true],
    [{}, false, 404],
  ]) {
    const headers = new Headers(shared);
    for (const [k, v] of Object.entries(changes)) v === null ? headers.delete(k) : headers.set(k, v);
    assert.equal(mayKeep(headers, status, { phoneCache }), expected, JSON.stringify(changes));
  }
});
test("transport adds session credentials after phone constructs request", async () => {
  const { createPhoneStore } = await storeModule();
  const { data, written, opts } = disk(),
    store = createPhoneStore(opts);
  const handle = handler(({ request, headers }) => {
    headers.set("cache-control", "max-age=60");
    return {
      label: request.headers.has("cookie") || request.headers.has("authorization") ? "session-only" : "public",
    };
  });
  let credential;
  const client = createPhoneData({
    server,
    store,
    fetch: async (url, init) => {
      const req = new Request(url, init);
      if (credential) req.headers.set(credential, "session=test");
      return handle(req);
    },
  });
  const settle = () => new Promise((r) => setImmediate(r));
  await client.load("/");
  await settle();
  for (credential of ["cookie", "authorization"]) {
    await client.load("/?q=" + credential);
    await settle();
    assert.equal(data.size, 2);
    assert.equal((await store.get("/")).values["index+server"].label, "public");
  }
  await client.load("/");
  await settle();
  assert.equal(await store.get("/"), undefined);
  assert.doesNotMatch(JSON.stringify(written), /session-only/);
});
test("writes in order, damage is a miss, new builds remove old answers", async () => {
  const { createPhoneStore } = await storeModule();
  const { data, written, opts } = disk(),
    store = createPhoneStore(opts);
  await store.put("/a", answer({ label: "a" }));
  assert.match(written[0][0], /^welt-answers\/[0-9a-f]{16}\.json$/);
  assert.equal(written[1][0], "welt-answers/index.json");
  const next = createPhoneStore({ ...opts, build: 2 });
  assert.equal(await next.get("/a"), undefined);
  await next.put("/b", answer({ label: "b" }));
  assert.ok(!data.has(written[0][0]));
  const key = [...data.keys()].find((k) => !k.endsWith("index.json"));
  const text = data.get(key);
  for (const bad of ["{", text.replace('"/b"', '"/c"'), undefined]) {
    data.set(key, bad);
    assert.equal(await next.get("/b"), undefined);
  }
  data.set(key, text);
  for (const bad of ["{", "{}", undefined]) {
    data.set("welt-answers/index.json", bad);
    assert.equal(await createPhoneStore({ ...opts, build: 2 }).get("/b"), undefined);
  }
  const broken = createPhoneStore({
    ...opts,
    files: async () => {
      throw Error("disk full");
    },
  });
  await broken.put("/a", answer({}));
  assert.equal(await broken.get("/a"), undefined);
});
test("slow writes serialize and never hold a screen", async () => {
  const { createPhoneStore } = await storeModule();
  const { opts, data } = disk(),
    gate = Promise.withResolvers();
  let active = 0,
    peak = 0;
  const store = createPhoneStore({
    ...opts,
    files: async (input) => {
      if (input.action === "write") {
        peak = Math.max(peak, ++active);
        await gate.promise;
        active--;
      }
      return opts.files(input);
    },
  });
  const client = createPhoneData({
    server,
    store,
    fetch: async () => Response.json({ loaderData: { page: "visible" } }, { headers: shared }),
  });
  assert.equal((await client.load("/")).page, "visible");
  const second = store.put("/b", answer({}));
  assert.equal(data.size, 0);
  gate.resolve();
  await second;
  assert.equal(peak, 1);
  await store.clear();
  assert.equal(data.size, 0);
});
test("LRU trims to 80 percent, rejects oversized and failed deferred values", async () => {
  const { createPhoneStore } = await storeModule();
  const { opts } = disk(),
    store = createPhoneStore({ ...opts, limit: 3600 });
  for (const key of ["/a", "/b", "/c"]) await store.put(key, answer({ text: "a".repeat(950) }));
  await store.get("/a");
  await store.put("/d", answer({ text: "d".repeat(950) }));
  assert.equal(await store.get("/b"), undefined);
  assert.equal(await store.get("/c"), undefined);
  assert.ok(await store.get("/a"));
  assert.ok(await store.get("/d"));
  const big = createPhoneStore(opts);
  await big.put("/big", answer({ text: "é".repeat(530000) }));
  assert.equal(await big.get("/big"), undefined);
  const client = createPhoneData({
    server,
    store: big,
    fetch: async () =>
      new Response(
        '{"type":"initial","loaderData":{"v":{"__weltDeferred":"x"}}}\n{"type":"defer","id":"x","ok":false,"error":"bad"}\n',
        { headers: { ...shared, "content-type": "application/x-ndjson" } },
      ),
  });
  await assert.rejects((await client.load("/failed")).v, /bad/);
  assert.equal(await big.get("/failed"), undefined);
});
test("cold read among 200 answers", async () => {
  const { createPhoneStore } = await storeModule();
  const { opts } = disk(),
    store = createPhoneStore(opts);
  for (let i = 0; i < 200; i++) await store.put("/" + i, answer({ i }));
  const start = performance.now();
  const hit = await createPhoneStore(opts).get("/199");
  const ms = performance.now() - start;
  console.log("cold read 200", ms);
  assert.equal(hit.values.i, 199);
  assert.ok(ms < 1000 / 60);
});
test("page opt-in, disk before built-in, submit invalidates and refresh replaces", async () => {
  const { createPhoneStore } = await storeModule();
  const { opts } = disk(),
    store = createPhoneStore(opts);
  await store.put("/form", answer({ label: "form" }));
  await store.put("/", answer({ label: "disk" }));
  const pending = Promise.withResolvers();
  let requests = 0;
  const client = createPhoneData({
    server,
    store,
    staticAnswers: { "/": async () => ({ label: "built-in" }) },
    fetch: async (url, init) => {
      if (init.method === "POST") return Response.json({ actionData: "ok" });
      if (++requests === 1) await pending.promise;
      return Response.json({ loaderData: { label: "updated" } }, { headers: { "x-welt-shared": "1" } });
    },
  });
  const page = async () => ({ phoneCache: true });
  assert.equal((await client.load("/", undefined, undefined, page)).label, "disk");
  pending.resolve();
  await new Promise((r) => setImmediate(r));
  await client.submit("/form", new Map());
  await client.load("/", undefined, undefined, page, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(await store.get("/form"), undefined);
  assert.equal((await store.get("/")).values.label, "updated");
  assert.equal(requests, 2);
});
