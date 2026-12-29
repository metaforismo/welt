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
async function mount(t, template, loadData, address = "/") {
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
    // Allow one-side borders, shadow offsets and separate accessibility values.
    assert.ok(gzipSync(readFileSync(phone)).length <= 81_000);
  }
  const start = performance.now();
  const app = await import(outFile);
  assert.equal(typeof app.PhoneApp, "function");
  let router;
  const s = await createSimulatorSession(
    h(app.PhoneApp, { ...app, address, loadData, onRouter: (r) => (router = r) }),
    { wasmBytes, reconcilerFactory: Reconciler },
  );
  t.after(() => s.destroy());
  const labels = () => s.describe().elements.map((n) => n.label);
  async function wait(fn) {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail(JSON.stringify({ title: s.describe().title, labels: labels() }));
  }
  return { s, labels, wait, router: () => router, start };
}
const item = {
  id: "3",
  title: "Canvas shoe",
  status: "open",
  category: "Shop",
  notes: "Notes",
  summary: "Stitched upper",
};
test("tabs unchanged, tab state, detail and sheet", async (t) => {
  const { s, wait, labels, router, start } = await mount(t, "tabs", (route) =>
    route.fullPattern === "/items" ? { items: [item] } : route.fullPattern === "/items/[id]" ? item : undefined,
  );
  await wait(() => labels().includes("Bump home count"));
  console.log("first tabs frame ms", performance.now() - start);
  assert.match(s.describe().title, /^Home/);
  assert.ok(!labels().includes("Home tab"));
  s.tap("Bump home count");
  s.tap("tab-items");
  await wait(() => labels().includes("Canvas shoe"));
  s.tap("Canvas shoe");
  await wait(() => labels().includes("Stitched upper"));
  assert.equal(s.describe().title, "Canvas shoe");
  router().back();
  await wait(() => labels().includes("Canvas shoe"));
  s.tap("tab-profile");
  await wait(() => labels().includes("Update name"));
  s.tap("tab-home");
  await wait(() => labels().includes("Tab state count: 1"));
  s.tap("Settings");
  await wait(() => labels().includes("Opened as a sheet with its own URL."));
  router().dismissSheet();
  await wait(() => !labels().includes("Opened as a sheet with its own URL."));
});
test("full unchanged, list input survives detail and back", async (t) => {
  const { s, wait, labels, router } = await mount(t, "full", () => ({ items: [item], item }));
  await wait(() => labels().includes("Canvas shoe"));
  assert.equal(s.describe().title, "Workshop ledger");
  assert.ok(s.type("retained", "filter-q").ok);
  s.tap("Canvas shoe");
  await wait(() => labels().includes("Save changes"));
  router().back();
  await wait(() => s.describe().elements.some((n) => n.testID === "filter-q" && n.value === "retained"));
});
test("layout state, lazy pages, title, loading, hooks, boundary and not found", async (t) => {
  let finish;
  const pending = new Promise((r) => (finish = r));
  globalThis.pages = 0;
  t.after(() => delete globalThis.pages);
  const { s, wait, labels, router } = await mount(
    t,
    {
      _layout:
        'import {Outlet} from "welt";import {useState} from "react";export default function Layout(){const [n,set]=useState(0);return <div><button onClick={()=>set(n+1)}>Count {n}</button><Outlet/></div>}',
      index:
        'import {Link} from "welt";globalThis.pages++;export default function Page(){return <Link href="/3?q=test">Open</Link>}',
      "[id]":
        'import {useSearch,useRouter,useNavigation,useParams} from "welt";globalThis.pages++;export default function Page(){const router=useRouter();return <div><title>Record</title><p>{useParams().id+useSearch().q+useNavigation().state}</p></div>}',
      "+loading": "export default ()=> <p>Loading now</p>",
      "+error": "export default ()=> <p>Failed page</p>",
      "+not-found": "export default ()=> <p>Missing page</p>",
      bad: 'export default function Bad(){throw Error("broken")}',
    },
    (route) => (route.id === "[id]" ? pending : null),
  );
  await wait(() => labels().includes("Open"));
  assert.equal(globalThis.pages, 1);
  s.tap("Count 0");
  s.tap("Open");
  await wait(() => labels().includes("Loading now"));
  finish({});
  await wait(() => labels().includes("3testidle"));
  assert.equal(globalThis.pages, 2);
  assert.equal(s.describe().title, "Record");
  assert.ok(labels().includes("Count 1"));
  router().navigate("/bad");
  await wait(() => labels().includes("Failed page"));
  router().back();
  await wait(() => labels().includes("3testidle"));
  router().navigate("/no/match");
  await wait(() => labels().includes("Missing page"));
});

test("layout uses the live router and later headings stay in the page", async (t) => {
  const { s, wait, labels } = await mount(t, {
    _layout:
      'import {usePathname,useRouter,Slot} from "welt"; export default function Layout(){const router=useRouter();return <div><button onClick={()=>router.navigate("/next")}>Go {usePathname()}</button><Slot/></div>}',
    index: "export default ()=> <div><h1>First</h1><h1>Second</h1></div>",
    next: "export default ()=> <p>Next screen</p>",
  });
  await wait(() => s.describe().title === "First");
  assert.ok(labels().includes("Second"));
  s.tap("Go /");
  await wait(() => labels().includes("Next screen") && labels().includes("Go /next"));
});
