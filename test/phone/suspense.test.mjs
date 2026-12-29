import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  Activity,
  Suspense,
  createElement as h,
  createRef,
  startTransition,
  use,
  useLayoutEffect,
  useState,
} from "react";
import Reconciler from "react-reconciler";
import { createSimulatorSession, mountNativeApp } from "welt/native";
import { ProtocolState } from "../../packages/protocol/dist/index.js";
const wasmBytes = readFileSync("crates/layout/dist/welt_layout.wasm");
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
async function screen(t, page) {
  const s = await createSimulatorSession(page, { wasmBytes, reconcilerFactory: Reconciler });
  t.after(() => s.destroy());
  const labels = () => s.describe().elements.map((n) => n.label);
  async function wait(label) {
    for (let i = 0; i < 200; i++) {
      if (labels().includes(label)) return;
      await tick(10);
    }
    assert.fail("Missing " + label + " in " + JSON.stringify(labels()));
  }
  return { s, labels, wait };
}
const boundary = (child, label = "Wait") => h(Suspense, { fallback: h("p", null, label) }, child);
function Read({ value }) {
  return h("p", null, typeof value === "string" ? value : use(value));
}
test("a. initial wait resolves", async (t) => {
  const gate = Promise.withResolvers();
  const { labels, wait } = await screen(t, boundary(h(Read, { value: gate.promise })));
  assert.ok(labels().includes("Wait"));
  gate.resolve("Resolved");
  await wait("Resolved");
  assert.ok(!labels().includes("Wait"));
});
for (const transition of [false, true])
  test(
    transition ? "c. transition keeps old screen" : "b. fallback hides old screen and preserves input",
    async (t) => {
      const field = createRef(),
        gate = Promise.withResolvers();
      let change;
      function Page() {
        const [value, set] = useState("Old");
        change = () => set(gate.promise);
        return boundary(h("div", null, h(Read, { value }), h("input", { ref: field, id: "field" })));
      }
      const { s, labels, wait } = await screen(t, h(Page));
      const { slot, gen } = field.current.handle;
      assert.ok(s.type("kept", "field").ok);
      if (transition) {
        startTransition(change);
        await tick(350);
        assert.ok(labels().includes("Old"));
        assert.ok(!labels().includes("Wait"));
      } else {
        change();
        await wait("Wait");
        assert.ok(!labels().includes("Old"));
        assert.ok(!s.tap("field").ok);
      }
      gate.resolve("New");
      await wait("New");
      assert.deepEqual(field.current.handle, { slot, gen });
      assert.equal(s.describe().elements.find((n) => n.testID === "field").value, "kept");
    },
  );
const activity = (hidden, child) => h(Activity, { mode: hidden ? "hidden" : "visible" }, child);
test("d. Activity reattaches effects and keeps state", async (t) => {
  let mounts = 0;
  function Count() {
    const [n, set] = useState(0);
    useLayoutEffect(() => {
      mounts++;
    }, []);
    return h("button", { onClick: () => set(n + 1) }, "Count " + n);
  }
  const { s, labels, wait } = await screen(t, activity(false, h(Count)));
  s.tap("Count 0");
  await wait("Count 1");
  s.update(activity(true, h(Count)));
  assert.ok(!labels().includes("Count 1"));
  s.update(activity(false, h(Count)));
  await wait("Count 1");
  assert.equal(mounts, 2);
});
test("e. hidden style and inline text updates stay hidden", async (t) => {
  const page = (hide, text) =>
    h(
      "div",
      null,
      activity(hide, h("p", { style: { display: "flex", width: text.length * 10 } }, text)),
      h("p", null, h("strong", null, "Start"), " ", activity(hide, text), " End"),
    );
  const { s, labels, wait } = await screen(t, page(false, "old"));
  await wait("Start old End");
  s.update(page(true, "old"));
  s.update(page(true, "changed"));
  await tick(100);
  assert.ok(labels().includes("Start  End"));
  assert.ok(!labels().some((l) => l.includes("changed")));
  s.update(page(false, "changed"));
  await wait("Start changed End");
  await wait("changed");
});
test("f. nested boundaries resolve inside first", async (t) => {
  const inner = Promise.withResolvers(),
    outer = Promise.withResolvers();
  const { labels, wait } = await screen(
    t,
    boundary(
      h("div", null, boundary(h(Read, { value: inner.promise }), "Inner"), h(Read, { value: outer.promise })),
      "Outer",
    ),
  );
  await wait("Outer");
  inner.resolve("First");
  await tick(30);
  assert.ok(!labels().includes("First"));
  outer.resolve("Last");
  await wait("Last");
  await wait("First");
  assert.ok(!labels().includes("Inner"));
});
test("g. wire restores flex and class styles", (t) => {
  const state = new ProtocolState();
  const page = (hidden) => activity(hidden, h("div", { id: "flex", style: { display: "flex", padding: 7 } }));
  const pair = (hidden) =>
    h("div", null, page(hidden), activity(hidden, h("p", { id: "class", className: "note" }, "Note")));
  const app = mountNativeApp(
    pair(false),
    {
      commit(bytes) {
        const r = state.applyBuffer(bytes);
        return r.ok ? null : r.error;
      },
    },
    Reconciler,
  );
  t.after(() => app.unmount());
  const styles = () => [...state.nodes.values()].filter((n) => n.props.testID).map((n) => [...n.inlineStyles]);
  const before = styles();
  assert.equal(before.length, 2);
  app.update(pair(true));
  assert.ok(styles().length === 2 && styles().every((records) => new Map(records).get(1)?.value === 2));
  app.update(pair(false));
  assert.deepEqual(styles(), before);
});
test("h. display none hides labels, frames and tap targets", async (t) => {
  const page = (display) =>
    h("div", { style: { display } }, h("p", null, "Hidden content"), h("input", { "aria-label": "Hidden input" }));
  const { s, labels } = await screen(t, page("none"));
  assert.deepEqual(labels(), []);
  assert.ok(!s.describe().summary.includes("Hidden"));
  assert.ok(!s.tap("Hidden content").ok);
  assert.ok(!s.tap("Hidden input").ok);
  s.update(page("flex"));
  for (const label of ["Hidden content", "Hidden input"]) {
    const { frame } = s.describe().elements.find((e) => e.label === label);
    assert.ok(frame.width > 0 && frame.height > 0);
  }
  s.update(h("p", { style: { display: "none" } }, "Raw"));
  assert.deepEqual(labels(), []);
  assert.ok(!s.tap("Raw").ok);
  s.update(h("p", null, "Visible", h("a", { href: "/x", style: { display: "none" } }, "Secret")));
  assert.deepEqual(labels(), ["Visible"]);
  assert.ok(!s.tap("Secret").ok);
});
