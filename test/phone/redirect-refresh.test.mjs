import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createElement } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { createRequestHandler, redirect } from "welt/server";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";
import { nodeRequestToWeb, writeWebResponseToNode } from "../../packages/welt/dist/vite/node-http.js";

for (const fail of [false, true]) {
  test("redirect refreshes the list without blocking the item, refresh failure " + fail, async (t) => {
    const root = mkdtempSync(resolve(".redirect-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "app"));
    writeFileSync(
      join(root, "app/index+server.tsx"),
      `
      import { Form, useLoaderData } from "welt";
      export function loader() {}
      export default function List() {
        return <div><p>{useLoaderData()}</p><Form method="post">
          <input name="name" defaultValue="Boots"/><button type="submit">Add</button>
        </Form></div>
      }`,
    );
    writeFileSync(
      join(root, "app/item+server.tsx"),
      `
      import { useLoaderData } from "welt";
      export function loader() {}
      export default function Item() { return <p>Item {useLoaderData()}</p> }`,
    );
    const gate = Promise.withResolvers();
    let handle,
      name = "Empty",
      list = 0,
      item = 0;
    const server = createServer(async (req, res) => {
      await writeWebResponseToNode(await handle(nodeRequestToWeb(req, origin)), res);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => {
      gate.resolve();
      server.close();
      server.closeAllConnections();
    });
    const origin = "http://127.0.0.1:" + server.address().port;
    writeFileSync(join(root, "welt.config.ts"), "export default " + JSON.stringify({ phone: { server: origin } }));
    const outFile = join(root, "phone.mjs");
    await bundlePhone({ app: root, outFile, target: "node" });
    const app = await import(outFile);
    const modules = {
      "index+server": {
        async loader() {
          if (++list > 1) {
            await gate.promise;
            if (fail) throw Error("Refresh failed");
          }
          return name;
        },
        action({ fields }) {
          name = fields.name;
          return redirect("/item");
        },
      },
      "item+server": {
        loader() {
          item++;
          return name;
        },
      },
    };
    handle = createRequestHandler({ tree: app.tree, loadModule: async (id) => modules[id] });
    let router;
    const session = await createSimulatorSession(
      createElement(app.PhoneApp, {
        ...app,
        address: "/",
        onRouter: (r) => (router = r),
      }),
      { wasmBytes: readFileSync("crates/layout/dist/welt_layout.wasm"), reconcilerFactory: Reconciler },
    );
    t.after(() => session.destroy());
    const labels = () => session.describe().elements.map((n) => n.label);
    async function wait(fn) {
      for (let i = 0; i < 300; i++) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.fail(JSON.stringify({ labels: labels(), list, item }));
    }
    await wait(() => labels().includes("Empty"));
    session.tap("Add");
    await wait(() => labels().includes("Item Boots") && list === 2);
    router.back();
    gate.resolve();
    await wait(() => labels().includes(fail ? "Empty" : "Boots"));
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(labels().includes(fail ? "Empty" : "Boots"));
    assert.ok(!labels().includes("Try again"));
    assert.equal(item, 1);
    assert.equal(list, 2);
  });
}
