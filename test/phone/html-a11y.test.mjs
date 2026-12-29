import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mountNativeApp, createSimulatorSession } from "welt/native";
import { ProtocolState } from "../../packages/protocol/dist/index.js";
function mount(t, page) {
  const state = new ProtocolState(),
    bytes = [];
  const app = mountNativeApp(
    page,
    {
      commit(buffer) {
        bytes.push(buffer);
        const result = state.applyBuffer(buffer);
        return result.ok ? null : result.error;
      },
    },
    Reconciler,
  );
  t.after(() => app.unmount());
  const get = (id) => [...state.nodes.values()].find((n) => n.props.testID === id);
  const send = (id, event = "press", data = {}) =>
    app.dispatchEvent(get(id).slot, get(id).gen, event, JSON.stringify(data));
  return { app, get, send, state, bytes };
}
async function screen(t, page) {
  const wasmBytes = readFileSync(new URL("../../crates/layout/dist/welt_layout.wasm", import.meta.url));
  const s = await createSimulatorSession(page, { wasmBytes, reconcilerFactory: Reconciler });
  t.after(() => s.destroy());
  return s;
}
const box = (props, ...content) => h("div", { id: "node", ...props }, ...content);
for (const role of "button link heading img checkbox switch radio tab tablist list listitem table row cell alert status progressbar slider search dialog".split(
  " ",
))
  test("role " + role, (t) => {
    const { get } = mount(t, box({ role, "aria-level": 3 }));
    assert.equal(
      get("node").props.accessibilityRole,
      role === "img" ? "image" : role === "heading" ? "header" : role,
    );
    if (role === "heading") assert.equal(get("node").props.accessibilityLevel, 3);
  });
for (const role of ["presentation", "none"])
  test(role + " preserves children", (t) => {
    const { get } = mount(t, box({ role }, h("button", { id: "b" }, "Click")));
    assert.equal(get("node").props.accessible, false);
    assert.equal(get("b").parentSlot, get("node").slot);
  });
test("unsupported role warns once", (t) => {
  const log = t.mock.method(console, "warn", () => {});
  mount(t, box({ role: "alien" }, box({ role: "alien" })));
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments.join(" "), /html-a11y.test.mjs:\d+.*alien/);
});
for (const [attr, value, key, expected = value] of [
  ["aria-label", "Name", "accessibilityLabel"],
  ["aria-hidden", "true", "accessibilityHidden", true],
  ["aria-expanded", "false", "accessibilityExpanded", false],
  ["aria-selected", true, "selected"],
  ["aria-checked", "mixed", "accessibilityChecked"],
  ["aria-checked", "false", "accessibilityChecked", false],
  ["aria-checked", true, "accessibilityChecked"],
  ["aria-pressed", true, "accessibilityPressed"],
  ["aria-disabled", "true", "disabled", true],
  ["aria-current", "page", "selected", true],
  ["aria-valuenow", 4, "accessibilityValueNow", 4],
  ["aria-valuemin", 1, "accessibilityValueMin"],
  ["aria-valuemax", 7, "accessibilityValueMax"],
  ["aria-valuetext", "Four", "accessibilityValue"],
  ["aria-live", "polite", "accessibilityLiveRegion"],
  ["aria-live", "assertive", "accessibilityLiveRegion"],
  ["aria-modal", true, "accessibilityViewIsModal"],
  ["aria-required", "true", "accessibilityRequired", true],
  ["aria-invalid", "grammar", "accessibilityInvalid", true],
  ["title", "Help", "accessibilityHint"],
  ["lang", "it-IT", "accessibilityLanguage"],
  ["tabIndex", -1, "accessible", false],
])
  test(attr + " " + value, (t) => {
    const { get } = mount(t, box({ [attr]: value }));
    assert.equal(get("node").props[key], expected);
  });
