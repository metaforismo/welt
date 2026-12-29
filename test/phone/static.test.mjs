import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { createElement } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";

function project(t, body = 'return defer({label:Promise.resolve("Post "+params.id)})') {
  const root = mkdtempSync(resolve(".static-phone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "app/posts"), { recursive: true });
  const page =
    'import {useLoaderData,defer} from "welt"; export default function Page(){return <p>{useLoaderData()?.label ?? "Missing"}</p>}';
  writeFileSync(join(root, "app/index+static.tsx"), page + ';export function loader(){return {label:"List"}}');
  writeFileSync(join(root, "app/+not-found.tsx"), "export default ()=> <p>Unknown post</p>");
  writeFileSync(
    join(root, "app/posts/[id]+static.tsx"),
    page +
      `;
    export function generateStaticParams(){return [{id:"1"},{id:"2"}]}
    export function loader({params,headers}){if(!params.id) throw Error("secret-loader-code"); ${body}}
  `,
  );
  return root;
}
async function open(t, app, address) {
  const session = await createSimulatorSession(createElement(app.PhoneApp, { ...app, address }), {
    wasmBytes: readFileSync("crates/layout/dist/welt_layout.wasm"),
    reconcilerFactory: Reconciler,
  });
  t.after(() => session.destroy());
  const labels = () => session.describe().elements.map((n) => n.label);
  return async (label) => {
    for (let i = 0; i < 200; i++) {
      if (labels().includes(label)) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail(JSON.stringify(labels()));
  };
}
for (const server of [undefined, "https://app.example"]) {
  test("release static list and deferred post, server " + server, async (t) => {
    const root = project(t),
      outFile = join(root, "phone.mjs");
    writeFileSync(join(root, "welt.config.ts"), "export default " + JSON.stringify({ phone: { server } }));
    await bundlePhone({ app: root, outFile, target: "node", minify: true });
    assert.doesNotMatch(readFileSync(outFile, "utf8"), /secret-loader-code/);
    const app = await import(outFile);
    const gate = Promise.withResolvers();
    const seen = [];
    t.mock.method(globalThis, "fetch", async (url) => {
      seen.push(url);
      if (!url.includes("/posts/")) throw Error("offline");
      await gate.promise;
      return Response.json({ loaderData: { "posts/[id]+static": { label: "New post" } } });
    });
    const list = await open(t, app, "/");
    await list("List");
    const post = await open(t, app, "/posts/1");
    await post("Post 1");
    if (server) {
      gate.resolve();
      await post("New post");
      await list("List");
      assert.equal(seen.length, 2);
    } else {
      await (
        await open(t, app, "/posts/unknown")
      )("Unknown post");
      assert.deepEqual(seen, []);
    }
  });
}
for (const [body, expected] of [
  ['headers.set("set-cookie","a=b");return {}', /\[id\].*cookie/i],
  ['headers.set("cache-control","no-store");return {}', /\[id\].*no-store/i],
  ['return "a".repeat(1048577)', /posts\/1.*posts\/2.*\/(?:\s|$)/s],
]) {
  test("refuse static answer " + body, async (t) => {
    const root = project(t, body);
    const { collectStatic } = await import("../../packages/welt/dist/native/phone-static.js");
    await assert.rejects(collectStatic({ root }), expected);
  });
}
