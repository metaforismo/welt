import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { createRequestHandler, redirect, notFound } from "welt/server";
import { defer } from "welt";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";
import { scaffoldProject } from "../../packages/welt/dist/cli/scaffold.js";
import { nodeRequestToWeb, writeWebResponseToNode } from "../../packages/welt/dist/vite/node-http.js";
const wasmBytes = readFileSync("crates/layout/dist/welt_layout.wasm");
const dataModule = () => import("../../packages/welt/dist/native/phone-data.js");
function project(t) {
  const root = mkdtempSync(resolve(".phone-data-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  scaffoldProject({ dir: root, template: "tabs" });
  return root;
}
async function build(root, server, minify = false) {
  writeFileSync(join(root, "welt.config.ts"), "export default " + JSON.stringify({ phone: { server } }));
  const outFile = join(root, "phone.mjs");
  await bundlePhone({ app: root, outFile, target: "node", minify });
  return import(outFile + "?" + Math.random());
}
async function start(t, pages, modules, address = "/plain") {
  const root = project(t),
    seen = [];
  for (const [id, code] of Object.entries(pages)) {
    const file = join(root, "app", id + ".tsx");
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, code);
  }
  let handle;
  const server = createServer(async (req, res) => {
    seen.push([req.url, req.headers]);
    await writeWebResponseToNode(await handle(nodeRequestToWeb(req, origin)), res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const stop = () => {
    server.close();
    server.closeAllConnections();
  };
  t.after(stop);
  const origin = "http://127.0.0.1:" + server.address().port;
  const app = await build(root, origin);
  handle = createRequestHandler({ tree: app.tree, loadModule: async (id) => modules[id] ?? {}, dev: true });
  let router;
  const s = await createSimulatorSession(h(app.PhoneApp, { ...app, address, onRouter: (r) => (router = r) }), {
    wasmBytes,
    reconcilerFactory: Reconciler,
  });
  t.after(() => s.destroy());
  const labels = () => s.describe().elements.map((n) => n.label);
  async function wait(fn) {
    for (let i = 0; i < 300; i++) {
      if (typeof fn === "string" ? labels().includes(fn) : fn()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail(JSON.stringify({ labels: labels(), requests: seen.map((r) => r[0]) }));
  }
  return { s, wait, labels, seen, stop, app, router: () => router };
}
test("release refuses HTTP and development rejects public HTTP", async (t) => {
  const root = project(t);
  await assert.rejects(build(root, "http://127.0.0.1:8080", true), /https/i);
  await assert.rejects(build(root, "http://example.org"), /https/i);
});
test("tabs and shared layouts use one load per page, no request without loader", async (t) => {
  const { s, wait, seen, router, labels } = await start(
    t,
    {
      "plain+server":
        'import {Link} from "welt";export default ()=> <Link href="/group/show?q=3" prefetch>Open</Link>',
      "group/_layout":
        'import {Slot,useLoaderData} from "welt";export function loader(){};export default function Layout(){return <div><p>{useLoaderData().label}</p><Slot/></div>}',
      "group/show+server":
        'import {useLoaderData} from "welt";export function loader(){};export default function Page(){return <p>{useLoaderData().title}</p>}',
    },
    {
      "group/_layout": { loader: () => ({ label: "Section" }) },
      "group/show+server": { loader: ({ search }) => ({ title: "Result " + search.q }) },
      "items/index+server": { loader: () => ({ items: [{ id: 1, title: "A shoe" }] }) },
    },
  );
  await wait("Open");
  assert.equal(seen.length, 0);
  s.tap("Open");
  await wait("Result 3");
  assert.ok(labels().includes("Section"));
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], "/group/show?q=3&_welt_data=1");
  assert.equal(seen[0][1]["x-welt-app"], "welt");
  assert.equal(seen[0][1]["x-welt-data"], "1");
  router().navigate("/items");
  await wait("A shoe");
});
test("stream, redirects, not found, errors, leaving and unreachable server", async (t) => {
  let finish, late;
  const slow = new Promise((r) => (late = r)),
    delay = new Promise((r) => (finish = r));
  const loader = "export function loader(){};export default ()=> <p>Loaded</p>";
  const { wait, labels, router, seen, stop } = await start(
    t,
    {
      plain: "export default ()=> <p>Here</p>",
      "stream+server":
        'import {useLoaderData} from "welt";import {use,Suspense} from "react";export function loader(){};function Later({value}){return <p>{use(value)}</p>}export default function Page(){return <Suspense fallback={<p>Pending</p>}><Later value={useLoaderData().value}/></Suspense>}',
      "gone+server": loader,
      "bad+server": loader,
      "go+server": loader,
      "slow+server": loader,
      "+not-found": "export default ()=> <p>Missing</p>",
    },
    {
      "stream+server": { loader: () => defer({ value: delay }) },
      "go+server": { loader: () => redirect("/stream") },
      "gone+server": { loader: () => notFound() },
      "bad+server": {
        loader: () => {
          throw Error("broken");
        },
      },
      "slow+server": { loader: () => slow },
    },
  );
  await wait("Here");
  const r = router();
  r.navigate("/go");
  await wait("Pending");
  finish("Later");
  await wait("Later");
  r.navigate("/gone");
  await wait("Missing");
  r.navigate("/bad");
  await wait("Try again");
  r.navigate("/slow");
  await wait(() => seen.some(([url]) => url.startsWith("/slow?")));
  r.back();
  late(redirect("/plain"));
  await wait("Try again");
  stop();
  r.navigate("/stream");
  await wait(() => labels().some((l) => l.includes("The server could not be reached.")));
  assert.ok(labels().includes("Try again"));
});
test("text-only phone responses and invalid protocol", async () => {
  const { createPhoneData } = await dataModule();
  const load = (text, type = "application/x-ndjson", status = 200) =>
    createPhoneData({
      server: "https://example.test",
      fetch: async () => ({ status, headers: { get: () => type }, text: async () => text }),
    }).load("/test");
  const data = await load(
    '{"type":"initial","loaderData":{"id":{"__weltDeferred":"a"}}}\n{"type":"defer","id":"a","ok":true,"value":7}',
  );
  assert.equal(await data.id, 7);
  for (const args of [["{"], ['{"type":"unknown"}'], ["<html>", "text/html"], ["bad", "text/plain", 503]])
    await assert.rejects(
      load(...args),
      (e) => e.message.includes("/test") && e.message.includes(String(args[2] ?? 200)),
    );
});
test("development HTTP ranges and release HTTPS requirement", async (t) => {
  const root = project(t);
  for (const [host, allowed] of [
    ["localhost", true],
    ["127.0.0.1", true],
    ["10.1.2.3", true],
    ["172.15.0.1", false],
    ["172.16.0.1", true],
    ["172.31.0.1", true],
    ["172.32.0.1", false],
    ["192.168.1.2", true],
    ["192.169.1.2", false],
    ["[::1]", true],
    ["machine.local", true],
    ["10.0.0.1.example.com", false],
    ["localhost.example.com", false],
    ["localhost@example.com", false],
  ]) {
    const url = "http://" + host;
    if (allowed) assert.equal((await build(root, url)).phone.server, url);
    else await assert.rejects(build(root, url), /HTTPS/);
    await assert.rejects(build(root, url, true), /HTTPS/);
  }
  assert.equal((await build(root, "https://shop.example", true)).phone.server, "https://shop.example");
});
test("shared root retains its data while another screen loads and restores it on back", async (t) => {
  const gate = Promise.withResolvers();
  const { wait, labels, router, seen } = await start(
    t,
    {
      _layout:
        'import {Slot,useLoaderData} from "welt";export function loader(){};export default function Layout(){return <div><p>{useLoaderData().label}</p><Slot/></div>}',
      "plain+server": "export function loader(){};export default ()=> <p>Start</p>",
      "other+server": "export function loader(){};export default ()=> <p>Next</p>",
    },
    {
      _layout: { loader: ({ url }) => ({ label: "Root " + url.pathname }) },
      "plain+server": { loader: () => 1 },
      "other+server": { loader: () => gate.promise },
    },
  );
  await wait("Start");
  await wait("Root /plain");
  router().navigate("/other");
  await wait(() => seen.length === 2);
  assert.ok(labels().includes("Root /plain"));
  gate.resolve(2);
  await wait("Next");
  await wait("Root /other");
  router().back();
  await wait("Root /plain");
});
test("submit transport encodes repeated fields as text", async () => {
  const { createPhoneData } = await dataModule();
  let sent;
  const client = createPhoneData({
    server: "https://shop.example",
    buildId: "shop",
    fetch: async (url, init) => {
      sent = { url, ...init };
      return Response.json({ actionData: "Saved" });
    },
  });
  const data = new FormData();
  data.append("name", "A & B");
  data.append("name", "C");
  assert.deepEqual(await client.submit("/save", data), { actionData: "Saved" });
  assert.equal(sent.url, "https://shop.example/save");
  assert.equal(sent.body, "name=A+%26+B&name=C");
  assert.equal(sent.method, "POST");
  assert.equal(sent.headers["x-welt-app"], "shop");
  assert.equal(sent.headers["x-welt-action"], "1");
});
test("no data import on a loader-free screen or with injected data", async (t) => {
  const root = project(t);
  writeFileSync(join(root, "app/plain+server.tsx"), "export default ()=> <p>Plain</p>");
  const app = await build(root, "https://shop.example");
  let calls = 0;
  for (const address of ["/plain", "/"]) {
    const s = await createSimulatorSession(
      h(app.PhoneApp, {
        ...app,
        address,
        dataModule: () => {
          calls++;
          throw Error("unexpected import");
        },
        loadData: address === "/" ? () => ({ headline: "Injected" }) : undefined,
      }),
      { wasmBytes, reconcilerFactory: Reconciler },
    );
    t.after(() => s.destroy());
    const label = address === "/plain" ? "Plain" : "Bump home count";
    for (let i = 0; i < 100 && !s.describe().summary.includes(label); i++)
      await new Promise((r) => setTimeout(r, 5));
    assert.ok(s.describe().summary.includes(label));
    assert.equal(calls, 0);
  }
});
const edit =
  'import {Form,useActionData,useNavigation} from "welt";export default function Edit(){const a=useActionData(),n=useNavigation();return <div><Form method="post"><input id="name" name="name"/><button type="submit">Save</button></Form><p>{a?.message}</p><p>{n.state==="submitting"?n.location.pathname+" "+n.formData.get("name"):n.state}</p></div>}';
test("forms validation, duplicate press, refresh list and preserve fields", async (t) => {
  let saved = "Before",
    count = 0;
  const gate = Promise.withResolvers();
  const { s, wait, router, labels } = await start(
    t,
    {
      "plain+server":
        'import {useLoaderData} from "welt";export function loader(){};export default function Page(){return <p>{useLoaderData()}</p>}',
      edit,
    },
    {
      "plain+server": { loader: () => saved },
      edit: {
        action: async ({ fields }) => {
          count++;
          if (!fields.name) return { message: "Required" };
          await gate.promise;
          saved = fields.name;
          return { message: "Saved" };
        },
      },
    },
  );
  await wait("Before");
  router().navigate("/edit");
  await wait("Save");
  s.tap("Save");
  await wait("Required");
  s.type("After", "name");
  s.tap("Save");
  s.tap("Save");
  await wait("/edit After");
  gate.resolve();
  await wait("Saved");
  assert.equal(count, 2);
  assert.ok(s.describe().elements.some((n) => n.value === "After"));
  router().back();
  await wait("After");
});
test("forms GET and useSubmit redirect keep the list under the item", async (t) => {
  const { s, wait, seen, router } = await start(
    t,
    {
      plain:
        'import {Form,useSubmit} from "welt";export default function Page(){const submit=useSubmit();return <div><Form method="get" action="/find"><input name="q" defaultValue="Hi"/><button type="submit">Find</button></Form><button onClick={()=>submit("/make",{name:"Item"})}>Make</button></div>}',
      find: 'import {useSearch} from "welt";export default function Page(){return <p>Query {useSearch().q}</p>}',
      make: "export default ()=>null",
      item: "export default ()=> <p>Created</p>",
    },
    { make: { action: ({ fields }) => (fields.name === "Item" ? redirect("/item") : null) } },
  );
  await wait("Find");
  s.tap("Find");
  await wait("Query Hi");
  assert.equal(seen.length, 0);
  router().back();
  await wait("Make");
  s.tap("Make");
  await wait("Created");
  const state = router().getState();
  assert.deepEqual(
    state.tabs[0].stack.slice(-2).map((e) => e.pathname),
    ["/plain", "/item"],
  );
});
test("forms file refused before network", async (t) => {
  const { s, wait, seen } = await start(
    t,
    {
      plain:
        'import {Form} from "welt";export default ()=> <Form method="post"><input name="file" type="file"/><button type="submit">Send</button></Form>',
      "+error": "export default ({error})=> <p>{error.message}</p>",
    },
    {},
  );
  await wait("Send");
  s.tap("Send");
  await wait("Files cannot be sent from the phone yet.");
  assert.equal(seen.length, 0);
});
test("forms connection lost while submitting leaves fields and retries only on press", async (t) => {
  const gate = Promise.withResolvers();
  const { s, wait, seen, stop } = await start(
    t,
    { plain: edit, "+error": "export default ({error,retry})=> <button onClick={retry}>{error.message}</button>" },
    { plain: { action: () => gate.promise } },
  );
  await wait("Save");
  s.type("Kept", "name");
  s.tap("Save");
  await wait(() => seen.length === 1);
  stop();
  gate.resolve({});
  await wait("The server could not be reached.");
  assert.ok(s.describe().elements.some((n) => n.value === "Kept"));
  assert.equal(seen.length, 1);
  s.tap("The server could not be reached.");
  await wait("The server could not be reached.");
});

test("finger down starts one request, cancellation discards it and tap reuses completion", async t=>{
  let finished=0;
  const {s,wait,seen}=await start(t,{
    "plain+server":'import {Link} from "welt"; export default ()=><Link href="/target">Visit</Link>',
    "target+server":'import {useLoaderData} from "welt"; export function loader(){};export default ()=><p>{useLoaderData().label}</p>',
  },{"target+server":{loader:async()=>{await new Promise(r=>setTimeout(r,80));finished++;return {label:"Loaded"};}}});
  await wait("Visit");
  assert.ok(s.pressIn("Visit"));
  await wait(()=>seen.length===1);
  assert.ok(s.pressCancel("Visit"));
  await wait(()=>finished===1);
  assert.ok(s.pressIn("Visit"));
  await wait(()=>finished===2);
  assert.equal(seen.length,2);
  s.tap("Visit");
  await wait("Loaded");
  assert.equal(seen.length,2);
});
