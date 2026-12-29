import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { ProtocolState } from "../../packages/protocol/dist/index.js";
import {
  createMemoryRouterStore, createSimulatorSession, mountNativeApp, RouterProvider, setNativeEnvironment,
} from "welt/native";

const wasmBytes = readFileSync(new URL("../../crates/layout/dist/welt_layout.wasm", import.meta.url));
async function screen(t, page) {
  const session = await createSimulatorSession(page, { wasmBytes, reconcilerFactory: Reconciler });
  t.after(() => session.destroy());
  return session;
}
function wire(t, page) {
  const state = new ProtocolState();
  const app = mountNativeApp(page, { commit(bytes) {
    const result = state.applyBuffer(bytes);
    return result.ok ? null : result.error;
  } }, Reconciler);
  t.after(() => app.unmount());
  assert.equal(app.container.lastError, null);
  return state;
}

test("plain boxes, landmarks, headings, text, break, link and button", async t => {
  const boxes = { div:"view", section:"view", article:"article", main:"main", header:"banner",
    footer:"contentinfo", nav:"navigation", aside:"complementary" };
  const names = "h1 h2 h3 h4 h5 h6 p span strong b em i u s small mark code pre br a button".split(" ");
  const page = [...Object.keys(boxes), ...names].map(tag => h(tag,
    { key: tag, id: tag, ...(tag === "a" ? { href: "/go" } : {}) },
    boxes[tag] || tag === "br" ? undefined : tag));
  const s = await screen(t, page);
  assert.deepEqual(s.describe().elements.map(e => [e.testID,e.kind,e.role,e.label,e.value]), [
    ...Object.entries(boxes).map(([id,role]) => [id,"View",role,"",null]),
    ...names.map(id => [id, id === "button" ? "Button" : "Text",
      /^h/.test(id) ? "header" : ["button","a"].includes(id) ? id === "a" ? "link" : "button" : "text",
      id === "br" ? "\n" : id, null]),
  ]);
  const state = wire(t,page);
  const headings = [...state.nodes.values()].filter(n => n.props.accessibilityRole === "header");
  assert.deepEqual(headings.map(n => [n.props.textStyle,n.inlineStyles.get(51)?.value]), [
    ["largeTitle",34],["title1",28],["title2",22],["title3",20],["headline",17],["subheadline",15],
  ]);
});

test("one paragraph with three attributed runs and a separate loose text sibling", async t => {
  const page = h("div",null,h("p",null,"a ",h("strong",null,"b")," ",h("a",{href:"/c"},"c")),"loose");
  const s = await screen(t,page);
  assert.deepEqual(s.describe().elements.filter(e => e.kind === "Text").map(e => e.label),["a b c","loose"]);
  const state = wire(t,page);
  const node = slot => state.nodes.get(slot);
  const paragraph = node(node(state.rootChildren[0]).children[0]);
  const runs = paragraph.children.map(node);
  const text = n => n.text + n.children.map(slot => text(node(slot))).join("");
  assert.deepEqual(runs.map(text),["a ","b ","c"]);
  assert.equal(runs[1].inlineStyles.get(52).value,700);
  assert.equal(runs[2].inlineStyles.get(58).value,1);
});

test("nested clicks bubble with stable target and can stop, cancel or be disabled", async t => {
  const log = [];
  const record = e => log.push([e.target.id,e.currentTarget.id,e.defaultPrevented]);
  const page = (stop,disabled=false) => h("button",{id:"outer",disabled,onClick:record},
    h("div",{id:"inner","data-testid":"tap",onClick:e => {
      record(e); e.preventDefault(); if (stop) e.stopPropagation();
    }},"Tap"));
  const s = await screen(t,page(false));
  assert.equal(s.describe().elements.find(e => e.testID === "tap").interactive,true);
  s.tap("tap");
  assert.deepEqual(log,[["inner","inner",false],["inner","outer",true]]);
  log.length = 0;
  s.update(page(true)); s.tap("tap");
  assert.deepEqual(log,[["inner","inner",false]]);
  s.update(page(false,true)); s.tap("tap");
  assert.equal(log.length,1);
});

