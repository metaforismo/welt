import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { gzipSync } from "node:zlib";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { scaffoldProject } from "../../packages/welt/dist/cli/scaffold.js";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";
const wasmBytes = readFileSync("crates/layout/dist/welt_layout.wasm");
async function mount(t, template, loadData, address = "/", extra = {}) {
  const root = mkdtempSync(resolve(".app-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (typeof template === "string") scaffoldProject({ dir: root, template });
  else {
    mkdirSync(join(root, "app"));
    for (const [name, code] of Object.entries(template)) writeFileSync(join(root, "app", name + ".tsx"), code);
  }
  const outFile = join(root, "node.mjs");
  await bundlePhone({ app: root, outFile, target: "node" });
  if (template === "tabs") {
    const phone = join(root, "phone.js");
    await bundlePhone({ app: root, outFile: phone, minify: true });
    console.log("tabs gzip", gzipSync(readFileSync(phone)).length);
  }
  const start = performance.now();
  const app = await import(outFile);
  assert.equal(typeof app.PhoneApp, "function");
  let router;
  const s = await createSimulatorSession(
    h(app.PhoneApp, { ...app, ...extra, address, loadData, onRouter: (r) => (router = r) }),
    { wasmBytes, reconcilerFactory: Reconciler },
  );
  t.after(() => s.destroy());
  const labels = () => s.describe().elements.map((n) => n.label);
  async function wait(fn) {
    for (let i = 0; i < 250; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail(JSON.stringify({ title: s.describe().title, labels: labels() }));
  }
  return { app, s, labels, wait, router: () => router, start };
}
test("live heading and title removal", async (t) => {
  const { s, wait } = await mount(t, {
    index:
      'import {useState} from "react";export default function Page(){const [n,set]=useState(0);return <div>{n===2?<title>Override</title>:null}<h1>Count {n}</h1><button onClick={()=>set(n+1)}>Add</button></div>}',
  });
  for (const title of ["Count 0", "Count 1", "Override", "Count 3"]) {
    await wait(() => s.describe().title === title);
    s.tap("Add");
  }
});
test("tabs update without losing detail, input or router", async (t) => {
  const { s, wait, router, labels } = await mount(t, {
    _layout:
      'import {Tabs} from "welt";import {useState} from "react";export default function Layout(){const [n,set]=useState(0);return <div><button onClick={()=>set(n+1)}>Change</button><Tabs items={[{id:"home",label:"Home",href:"/"},...n<2?[{id:"items",label:n?"New":"Old",href:"/items",badge:String(n)}]:[],...n?[{id:"extra",label:"Extra",href:"/extra"}]:[]]}/></div>}',

    index: "export default ()=> <p>Welcome</p>",
    items: "export default ()=> <p>List</p>",
    extra: "export default ()=> <p>Extra</p>",
    detail:
      'export default ()=> <welt-scroll style={{height:120}}><div style={{height:500,flexShrink:0}}><input id="edit"/></div></welt-scroll>',
  });
  await wait(() => labels().includes("Welcome"));
  s.tap("tab-items");
  await wait(() => labels().includes("List"));
  const r = router();
  r.navigate("/detail");
  await wait(() => s.describe().elements.some((n) => n.testID === "edit"));
  s.type("kept", "edit");
  const y = () => s.describe().elements.find((n) => n.testID === "edit").frame.y;
  const before = y();
  assert.ok(s.scroll(20).ok);
  const offset = y();
  assert.equal(offset, before - 20);
  const key = r.getState().tabs[1].stack[1].key;
  s.tap("Change");
  await wait(() => router().getState().tabs.length === 3);
  assert.equal(router(), r);
  assert.equal(y(), offset);
  assert.equal(r.getState().tabs[1].stack[1].key, key);
  assert.equal(r.getState().tabs[1].title, "New");
  assert.equal(r.getState().tabs[1].badge, "1");
  assert.ok(s.describe().elements.some((n) => n.value === "kept"));
  s.tap("Change");
  await wait(() => r.getState().tabs.length === 2);
  assert.equal(r.getState().activeTab, 0);
});
test("Back to items pops to tab root and top navigation is a no-op", async (t) => {
  const { s, router, wait, labels } = await mount(
    t,
    "tabs",
    () => ({ items: [{ id: "3", title: "Three" }], title: "Three" }),
    "/items/3",
  );
  await wait(() => labels().includes("Back to items"));
  s.tap("Back to items");
  const r = router();
  const state = r.getState();
  assert.deepEqual(
    state.tabs[1].stack.map((e) => e.pathname),
    ["/items"],
  );
  r.navigate("/items");
  assert.equal(r.getState(), state);
});
