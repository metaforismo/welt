import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { ProtocolState } from "../../packages/protocol/dist/index.js";
import { mountNativeApp, createSimulatorSession } from "welt/native";

const input = (type, props = {}) => h("input", { id: "f", type, ...props });
const submit = h("button", { id: "go" }, "Send");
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
for (const [type, kind, props] of [
  ["text", 6, { value: "Hi" }],
  ["email", 6, { keyboardType: "email", autocapitalize: "none", autocorrect: false, contentType: "email" }],
  ["password", 6, { secure: true, autocorrect: false, contentType: "password" }],
  ["search", 6, { returnKeyType: "search" }],
  ["tel", 6, { keyboardType: "phone", contentType: "telephone" }],
  ["url", 6, { keyboardType: "url", autocapitalize: "none", autocorrect: false }],
  ["number", 6, { keyboardType: "decimal" }],
  ["checkbox", 9, { value: true, checked: true }],
  ["radio", 8, { selected: true, icon: "largecircle.fill.circle" }],
  ["range", 10, { min: 0, max: 100, step: 1 }],
  ["date", 13, { mode: "date" }],
  ["time", 13, { mode: "time" }],
  ["datetime-local", 13, { mode: "dateAndTime" }],
  ["color", 33, { value: "#abcdef" }],
  ...["image", "reset", "submit", "button"].map((type) => [type, 11, { title: "Hi" }]),
  ["other", 6, {}],
])
  test("input " + type, (t) => {
    const { get } = mount(
      t,
      input(type, { defaultValue: type === "color" ? "#ABCDEF" : "Hi", defaultChecked: true }),
    );
    assert.equal(get("f").kind, kind);
    for (const [key, value] of Object.entries(props)) assert.equal(get("f").props[key], value, key);
  });