test("hidden subtrees disappear, ignore taps and return in place", async t => {
  let taps = 0;
  const page = hidden => h("section",null,h("div",{hidden},h("button",{id:"go",onClick:()=>taps++},"Go")),h("p",null,"End"));
  const s = await screen(t,page(true));
  const labels = () => s.describe().elements.map(e=>e.label).filter(Boolean);
  assert.deepEqual(labels(),["End"]);
  s.tap("go"); assert.equal(taps,0);
  s.update(page(false)); s.tap("go"); assert.equal(taps,1);
  assert.deepEqual(labels(),["Go","End"]);
  s.update(page(true)); assert.deepEqual(labels(),["End"]);
});

test("links route, cancel, reject unsafe addresses and open allowed schemes", async t => {
  const store = createMemoryRouterStore({ kind:"stack",stack:[],tabs:[],activeTab:0,sheets:[] });
  const opened = [];
  t.mock.method(console,"warn",()=>{});
  const old = globalThis.__weltDeviceCall;
  t.after(()=>{ globalThis.__weltDeviceCall = old; });
  globalThis.__weltDeviceCall = (service,method,args,done) => {
    opened.push([service,method,JSON.parse(args).url]); done('{"ok":true,"value":true}');
  };
  const urls = ["/page","/cancel","javascript:void(0)","//outside","https://example.org","mailto:a@example.org","tel:123"];
  const s = await screen(t,h(RouterProvider,{store},urls.map((href,i) =>
    h("a",{key:href,id:String(i),href,onClick:i===1 ? e=>e.preventDefault() : undefined},
      i===0 ? h("section",null,"Page") : href))));
  assert.equal(s.describe().elements.find(e=>e.testID==="0").kind,"Pressable");
  urls.forEach((_,i)=>s.tap(String(i)));
  assert.deepEqual(store.getState().stack.map(e=>e.pathname),["/page"]);
  assert.deepEqual(opened,urls.slice(4).map(url=>["linking","openUrl",url]));
});

test("unsupported names give a source location and remedy, release omits and reports once", async t => {
  const errors = t.mock.method(console,"error",()=>{});
  const s = await screen(t,h("svg",null));
  assert.equal(errors.mock.callCount(),1);
  assert.match(errors.mock.calls[0].arguments.join(" "),/WELT_.*html.test.mjs:\d+.*<svg>.*<Icon>/);
  setNativeEnvironment({isDev:false});
  t.after(()=>setNativeEnvironment({isDev:true}));
  s.update(h("section",null,h("unknown-box",null,"lost"),h("unknown-box"),h("p",null,"kept")));
  assert.equal(errors.mock.callCount(),2);
  assert.deepEqual(s.describe().elements.map(e=>e.label),["","kept"]);
});

test("editing a separator restores the original strong text", async t => {
  const page = space => h("p", null, h("strong", null, "one"), space, h("em", null, "two"));
  const s = await screen(t, page(" "));
  assert.equal(s.describe().elements[0].label, "one two");
  s.update(page("-"));
  assert.equal(s.describe().elements[0].label, "one-two");
  s.update(page(" "));
  s.update(page(null));
  assert.equal(s.describe().elements[0].label, "onetwo");
});

test("the centre of a button hits the button above its enclosing view", async t => {
  let taps = 0;
  const s = await screen(t, h("div", null, h("button", { onClick: () => taps++ }, "Save")));
  const button = s.describe().elements.find(e => e.kind === "Button");
  const { x, y, width, height } = button.frame;
  const tap = s.tap({ x: x + width / 2, y: y + height / 2 });
  assert.equal(tap.targetSlot, button.slot);
  assert.equal(taps, 1);
});

test("hidden identifiers and names are absent and presentations follow page content", async t => {
  const s = await screen(t, h("div", null,
    h("button", { hidden: true, id: "gone" }, "Hidden"),
    h("welt-sheet", { open: true }, h("p", null, "Sheet text")),
    h("p", null, "Page text")));
  for (const name of ["gone", "Hidden"]) assert.equal(s.tap(name).ok, false);
  assert.deepEqual(s.describe().elements.map(e => e.label || e.kind), ["View", "Page text", "Sheet", "Sheet text"]);
});