test("tabIndex -1 keeps controls", (t) => {
  assert.notEqual(mount(t, h("button", { id: "b", tabIndex: -1 }, "Tap")).get("b").props.accessible, false);
});
test("aria-labelledby joins ids and follows edits, aria-describedby overrides title", (t) => {
  const page = (name, refs) =>
    box(
      { "aria-label": "Default", title: "Fallback", ...refs },
      h("p", { id: "last" }, "Day"),
      h("span", { id: "first" }, name),
      h("p", { id: "help" }, "Tip"),
    );
  const refs = { "aria-labelledby": "first last", "aria-describedby": "help" };
  const { get, app } = mount(t, page("Good", refs));
  assert.equal(get("node").props.accessibilityLabel, "Good Day");
  assert.equal(get("node").props.accessibilityHint, "Tip");
  app.update(page("New", refs));
  assert.equal(get("node").props.accessibilityLabel, "New Day");
  app.update(page("", {}));
  assert.equal(get("node").props.accessibilityLabel, "Default");
  assert.equal(get("node").props.accessibilityHint, "Fallback");
});
test("inert hides branch and stops taps and edits", (t) => {
  let calls = 0;
  const { send, get } = mount(
    t,
    box(
      { inert: true },
      h("button", { id: "b", onClick: () => calls++ }, "B"),
      h("input", { id: "i", onChange: () => calls++ }),
    ),
  );
  send("b");
  send("i", "change", { value: "A" });
  assert.equal(calls, 0);
  assert.equal(get("node").props.accessibilityHidden, true);
});
test("hidden removes branch", async (t) => {
  const s = await screen(t, box({ hidden: true }, h("button", null, "B")));
  assert.deepEqual(s.describe().elements, []);
});
test("dir rtl mirrors rows and markers but keeps physical padding and alignment", async (t) => {
  const page = (dir) =>
    box(
      { dir },
      h(
        "div",
        { style: { flexDirection: "row", paddingLeft: 17, paddingRight: 5, width: 200 } },
        h("div", { id: "one", style: { width: 40, height: 20 } }),
        h("div", { id: "two", style: { width: 20, height: 20 } }),
      ),
      h("ul", null, h("li", null, "Item")),
      h("p", { id: "align", style: { textAlign: "left" } }, "Text"),
    );
  const s = await screen(t, page("ltr"));
  const x = (id) => s.describe().elements.find((n) => n.testID === id || n.label === id).frame.x;
  assert.equal(x("one"), 17);
  assert.equal(x("•"), 0);
  s.update(page("rtl"));
  assert.equal(x("one"), 393 - 5 - 40);
  assert.ok(x("one") > x("two"));
  assert.equal(x("•"), 393 - 24);
  const { get } = mount(t, page("rtl"));
  assert.equal(get("align").inlineStyles.get(57).value, 3);
});
test("no attributes identical bytes", (t) => {
  const { bytes } = mount(t, h("section", null, h("p", null, "Plain")));
  assert.equal(
    createHash("sha256").update(bytes[0]).digest("hex"),
    "e9f3350ecadc41f82dc6d1b59dc87caff5bf64570bc4c1043a4bbc443aa70d7f",
  );
});
test("referenced text keeps precedence when fallback changes", (t) => {
  const page = (title) =>
    box(
      { title, "aria-label": title, "aria-labelledby": "a", "aria-describedby": "a" },
      h("p", { id: "a" }, "Fixed"),
    );
  const { app, get } = mount(t, page("A"));
  app.update(page("B"));
  assert.equal(get("node").props.accessibilityHint, "Fixed");
  assert.equal(get("node").props.accessibilityLabel, "Fixed");
});

for (const [name, left, right] of [
  ["paddingInline", 26, 24], ["marginInline", 22, 20], ["insetInline", 34, 32],
]) for (const edge of ["Start", "End"]) test(name + edge, t => {
  const page = dir => box({ dir, style: { [name + edge]: 11 } });
  const { get, app } = mount(t, page("ltr"));
  assert.equal(get("node").inlineStyles.get(edge === "Start" ? left : right).value, 11);
  app.update(page("rtl"));
  assert.equal(get("node").inlineStyles.get(edge === "Start" ? right : left).value, 11);
});
for (const align of ["start", "end"]) test("textAlign " + align, t => {
  const page = dir => h("p", { id: "p", dir, style: { textAlign: align } }, "A");
  const { get, app } = mount(t, page("ltr"));
  assert.equal(get("p").inlineStyles.get(57).value, align === "start" ? 3 : 2);
  app.update(page("rtl"));
  assert.equal(get("p").inlineStyles.get(57).value, align === "start" ? 2 : 3);
});

test("unrelated paragraph changes visit zero structures", t => {
  const page = (count, label) => box({},
    Array.from({ length: 1000 }, (_, i) => h("p", { key: i }, i === 77 ? count : "P")),
    h("ul", null, h("li", null, "A")), h("img", { alt: "A", src: "/a" }),
    h("p", { id: "label" }, label), h("button", { id: "b", "aria-labelledby": "label" }, "Go"));
  const { app, get } = mount(t, page("0", "First"));
  assert.ok(app.container.structureVisits >= 3);
  app.container.structureVisits = 0;
  app.update(page("1", "First"));
  assert.equal(app.container.structureVisits, 0);
  app.update(page("1", "Second"));
  assert.equal(get("b").props.accessibilityLabel, "Second");
  assert.equal(app.container.structureVisits, 1);
  app.unmount();
  assert.equal(app.container.ids.size, 0);
});

test("opening a disclosure registers table descendants and their references", t => {
  const page = open => h("details", { open }, h("summary", null, "More"),
    h("table", null, h("tbody", null, h("tr", null, h("td", { id: "cell" }, "Name")))),
    h("button", { id: "read", "aria-labelledby": "cell" }, "Go"));
  const { app, get } = mount(t, page(false));
  app.update(page(true));
  assert.equal(get("cell").kind, 1);
  assert.equal(get("read").props.accessibilityLabel, "Name");
});

for (const [now, min, max, text, expected] of [
  [40, 0, 100, undefined, "40%"], [3, 1, 5, undefined, "50%"],
  [7, undefined, undefined, undefined, "7"], [3, 1, 5, "Three of five", "Three of five"],
  [3, 5, 5, undefined, "3"],
]) test("spoken value " + expected, async t => {
  const page = box({ "aria-valuenow":now, "aria-valuemin":min, "aria-valuemax":max, "aria-valuetext":text });
  assert.equal(mount(t,page).get("node").props.accessibilityValue, text);
  assert.equal((await screen(t,page)).describe().elements[0].value, expected);
});

test("HTML headings carry their level to VoiceOver", t => {
  for (let level=1; level<=6; level++) {
    const {get} = mount(t,h("h"+level,{id:"heading"},"Title"));
    assert.equal(get("heading").props.accessibilityLevel,level);
  }
});
test("search is a labeled landmark", t => {
  const {get} = mount(t,h("search",{id:"find","aria-label":"Library"}));
  assert.equal(get("find").props.accessibilityRole,"search");
  assert.equal(get("find").props.accessibilityLabel,"Library");
});
