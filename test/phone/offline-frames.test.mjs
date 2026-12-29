import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession } from "welt/native";
import { compileFromFiles } from "../../packages/welt/dist/router/core/tree.js";
import { PhoneApp, Slot, useOffline, useLoaderData } from "../../packages/welt/dist/native/phone-app.js";
import { createPhoneData } from "../../packages/welt/dist/native/phone-data.js";

const tree = compileFromFiles(
  ["_layout", "index+static", "about"].map((name) => ({
    relativePath: name + ".tsx",
    file: "app/" + name + ".tsx",
  })),
  { rootDir: "app", defaultMode: "static" },
);
function custom() {
  const { offline, savedAt } = useOffline();
  return savedAt && h("p", null, offline ? "My copy" : "My update failed");
}
async function mount(t, mode, fetch) {
  const frames = [];
  const session = await createSimulatorSession(null, {
    wasmBytes: readFileSync("crates/layout/dist/welt_layout.wasm"),
    reconcilerFactory: (host) =>
      Reconciler({
        ...host,
        resetAfterCommit(container) {
          host.resetAfterCommit(container);
          if (container.rootChildren.length) frames.push(session.describe().elements.map((n) => n.label));
        },
      }),
  });
  t.after(() => session.destroy());
  let router;
  const modules = {
    _layout: async () => ({ default: () => h(Slot, { before: mode === "layout" && custom() }) }),
    "index+static": async () => ({
      default: () => h("section", null, mode === "page" && custom(), h("p", null, useLoaderData())),
    }),
    about: async () => ({ default: () => h("p", null, "About") }),
  };
  const client = createPhoneData({
    server: "https://app.example",
    staticAnswers: { "/": async () => ({ "index+static": "Apples" }) },
    fetch,
  });
  session.update(
    h(PhoneApp, {
      tree,
      modules,
      phone: { server: "https://app.example" },
      address: "/",
      loaderIds: ["index+static"],
      dataModule: async () => ({ createPhoneData: () => client }),
      onRouter: (r) => (router = r),
    }),
  );
  async function wait(fn) {
    for (let i = 0; i < 200; i++) {
      if (fn(frames.at(-1) ?? [])) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail(JSON.stringify(frames));
  }
  return { frames, wait, session, client, router: () => router };
}
const offline = (labels) => labels.some((text) => text?.startsWith("Offline. Last updated "));
for (const mode of ["default", "page", "layout"]) {
  test("every host commit with " + mode + " notice", async (t) => {
    const { frames, wait } = await mount(t, mode, async () => {
      throw Error("refused");
    });
    await wait(
      (labels) => labels.includes("Apples") && (mode === "default" ? offline(labels) : labels.includes("My copy")),
    );
    assert.equal(frames.some(offline), mode === "default", JSON.stringify(frames));
    for (const frame of frames) if (offline(frame)) assert.ok(frame.includes("Apples"));
  });
}

for (const [name, reply] of [
  [
    "refused",
    () => {
      throw Error("refused");
    },
  ],
  ["500", () => Response.json({ error: { message: "The server could not be reached." } }, { status: 500 })],
  ["invalid JSON", () => new Response("{", { headers: { "content-type": "application/json" } })],
  [
    "short stream",
    () =>
      new Response('{"type":"initial","loaderData":{"v":{"__weltDeferred":"x"}}}\n{"type":"defer"', {
        headers: { "content-type": "application/x-ndjson" },
      }),
  ],
]) {
  test("refresh " + name, async (t) => {
    let calls = 0,
      notify;
    globalThis.__weltDeviceSubscribe = (service, event, cb) => {
      if (service === "network") notify = cb;
      return 1;
    };
    globalThis.__weltDeviceUnsubscribe = () => {};
    t.after(() => {
      delete globalThis.__weltDeviceSubscribe;
      delete globalThis.__weltDeviceUnsubscribe;
    });
    const { wait, session, router } = await mount(t, "default", async () =>
      ++calls === 1 ? reply() : Response.json({ loaderData: { "index+static": "Pears" } }),
    );
    await wait((labels) => labels.some((text) => text?.includes("Last updated")));
    const status = session.describe().elements.find((n) => n.role === "status");
    assert.ok(status.label.startsWith(name === "refused" ? "Offline." : "Could not update."), status.label);
    if (name === "500" && process.env.WELT_FAILURE_SHOTS) {
      for (const appearance of ["light", "dark"])
        for (const dynamicType of ["large", "accessibility5"]) {
          session.setHardware({ appearance, dynamicType });
          writeFileSync(
            process.env.WELT_FAILURE_SHOTS + "/" + appearance + "-" + dynamicType + ".png",
            session.picture(1),
          );
        }
    }
    if (name === "refused") {
      await wait(() => !!notify);
      notify('{"connected":true}');
    } else {
      assert.equal(notify, undefined);
      router().navigate("/about");
      await wait((labels) => labels.includes("About"));
      router().back();
    }
    await wait((labels) => labels.includes("Pears"));
    assert.equal(calls, 2);
  });
  test("hook on " + name, async (t) => {
    const { wait } = await mount(t, "page", async () => reply());
    await wait((labels) => labels.includes(name === "refused" ? "My copy" : "My update failed"));
  });
}
