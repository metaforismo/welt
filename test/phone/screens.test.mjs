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
    for (const [name, code] of Object.entries(template)) {
      mkdirSync(join(root, "app", name, ".."), { recursive: true });
      writeFileSync(join(root, "app", name + ".tsx"), code);
    }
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
const bars = (s) =>
  s
    .describe()
    .elements.filter((n) => n.place === "bar" && n.role === "button")
    .map((n) => n.label);
test("bars: tabs template puts Settings in the bar and leaves out the project name", async (t) => {
  const { s, wait, labels } = await mount(t, "tabs", () => ({}));
  await wait(() => labels().includes("Bump home count"));
  assert.deepEqual(bars(s), ["Settings"]);
  assert.ok(!labels().some((n) => n.includes(".app-test-") && !n.startsWith("Home")));
  s.tap("Settings");
  await wait(() => labels().includes("Opened as a sheet with its own URL."));
});
test("bars: three actions, More, state, content controls and footer toolbar", async (t) => {
  const { s, wait, labels } = await mount(t, {
    _layout:
      'import {Slot,Link} from "welt";import {useState} from "react";export default function Layout(){const [n,set]=useState(0);return <div><header><strong>Brand</strong><input id="filter"/><button onClick={()=>set(n+1)}>Count {n}</button><Link href="/a">A</Link><a href="/a">B</a><Link href="/a">C</Link><Link href="/a">D</Link></header><nav data-phone="content"><button>Keep</button></nav><p data-phone="hidden">Omit</p><Slot/><footer><a href="/a">Tail</a></footer></div>}',
    index: "export default ()=> <p>Body</p>",
    a: "export default ()=> <p>Destination</p>",
  });
  await wait(() => labels().includes("Body"));
  assert.deepEqual(bars(s), ["Count 0", "A", "B", "More"]);
  assert.ok(labels().includes("Keep"));
  assert.ok(!labels().includes("Brand") && !labels().includes("Omit"));
  assert.ok(s.describe().elements.some((n) => n.kind === "Toolbar"));
  assert.ok(s.type("test", "filter").ok);
  s.tap("Count 0");
  await wait(() => bars(s).includes("Count 1"));
  s.tap("More");
  s.tap("D");
  await wait(() => labels().includes("Destination"));
});
for (const native of [true, false])
  test("bars: tab footer remains and native layout is untouched " + native, async (t) => {
    const { s, wait, labels } = await mount(t, {
      [native ? "_layout.native" : "_layout"]:
        'import {Tabs} from "welt";export default ()=> <div><nav><button>Top</button></nav><Tabs items={[{id:"home",href:"/",label:"Home"}]}/><footer><button>Bottom</button></footer></div>',
      index: "export default ()=> <p>Body</p>",
    });
    await wait(() => labels().includes("Body"));
    assert.deepEqual(bars(s), native ? [] : ["Top"]);
    assert.ok(labels().includes("Bottom") && labels().includes("Top"));
    assert.ok(!s.describe().elements.some((n) => n.kind === "Toolbar"));
  });
