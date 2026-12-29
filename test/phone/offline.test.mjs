import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createElement } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";
for (const mode of ["default", "page", "layout"]) {
  test("offline and reconnect " + mode, async (t) => {
    const root = mkdtempSync(resolve(".offline-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "app"));
    writeFileSync(join(root, "welt.config.ts"), 'export default {phone:{server:"https://app.example"}}');
    const custom = "const {offline,savedAt}=useOffline();";
    const line = "{offline && savedAt && <p>Saved copy</p>}";
    if (mode === "layout")
      writeFileSync(
        join(root, "app/_layout.tsx"),
        `import {Slot,useOffline} from "welt";export default function Layout(){${custom}return <div>${line}<Slot/></div>}`,
      );
    writeFileSync(
      join(root, "app/index+static.tsx"),
      `
      import {useLoaderData${mode === "page" ? ",useOffline" : ""}} from "welt";
      export function loader(){return "Apples"}
      export default function List(){${mode === "page" ? custom : ""}return <section>${mode === "page" ? line : ""}<p>{useLoaderData()}</p></section>}
    `,
    );
    writeFileSync(join(root, "app/about.tsx"), "export default ()=> <p>About</p>");
    const outFile = join(root, "phone.mjs");
    await bundlePhone({ app: root, outFile, target: "node", minify: true });
    const app = await import(outFile);
    let online = false,
      notify,
      router,
      count = 0;
    globalThis.__weltDeviceSubscribe = (service, event, cb) => {
      if (service === "network") notify = cb;
      return 1;
    };
    globalThis.__weltDeviceUnsubscribe = () => {};
    t.after(() => {
      delete globalThis.__weltDeviceSubscribe;
      delete globalThis.__weltDeviceUnsubscribe;
    });
    t.mock.method(globalThis, "fetch", async () => {
      count++;
      if (!online) throw Error("offline");
      return Response.json({ loaderData: { "index+static": "Pears" } });
    });
    const s = await createSimulatorSession(
      createElement(app.PhoneApp, { ...app, address: "/", onRouter: (r) => (router = r) }),
      { wasmBytes: readFileSync("crates/layout/dist/welt_layout.wasm"), reconcilerFactory: Reconciler },
    );
    t.after(() => s.destroy());
    const elements = () => s.describe().elements;
    const labels = () => elements().map((n) => n.label);
    async function wait(fn) {
      for (let i = 0; i < 200; i++) {
        if (fn()) return;
        await new Promise((r) => setTimeout(r, 5));
      }
      assert.fail(JSON.stringify({ labels: labels(), count }));
    }
    const status = () => elements().filter((n) => n.label?.startsWith("Offline. Last updated "));
    await wait(
      () =>
        labels().includes("Apples") && (mode === "default" ? status().length : labels().includes("Saved copy")),
    );
    assert.equal(status().length, mode === "default" ? 1 : 0);
    if (mode === "default") {
      assert.equal(status()[0].role, "status");
      if (process.env.WELT_OFFLINE_SHOTS) {
        for (const appearance of ["light", "dark"])
          for (const dynamicType of ["large", "accessibility5"]) {
            s.setHardware({ appearance, dynamicType });
            await new Promise((r) => setTimeout(r, 60));
            writeFileSync(
              join(process.env.WELT_OFFLINE_SHOTS, appearance + "-" + dynamicType + ".png"),
              s.picture(1),
            );
          }
      }
    }
    assert.equal(count, 1);
    online = true;
    if (mode === "page") {
      router.navigate("/about");
      await wait(() => labels().includes("About"));
      router.back();
    } else {
      await wait(() => !!notify);
      notify(JSON.stringify({ connected: true }));
    }
    await wait(() => labels().includes("Pears") && !status().length && !labels().includes("Saved copy"));
    assert.equal(count, 2);
  });
}