test("hidden and file are absent, file warns once", async (t) => {
  const log = t.mock.method(console, "warn", () => {});
  const s = await screen(t, h("div", null, input("hidden"), input("file"), input("file")));
  assert.equal(s.describe().elements.length, 1);
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments.join(" "), /html-forms.test.mjs:\d+.*file/);
});
test("integer keyboard, explicit hints, focus and readOnly", (t) => {
  const { get, app, send } = mount(t, input("number", { min: 0, step: 2 }));
  assert.equal(get("f").props.keyboardType, "number");
  app.update(
    input("email", {
      inputMode: "tel",
      autoComplete: "one-time-code",
      enterKeyHint: "go",
      autoFocus: true,
      readOnly: true,
      placeholder: "Code",
      value: "1",
    }),
  );
  send("f", "change", { value: "2" });
  const p = get("f").props;
  assert.deepEqual(
    [p.keyboardType, p.contentType, p.returnKeyType, p.value, p.placeholder],
    ["phone", "oneTimeCode", "go", "1", "Code"],
  );
});
for (const TZ of ["Asia/Tokyo", "America/Los_Angeles"])
  test("date both ways " + TZ, () => {
    execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
    import {mountNativeApp} from "welt/native";
    import {createElement as h} from "react";
    import R from "react-reconciler";
    import {ProtocolState} from "./packages/protocol/dist/index.js";
    import assert from "node:assert/strict";
    for(const [type,value,next] of [["date","2026-12-29","2026-12-30"],["datetime-local","2026-12-29T09:41","2026-12-30T10:42"],["time","09:41","10:42"]]){
      let result;
      const state=new ProtocolState();
      const app=mountNativeApp(h("input",{type,value,onChange:e=>result=e.target.value}),{commit(b){state.applyBuffer(b);return null}},R);
      const n=[...state.nodes.values()][0];
      const d=new Date(n.props.value);
      if(type!=="time") assert.equal(d.getDate(),29);
      if(type!=="date") assert.equal(d.getHours(),9);
      app.dispatchEvent(n.slot,n.gen,"change",JSON.stringify({timestamp:+new Date(2026,11,30,10,42)}));
      assert.equal(result,next);
      app.unmount();
    }`,
      ],
      { env: { ...process.env, TZ } },
    );
  });
test("invalid calendar date is empty and color round trips", (t) => {
  let value;
  const { get } = mount(t, input("date", { value: "2026-02-30" }));
  assert.equal(get("f").props.value ?? null, null);
  mount(t, input("color", { onChange: (e) => (value = e.target.value) })).send("f", "change", {
    value: "#AABBCC",
  });
  assert.equal(value, "#aabbcc");
});
test("controlled refusal, uncontrolled typing, maxLength and shared event", async (t) => {
  const events = [];
  const field = (props) =>
    input("text", { name: "q", onInput: (e) => events.push(e), onChange: (e) => events.push(e), ...props });
  const s = await screen(t, field({ value: "A", defaultValue: "B" }));
  s.type("Ab", "f");
  assert.equal(s.describe().elements[0].value, "A");
  assert.equal(events[0], events[1]);
  assert.equal(events[0].target, events[0].currentTarget);
  assert.deepEqual(events[0].target, { value: "Ab", name: "q", type: "text", checked: false, valueAsNumber: NaN });
  s.update(field({ key: "new", maxLength: 3, defaultValue: "x" }));
  s.type("abcd", "f");
  s.update(field({ key: "new", maxLength: 3, defaultValue: "x", placeholder: "Other" }));
  assert.equal(s.describe().elements[0].value, "abc");
});
test("label names, focuses, toggles once", async (t) => {
  let count = 0;
  const s = await screen(
    t,
    h(
      "form",
      null,
      h("label", { htmlFor: "f" }, "Name"),
      input("text"),
      h(
        "label",
        null,
        "Agree",
        input("checkbox", { id: "box", onChange: (e) => (count += Number(e.target.checked)) }),
      ),
    ),
  );
  const field = (id) => s.describe().elements.find((n) => n.testID === id);
  assert.equal(field("f").label, "Name");
  assert.equal(field("box").label, "Agree");
  s.tap("Name");
  assert.ok(s.type("Ada").ok);
  s.tap("Agree");
  assert.equal(count, 1);
});
test("radio group of three", (t) => {
  const { get, send } = mount(
    t,
    h(
      "form",
      null,
      ["a", "b", "c"].map((id) => input("radio", { id, key: id, name: "choice", defaultChecked: id === "b" })),
    ),
  );
  send("c");
  assert.deepEqual(
    ["a", "b", "c"].map((id) => get(id).props.selected),
    [false, false, true],
  );
});
test("Enter submits last field, never textarea, preventDefault cancels", async (t) => {
  const keys = [];
  let count = 0,
    prevent = false;
  const s = await screen(
    t,
    h(
      "form",
      { onSubmit: () => count++ },
      h("textarea", { id: "area", rows: 3 }),
      input("text", {
        onKeyDown: (e) => {
          keys.push(e.key);
          if (prevent) e.preventDefault();
        },
      }),
    ),
  );
  s.tap("area");
  s.enter();
  assert.equal(count, 0);
  s.tap("f");
  s.enter();
  prevent = true;
  s.enter();
  assert.equal(count, 1);
  assert.deepEqual(keys, ["Enter", "Enter"]);
});
test("required focuses first invalid, names message and stops submit", async (t) => {
  const calls = [];
  const s = await screen(
    t,
    h(
      "form",
      { onSubmit: () => calls.push("submit") },
      input("text", { required: true, onInvalid: () => calls.push("invalid") }),
      submit,
    ),
  );
  s.tap("go");
  assert.deepEqual(calls, ["invalid"]);
  assert.match(s.describe().elements.find((e) => e.testID === "f").value, /Fill in this field\.$/);
  assert.ok(s.type("OK").ok);
  s.tap("go");
  assert.deepEqual(calls, ["invalid", "submit"]);
});
for (const [type, value, rule] of [
  ["email", "bad", {}],
  ["url", "relative", {}],
  ["number", "1", { min: 2 }],
  ["number", "5", { max: 4 }],
  ["text", "x", { minLength: 2 }],
  ["text", "abc", { pattern: "[0-9]+" }],
])
  test("validation " + type + JSON.stringify(rule), (t) => {
    const calls = [];
    const page = (noValidate) =>
      h(
        "form",
        { noValidate, onSubmit: () => calls.push("submit") },
        input(type, { value, ...rule, onInvalid: () => calls.push("invalid") }),
        submit,
      );
    const { app, send } = mount(t, page(false));
    send("go");
    app.update(page(true));
    send("go");
    assert.deepEqual(calls, ["invalid", "submit"]);
  });
test("formData order and successful controls, input submit", (t) => {
  let data;
  const { send } = mount(
    t,
    h(
      "form",
      {
        onSubmit: (e) => {
          e.preventDefault();
          data = e.formData();
        },
      },
      input("hidden", { name: "a", value: "1" }),
      input("checkbox", { name: "a", defaultChecked: true }),
      input("checkbox", { name: "off" }),
      input("text", { disabled: true, name: "off" }),
      input("submit", { name: "action", value: "save", id: "save" }),
      submit,
    ),
  );
  send("save");
  assert.deepEqual(
    [...data.entries()],
    [
      ["a", "1"],
      ["a", "on"],
      ["action", "save"],
    ],
  );
  assert.equal(data.get("a"), "1");
  assert.equal(data.has("off"), false);
  assert.deepEqual(data.getAll("a"), ["1", "on"]);
});
test("fieldset disabled and legend", (t) => {
  const { get } = mount(
    t,
    h("fieldset", { id: "group", disabled: true }, h("legend", null, "Address"), h("div", null, input("text"))),
  );
  assert.equal(get("group").props.accessibilityLabel, "Address");
  assert.equal(get("f").props.disabled, true);
});
test("select with defaultValue and optgroup, textarea rows", (t) => {
  let value;
  const { get, send } = mount(
    t,
    h(
      "div",
      null,
      h(
        "select",
        { id: "s", defaultValue: "b", onChange: (e) => (value = e.target.value) },
        h("option", null, "First"),
        h("optgroup", { label: "Group" }, h("option", { value: "b" }, "Second")),
      ),
      h("textarea", { id: "area", rows: 3 }),
    ),
  );
  const p = get("s").props;
  assert.deepEqual([p.options, p.selectedIndex, p.pickerStyle], [["First", "Second"], 1, "menu"]);
  send("s", "change", { index: 0 });
  assert.equal(value, "First");
  assert.equal(get("area").inlineStyles.get(13).value, 66);
});
test("200 fields unmount cleanly", (t) => {
  const { app, state } = mount(
    t,
    h(
      "form",
      null,
      Array.from({ length: 200 }, (_, key) => input("text", { key })),
    ),
  );
  app.unmount();
  assert.equal(state.nodes.size, 0);
  assert.equal(app.container.liveBySlot.size, 0);
});
test("non-form page identical bytes", (t) => {
  const { bytes } = mount(t, h("section", null, h("p", null, "Plain")));
  assert.equal(
    createHash("sha256").update(bytes[0]).digest("hex"),
    "e9f3350ecadc41f82dc6d1b59dc87caff5bf64570bc4c1043a4bbc443aa70d7f",
  );
});
test("focus and blur move between text controls", async (t) => {
  const events = [];
  const s = await screen(
    t,
    h(
      "div",
      null,
      input("text", { onFocus: (e) => events.push(e.target.type), onBlur: () => events.push("blur") }),
      input("email", { id: "email", onFocus: (e) => events.push(e.target.type) }),
    ),
  );
  s.tap("f");
  s.tap("email");
  assert.deepEqual(events, ["text", "blur", "email"]);
});
test("multiple warns once, first option wins, controlled select refuses", (t) => {
  const log = t.mock.method(console, "warn", () => {});
  const select = (id, value) =>
    h("select", { id, multiple: true, value }, h("option", null, "A"), h("option", null, "B"));
  const { get, send } = mount(t, h("form", null, select("one"), select("two", "B")));
  assert.equal(log.mock.callCount(), 1);
  assert.equal(get("one").props.selectedIndex, 0);
  send("two", "change", { index: 0 });
  assert.equal(get("two").props.selectedIndex, 1);
});
test("controlled checkbox refuses, range reports valueAsNumber", (t) => {
  let number;
  const { get, send } = mount(
    t,
    h(
      "form",
      null,
      input("checkbox", { checked: false, defaultChecked: true }),
      input("range", { id: "r", min: 1, max: 4, step: 1, onChange: (e) => (number = e.target.valueAsNumber) }),
    ),
  );
  send("f", "change", { value: true });
  assert.equal(get("f").props.value, false);
  send("r", "change", { value: 3 });
  assert.equal(number, 3);
});
test("last default radio wins, label switches only its own form", (t) => {
  const radio = (id) => input("radio", { name: "x", id, defaultChecked: true });
  const { get, send } = mount(
    t,
    h(
      "div",
      null,
      h("form", null, h("label", { id: "words", htmlFor: "a" }, "First"), radio("a"), radio("b")),
      h("form", null, radio("c")),
    ),
  );
  assert.equal(get("a").props.selected, false);
  send("words");
  assert.deepEqual(
    ["a", "b", "c"].map((id) => get(id).props.selected),
    [true, false, true],
  );
});

test("outside counter visits zero form nodes with and without a mounted form", t => {
  const rows = Array.from({length:1000}, (_,key)=>h("div",{key}));
  const page = (count,form) => h("div",null,rows,h("p",null,String(count)),form);
  const {app,get} = mount(t,page(0,null));
  const c=app.container;
  app.update(page(1,null));
  assert.equal(c.formVisits,0);
  const form = name=>h("form",null,h("label",{htmlFor:"f"},h("span",null,name)),input("text"));
  app.update(page(1,form("A")));
  assert.ok(c.formVisits>=1000);
  assert.equal(c.formCount,2);
  c.formVisits=0;
  app.update(page(2,form("A")));
  assert.equal(c.formVisits,0);
  app.update(page(2,form("B")));
  assert.equal(get("f").props.accessibilityLabel,"B");
  app.update(page(3,null));
  assert.equal(c.formCount,0);
});
