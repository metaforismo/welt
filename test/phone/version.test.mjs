import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createElement } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { createRequestHandler } from "welt/server";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";
for (const appStoreId of [undefined, "123456"]) {
  test("data version and Update button " + appStoreId, async (t) => {
    const root = mkdtempSync(resolve(".version-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "welt.config.ts"),
      "export default " + JSON.stringify({ phone: { server: "https://app.example", appStoreId } }),
    );
    writeFileSync(
      join(root, "app/_layout.tsx"),
      'import {Slot} from "welt"; export const phoneData=2;export default ()=> <Slot/>',
    );
    const page =
      'import {useLoaderData} from "welt"; export function loader(){return "Bundled"} export default ()=> <p>{useLoaderData()}</p>';
    writeFileSync(join(root, "app/index+static.tsx"), page);
    writeFileSync(join(root, "app/other+server.tsx"), page + ";export const phoneData=4;");
    const outFile = join(root, "phone.mjs");
    await bundlePhone({ app: root, outFile, target: "node", minify: true });
    const app = await import(outFile);
    const handle = createRequestHandler({
      tree: app.tree,
      buildId: "other-build",
      loadModule: async (id) =>
        id === "_layout" ? { phoneData: 3 } : { phoneData: id === "other+server" ? 4 : 1, loader: () => "Fresh" },
    });
    for (const [path, version] of [
      ["/", "3"],
      ["/other", "4"],
    ]) {
      const res = await handle(
        new Request("https://app.example" + path + "?_welt_data=1", { headers: { "x-welt-app": "welt" } }),
      );
      assert.equal(res.headers.get("x-welt-phone-data"), version);
    }
    const seen = [];
    t.mock.method(globalThis, "fetch", async (url, init) => handle(new Request(url, init)));
    let router;
    const s = await createSimulatorSession(
      createElement(app.PhoneApp, {
        ...app,
        address: "/",
        onRouter: (r) => (router = r),
        onExternal: (url) => seen.push(url),
      }),
      { wasmBytes: readFileSync("crates/layout/dist/welt_layout.wasm"), reconcilerFactory: Reconciler },
    );
    t.after(() => s.destroy());
    const labels = () => s.describe().elements.map((n) => n.label);
    async function wait(text) {
      for (let i = 0; i < 200; i++) {
        if (labels().includes(text)) return;
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.fail(JSON.stringify(labels()));
    }
    await wait("Update the app to open this page.");
    assert.ok(!labels().includes("Bundled") && !labels().includes("Fresh"));
    assert.equal(labels().includes("Update"), !!appStoreId);
    if (appStoreId) {
      if (process.env.WELT_UPDATE_SHOTS) {
        for (const appearance of ["light", "dark"])
          for (const dynamicType of ["large", "accessibility5"]) {
            s.setHardware({ appearance, dynamicType });
            await new Promise((r) => setTimeout(r, 60));
            writeFileSync(
              join(process.env.WELT_UPDATE_SHOTS, appearance + "-" + dynamicType + ".png"),
              s.picture(1),
            );
          }
      }
      s.tap("Update");
      assert.deepEqual(seen, ["https://apps.apple.com/app/id123456"]);
    }
    router.navigate("/other");
    await wait("Fresh");
  });
}
test("an incompatible answer evicts disk data and cannot reopen the bundled copy", async () => {
  const { createPhoneData } = await import("../../packages/welt/dist/native/phone-data.js");
  let saved = { values: { title: "disk" }, savedAt: 1 },
    online = true,
    version = 3;
  const c = createPhoneData({
    server: "https://app.example",
    versions: { page: 2 },
    store: {
      async get() {
        return saved;
      },
      async forget() {
        saved = undefined;
      },
    },
    staticAnswers: { "/": async () => ({ title: "built-in" }) },
    fetch: async () => {
      if (!online) throw Error("offline");
      return Response.json(
        { loaderData: { title: "current" } },
        { headers: { "x-welt-phone-data": String(version) } },
      );
    },
  });
  const load = (key) => c.load("/", undefined, undefined, undefined, false, key, "page");
  await load("first");
  await new Promise((r) => setImmediate(r));
  assert.equal(saved, undefined);
  assert.ok(c.status.outdated.has("first"));
  online = false;
  assert.deepEqual(await load("second"), {});
  assert.ok(c.status.outdated.has("second"));
  online = true;
  version = 1;
  assert.deepEqual(await load("third"), { title: "current" });
  assert.ok(!c.status.outdated.has("third"));
});