import { ProtocolState } from "../../packages/protocol/dist/index.js";
import { mountNativeApp } from "welt/native";
test("nested bars combine once and disappear on back", async (t) => {
  const { s, wait, labels, router } = await mount(t, {
    _layout:
      'import {Slot,Link} from "welt";export default ()=> <div><header><Link href="/items/3">Go</Link><Link href="/">Home</Link><Link href="/">Help</Link></header><Slot/></div>',
    index: "export default ()=> <p>Start</p>",
    "items/_layout":
      'import {Slot} from "welt";import {useState} from "react";export default function Layout(){const [n,set]=useState(0);return <div><header><button onClick={()=>set(n+1)}>Nested</button></header><Slot/><p>Clicks {n}</p></div>}',
    "items/[id]": "export default ()=> <p>Detail</p>",
  });
  await wait(() => labels().includes("Start"));
  s.tap("Go");
  await wait(() => labels().includes("Detail"));
  assert.deepEqual(bars(s), ["Go", "Home", "Help", "More"]);
  s.tap("More");
  s.tap("Nested");
  await wait(() => labels().includes("Clicks 1"));
  router().back();
  await wait(() => labels().includes("Start"));
  assert.deepEqual(bars(s), ["Go", "Home", "Help"]);
});
test("nested bars wire and native folder exemption", async (t) => {
  const { app, wait, labels } = await mount(
    t,
    {
      _layout:
        'import {Slot,Icon,Link} from "welt";export default ()=> <div><header><Link href="/settings" disabled><Icon name="gearshape"/>Settings</Link></header><Slot/></div>',
      "items/_layout.native":
        'import {Slot} from "welt";export default ()=> <div><header><button>Keep</button></header><Slot/></div>',
      "items/[id]": "export default ()=> <p>Detail</p>",
    },
    undefined,
    "/items/3",
  );
  await wait(() => labels().includes("Keep"));
  const state = new ProtocolState();
  const host = mountNativeApp(
    h(app.PhoneApp, { ...app, address: "/items/3" }),
    {
      commit(bytes) {
        const r = state.applyBuffer(bytes);
        return r.ok ? null : r.error;
      },
    },
    Reconciler,
  );
  t.after(() => host.unmount());
  const items = () => [...state.nodes.values()].find((n) => n.props.barItems)?.props.barItems;
  await wait(items);
  assert.equal(
    items(),
    '[{"id":"_layout:s1","title":"Settings","icon":"gearshape","disabled":true,"side":"trailing"}]',
  );
});
import { redirect, notFound } from "../../packages/welt/dist/server/responses.js";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
test("waiting: delayed loading, minimum display, previous screen and one prefetch", async (t) => {
  let finish,
    calls = 0;
  const { s, wait, labels, app } = await mount(
    t,
    {
      index:
        'import {useNavigation,Link} from "welt";export default function Page(){globalThis.lastNav=useNavigation();return <Link prefetch href="/slow">Go</Link>}',
      slow: "export default ()=> <p>Done</p>",
      "+loading": "export default ()=> <p>Wait</p>",
    },
    (r) => {
      if (r.id === "slow") {
        calls++;
        return new Promise((f) => (finish = f));
      }
    },
  );
  t.after(() => delete globalThis.lastNav);
  await wait(() => labels().includes("Go"));
  const load = app.modules.slow;
  let imports = 0;
  app.modules.slow = () => {
    imports++;
    return load();
  };
  s.tap("Go");
  assert.equal(imports, 1);
  await pause(60);
  assert.ok(!labels().includes("Wait"));
  assert.equal(globalThis.lastNav.location.pathname, "/slow");
  assert.equal(globalThis.lastNav.state, "loading");
  await wait(() => labels().includes("Wait"));
  finish();
  await pause(180);
  assert.ok(labels().includes("Wait"));
  await wait(() => labels().includes("Done"));
  assert.equal(calls, 1);
  assert.equal(imports, 1);
});
test("waiting: error retry reloads data and module", async (t) => {
  let count = 0;
  const { app, s, labels, wait } = await mount(
    t,
    {
      index: "export default ()=> <p>Recovered</p>",
      "+error": "export default ({error,retry})=> <button onClick={retry}>{error.message}</button>",
    },
    () => {
      if (!count++) throw Error("Retry me");
    },
  );
  await wait(() => labels().includes("Retry me"));
  const load = app.modules.index;
  let imports = 0;
  app.modules.index = () => {
    imports++;
    return load();
  };
  s.tap("Retry me");
  await wait(() => labels().includes("Recovered"));
  assert.equal(imports, 1);
  assert.equal(count, 2);
});
test("waiting: root layout error has file and line", async (t) => {
  const { wait, labels } = await mount(t, {
    _layout: 'export default function Layout(){throw Error("root fault")}',
    index: "export default ()=>null",
  });
  await wait(() => labels().includes("root fault app/_layout.tsx"));
  assert.doesNotMatch(labels().find((label) => label.startsWith("root fault")), /:\d+/);
});
test("waiting: stale promise cannot redirect after leaving", async (t) => {
  let fail, finish;
  const { router, wait, labels } = await mount(
    t,
    {
      index: "export default ()=> <p>Home</p>",
      slow: "export default ()=>null",
      fast: "export default ()=> <p>Fast</p>",
    },
    (r) =>
      r.id === "slow"
        ? new Promise((_, f) => (fail = f))
        : r.id === "fast"
          ? new Promise((f) => (finish = f))
          : null,
  );
  await wait(() => labels().includes("Home"));
  router().navigate("/slow");
  await wait(() => fail);
  router().navigate("/fast");
  await wait(() => finish);
  finish();
  await wait(() => labels().includes("Fast"));
  fail(redirect("/"));
  await pause(25);
  assert.ok(labels().includes("Fast"));
});
test("waiting: missing address and bounded redirects", async (t) => {
  const { router, wait, labels } = await mount(
    t,
    {
      index: "export default ()=> <p>Start</p>",
      "[id]": "export default ()=> <p>Reached</p>",
      "+not-found": "export default ({address})=> <p>Missing {address}</p>",
      "+error": "export default ({error})=> <p>{error.message}</p>",
    },
    (r) => {
      if (r.kind === "not-found") return;
    },
    "/",
  );
  await wait(() => labels().includes("Start"));
  router().navigate("/no/page");
  await wait(() => labels().includes("Missing /no/page"));
});
test("waiting: sentinels, replace, external rejection and loop", async (t) => {
  const { router, wait, labels } = await mount(
    t,
    {
      index: "export default ()=> <p>Start</p>",
      "[id]": "export default ()=> <p>Reached</p>",
      "+not-found": "export default ({address})=> <p>Missing {address}</p>",
      "+error": "export default ({error})=> <p>{error.message}</p>",
    },
    (r, { id }) => {
      if (id === "gone") throw notFound();
      if (id === "from") throw redirect("/to");
      if (id === "out") throw redirect("https://example.org");
      if (id?.startsWith("loop")) throw redirect("/loop" + (+id.slice(4) + 1));
    },
  );
  await wait(() => labels().includes("Start"));
  const r = router();
  r.navigate("/gone");
  await wait(() => labels().includes("Missing /gone"));
  r.navigate("/from");
  await wait(() => labels().includes("Reached"));
  assert.deepEqual(
    r.getState().stack.map((e) => e.pathname),
    ["/", "/gone", "/to"],
  );
  r.navigate("/out");
  await wait(() => labels().some((l) => l.includes("https://example.org")));
  r.navigate("/loop0");
  await wait(() => labels().some((l) => l.includes("/loop0") && l.includes("/loop6")));
  assert.equal(r.getState().stack.at(-1).pathname, "/loop5");
});
test("waiting: nested layout mounts once per screen", async (t) => {
  globalThis.mounts = 0;
  t.after(() => delete globalThis.mounts);
  const { router, wait, labels } = await mount(
    t,
    {
      "items/_layout":
        'import {Slot} from "welt";import {useState} from "react";export default function Layout(){const [n]=useState(()=>++globalThis.mounts);return <div><p>Instance {n}</p><Slot/></div>}',
      "items/[id]": "export default ()=> <p>Body</p>",
    },
    undefined,
    "/items/1",
  );
  await wait(() => labels().includes("Instance 1"));
  router().navigate("/items/2");
  await wait(() => labels().includes("Instance 2"));
  router().back();
  await wait(() => labels().includes("Instance 1"));
  assert.equal(globalThis.mounts, 2);
});
test("waiting: production hides raw errors", async (t) => {
  const old = process.env.NODE_ENV;
  t.after(() => {
    if (old === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = old;
  });
  process.env.NODE_ENV = "production";
  const { labels, wait } = await mount(t, { index: "export default ()=>null" }, () => {
    throw Error("private");
  });
  await wait(() => labels().includes("Try again"));
  assert.ok(labels().includes("This screen could not be opened."));
  assert.ok(!labels().includes("private"));
});
import * as phone from "../../packages/welt/dist/native/phone-router.js";
import { execFileSync } from "node:child_process";
const links = { scheme: "myapp", domains: ["shop.example"] };
test("outside: addresses and invalid input", (t) => {
  const open = (url) => phone.openAddress(url, links);
  assert.equal(open("myapp://items/3?x=1"), "/items/3?x=1");
  assert.equal(open("myapp:///items/3"), "/items/3");
  assert.equal(open("https://shop.example/items/3#part"), "/items/3#part");
  const warnings = t.mock.method(console, "warn", () => {});
  const bad = [
    "https://other.example/x",
    "other://items",
    "javascript:alert(1)",
    "https://user@shop.example/",
    "https://shop.example:443",
    "myapp://items:90",
    "myapp://items/../x",
    "myapp://items/%2e%2e",
    "myapp://x/%ff",
    "myapp://x/" + "a".repeat(2048),
    "myapp:////evil",
    null,
    {},
  ];
  for (const value of bad) assert.equal(open(value), null);
  assert.equal(warnings.mock.callCount(), bad.length);
  for (let i = 0; i < 300; i++)
    assert.doesNotThrow(() =>
      open(String.fromCharCode(...Array.from({ length: i }, () => Math.random() * 65536))),
    );
});
test("outside: cold, warm after sheet and web only", async (t) => {
  const external = [];
  const { wait, labels, router, app } = await mount(
    t,
    {
      _layout:
        'import {Tabs} from "welt";export default ()=> <Tabs items={[{id:"home",label:"Home",href:"/"},{id:"items",label:"Items",href:"/items"}]}/>',
      index: "export default ()=> <p>Home page</p>",
      items: "export default ()=> <p>List</p>",
      "items/[id]": 'import {useParams} from "welt";export default ()=> <p>Item {useParams().id}</p>',
      "browser.web": "export default ()=> null",
    },
    undefined,
    "myapp://items/3",
    { ...links, onExternal: (url) => external.push(url) },
  );
  await wait(() => labels().includes("Item 3"));
  const r = router();
  r.navigate("/", { presentation: "sheet" });
  assert.equal(r.getState().sheets.length, 1);
  r.onOpen("https://shop.example/items/4");
  await wait(() => labels().includes("Item 4"));
  assert.equal(r.getState().sheets.length, 0);
  assert.deepEqual(
    r.getState().tabs[1].stack.map((e) => e.pathname),
    ["/items", "/items/4"],
  );
  const state = r.getState();
  assert.ok(app.webOnly.includes("/browser"));
  r.onOpen("myapp://browser?q=1");
  r.navigate("/browser");
  assert.deepEqual(external, ["https://shop.example/browser?q=1", "https://shop.example/browser"]);
  assert.equal(r.getState(), state);
});
test("outside: check prints web only lines or exactly one JSON document", (t) => {
  const root = mkdtempSync(resolve(".app-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "app"));
  for (const name of ["index", "browser.web", "print.web"])
    writeFileSync(join(root, "app", name + ".tsx"), "export default ()=>null");
  const check = (...args) =>
    execFileSync(process.execPath, [resolve("packages/welt/dist/cli/bin.js"), "check", "--no-types", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const result = JSON.parse(check("--json"));
  assert.ok(result.ok);
  assert.deepEqual(result.webOnly, ["/browser", "/print"]);
  assert.deepEqual(check().trim().split("\n").slice(-2), ["Web only: /browser", "Web only: /print"]);
});
test("outside: dynamic web-only page preserves the current stack", async (t) => {
  const external = [];
  const { wait, labels, router } = await mount(
    t,
    { index: "export default ()=> <p>Start</p>", "posts/[id].web": "export default ()=> null" },
    undefined,
    "/",
    { ...links, onExternal: (url) => external.push(url) },
  );
  await wait(() => labels().includes("Start"));
  const r = router(),
    state = r.getState();
  r.navigate("/posts/3?q=test");
  assert.deepEqual(external, ["https://shop.example/posts/3?q=test"]);
  assert.equal(r.getState(), state);
});

test("missing page receives its search", async (t) => {
  const { wait, labels } = await mount(t, {
    index: "export default ()=>null",
    "+not-found": "export default ({address})=> <p>{address}</p>",
  }, undefined, "/missing?q=a%26b&page=3");
  await wait(() => labels().includes("/missing?q=a%26b&page=3"));
});

for (const nativeRoot of [true, false]) {
  test("mixed layouts with native root " + nativeRoot, async (t) => {
    const { wait, labels, s } = await mount(t, {
      [nativeRoot ? "_layout.native" : "_layout"]:
        'import {Slot} from "welt";export default ()=> <div><nav><button>Outer</button></nav><Slot/></div>',
      [nativeRoot ? "items/_layout" : "items/_layout.native"]:
        'import {Slot} from "welt";export default ()=> <div><nav><button>Inner</button></nav><Slot/></div>',
      "items/[id]": "export default ()=> <p>Page</p>",
    }, undefined, "/items/3");
    await wait(() => labels().includes("Page"));
    assert.deepEqual(bars(s), [nativeRoot ? "Inner" : "Outer"]);
    assert.ok(labels().includes(nativeRoot ? "Outer" : "Inner"));
  });
}
