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

function track(t, page) {
  const state = new ProtocolState();
  const commits = [];
  const app = mountNativeApp(page,{commit(bytes) {
    const result = state.applyBuffer(bytes);
    if (!result.ok) return result.error;
    commits.push(result.commit.ops);
    return null;
  }},Reconciler);
  t.after(()=>app.unmount());
  const byId = id => [...state.nodes.values()].find(n=>n.props.testID === id);
  return {app,state,commits,byId};
}
const list = (ids, props={}, tag="ol") => h(tag,props,ids.map(id=>h("li",{key:id,id},id)));
const markers = s => s.describe().elements.filter(e=>/^(?:[•◦▪]|-?\d+\.)$/.test(e.label)).map(e=>e.label);

test("simulator prefers the accessibility value", async t => {
  const s = await screen(t,h("welt-gauge",{value:0.4,accessibilityValue:"40%"}));
  assert.equal(s.describe().elements[0].value,"40%");
});

test("bullets and numbers", async t => {
  const s = await screen(t,h("div",null,list(["A","B"],{},"ul"),list(["C","D"])));
  assert.deepEqual(markers(s),["•","•","1.","2."]);
  const {state,byId} = track(t,list(["A"]));
  const marker = state.nodes.get(byId("A").children[0]);
  assert.equal(marker.selectable,false);
  assert.equal(marker.props.accessibilityHidden,true);
  assert.equal(marker.inlineStyles.get(12).value,24);
  assert.equal(marker.inlineStyles.get(57).value,2);
});
test("nested bullets", async t => {
  const s = await screen(t,h("ul",null,h("li",null,"A",h("ul",null,h("li",null,"B",list(["C"],{},"ul"))))));
  assert.deepEqual(markers(s),["•","◦","▪"]);
});
test("start, reversed, value", async t => {
  const s = await screen(t,h("ol",{start:8,reversed:true},h("li",null,"A"),h("li",{value:4},"B"),h("li",null,"C")));
  assert.deepEqual(markers(s),["8.","4.","3."]);
  s.update(list(["A","B"],{reversed:true}));
  assert.deepEqual(markers(s),["2.","1."]);
});
test("list-style none", async t => {
  const s = await screen(t,list(["A"]));
  for (const style of [{listStyleType:"none"},{"list-style":"none"}]) {
    s.update(list(["A"],{style}));
    assert.deepEqual(markers(s),[]);
    assert.equal(s.describe().elements.find(e=>e.kind==="Text").frame.x,0);
  }
});
test("insert, remove and move in an ordered list send only the changed markers", t => {
  const {app,commits,state,byId} = track(t,list(["A","B","C"]));
  for (const [ids,changed] of [[["A","X","B","C"],["X","B","C"]],[["A","B","C"],["B","C"]],[["C","B","A"],["C","A"]]]) {
    app.update(list(ids));
    assert.equal(app.container.lastError,null);
    const slots = ids.map(id=>byId(id).children[0]);
    assert.deepEqual(slots.map(slot=>state.nodes.get(slot).text),ids.map((_,i)=>String(i+1)+"."));
    assert.deepEqual(commits.at(-1).filter(op=>op.opcode===6 && slots.includes(op.slot)).map(op=>op.slot).sort(),
      changed.map(id=>byId(id).children[0]).sort());
  }
});
test('"2 of 5" follows an insertion', async t => {
  const s = await screen(t,list(["A","B","C","D"]));
  s.update(list(["X","A","B","C","D"]));
  const row = s.describe().elements.find(e=>e.testID==="A");
  assert.deepEqual([row.label,row.value],["A","2 of 5"]);
});
const row = (tag,n) => h("tr",{key:n},[0,1,2,3].map(i=>h(tag,{key:i,id:n+"-"+i},"Cell")));
test("3×4 table has equal columns and header traits",async t=>{
  const s = await screen(t,h("table",null,h("caption",null,"Table"),h("thead",null,row("th",0)),h("tbody",null,row("td",1),row("td",2))));
  const cells = s.describe().elements.filter(e=>e.testID);
  assert.equal(cells.length,12);
  assert.ok(cells.every(e=>Math.abs(e.frame.width-393/4)<0.1));
  assert.ok(cells.slice(0,4).every(e=>e.role==="header"));
});
test("colSpan 2 is two shares",async t=>{
  const s = await screen(t,h("table",null,h("tr",null,h("td",{id:"a",colSpan:2},"A"),h("td",{id:"b"},"B"))));
  const [a,b] = s.describe().elements.filter(e=>e.testID);
  assert.ok(b.frame.width>0 && Math.abs(a.frame.width-2*b.frame.width)<0.1);
});
test("rowSpan warns once",async t=>{
  const log = t.mock.method(console,"warn",()=>{});
  await screen(t,h("table",null,h("tr",null,h("td",{rowSpan:2}),h("td",{rowSpan:3}))));
  assert.equal(log.mock.callCount(),1);
  assert.match(log.mock.calls[0].arguments.join(" "),/html.test.mjs:\d+.*rowSpan/);
});
test("definition list, quote, rule, time and output", t=>{
  const {byId} = track(t,h("div",null,h("dl",null,h("dt",{id:"term"},"T"),h("dd",{id:"def"},"D")),
    h("blockquote",{id:"quote"},"Q"),h("hr",{id:"rule"}),h("time",{id:"time"},"Now"),h("output",{id:"out"},"Done")));
  assert.equal(byId("term").inlineStyles.get(52).value,600);
  assert.equal(byId("def").inlineStyles.get(22).value,16);
  assert.equal(byId("quote").inlineStyles.get(30).value,3);
  assert.ok(Math.abs(byId("rule").inlineStyles.get(13).value-1/3)<0.001);
  assert.equal(byId("time").kind,2);
  assert.equal(byId("out").props.accessibilityLiveRegion,"polite");
});
const disclosure = props=>h("details",props,h("summary",{id:"toggle"},"More"),h("p",null,"Secret"));
test("details opens by a tap, says expanded, calls onToggle once",async t=>{
  const events=[];
  const s=await screen(t,disclosure({onToggle:e=>events.push([e.currentTarget.open,e.newState])}));
  const status=()=>s.describe().elements.find(e=>e.testID==="toggle").value;
  assert.equal(status(),"collapsed");
  assert.equal([...wire(t,disclosure({})).nodes.values()].find(n=>n.kind===36)?.props.rotation,0);
  s.tap("More");
  assert.equal(status(),"expanded");
  assert.equal([...wire(t,disclosure({open:true})).nodes.values()].find(n=>n.kind===36)?.props.rotation,90);
  assert.ok(!s.describe().elements.some(e=>e.role==="icon" || e.label==="⌄"));
  assert.ok(s.describe().elements.some(e=>e.label==="Secret"));
  assert.deepEqual(events,[[true,"open"]]);
  s.tap("toggle");
  assert.equal(status(),"collapsed");
  assert.equal(s.tap("Secret").ok,false);
});
test("closed details sends nothing for its content",t=>{
  const {commits,state}=track(t,h("details",null,h("p",{id:"private"},"Secret")));
  assert.doesNotMatch(JSON.stringify(commits),/Secret|private/);
  assert.ok([...state.nodes.values()].some(n=>n.props.accessibilityLabel==="Details"));
});
test("controlled open that refuses",async t=>{
  const s=await screen(t,disclosure({open:false}));
  s.tap("toggle");
  assert.equal(s.describe().elements.find(e=>e.testID==="toggle").value,"collapsed");
  s.update(disclosure({open:true}));
  assert.ok(s.describe().elements.some(e=>e.label==="Secret"));
});
test("progress with and without value",t=>{
  const {byId}=track(t,h("div",null,h("progress",{id:"busy"}),h("progress",{id:"p",value:2,max:5})));
  assert.equal(byId("busy").kind,32);
  assert.equal(byId("busy").props.indeterminate,true);
  assert.equal(byId("p").props.total,5);
  assert.equal(byId("p").props.accessibilityValue,"40%");
});
test("meter in percent",async t=>{
  const s=await screen(t,h("meter",{min:10,max:30,value:15}));
  assert.deepEqual(s.describe().elements.map(e=>[e.kind,e.value]),[["Gauge","25%"]]);
});
test("dialog opens, onCancel can keep it, onClose once",t=>{
  const calls=[];
  let veto=true;
  const page=open=>h("dialog",{id:"d",open,onCancel:e=>{calls.push("cancel");if(veto)e.preventDefault()},onClose:()=>calls.push("close")});
  const {app,byId,commits}=track(t,page(true));
  const dismiss=()=>app.dispatchEvent(byId("d").slot,byId("d").gen,"dismiss");
  assert.equal(byId("d").kind,15);
  dismiss();
  assert.deepEqual(calls,["cancel"]);
  assert.ok(commits.at(-1).some(op=>op.opcode===2 && op.props.open===true));
  veto=false; dismiss();
  assert.deepEqual(calls,["cancel","cancel","close"]);
  app.update(page(false));
  assert.equal(byId("d").props.open,false);
});
test("60 equal li warn once and name List",async t=>{
  const log=t.mock.method(console,"warn",()=>{});
  const page=()=>list(Array.from({length:60},(_,i)=>String(i)));
  const s=await screen(t,page()); s.update(page());
  assert.equal(log.mock.callCount(),1);
  assert.match(log.mock.calls[0].arguments.join(" "),/html.test.mjs:\d+.*60.*<List>/);
});
test("500 list items unmounted leave no instance alive",t=>{
  t.mock.method(console,"warn",()=>{});
  const {app,state}=track(t,list(Array.from({length:500},(_,i)=>String(i))));
  app.unmount();
  assert.equal(state.nodes.size,0);
  assert.equal(app.container.liveBySlot.size,0);
});

test("table sections add no box, caption leads and a hairline separates rows",t=>{
  const table = reverse => h("table",{id:"table"},
    h("thead",null,row("th",0)),h("tbody",null,(reverse?[2,1]:[1,2]).map(n=>row("td",n))),
    h("caption",{id:"caption"},"Caption"));
  const {app,state,byId}=track(t,table(false));
  const order=()=>byId("table").children.map(slot=>state.nodes.get(slot));
  assert.equal(order()[0].slot,byId("caption").slot);
  assert.equal(order().length,4);
  const lines=()=>[...state.nodes.values()].filter(n=>n.inlineStyles.get(42)?.value===7);
  assert.equal(lines().length,2);
  assert.ok(lines().every(n=>Math.abs(n.inlineStyles.get(13).value-1/3)<0.001));
  app.update(table(true));
  assert.equal(app.container.lastError,null);
  assert.equal(order()[2].slot,byId("2-0").parentSlot);
  app.unmount();
  assert.equal(state.nodes.size,0);
});

test("disclosure can reopen and releases nested rows and its default summary", t => {
  const {app,state}=track(t,h("details",null,list(["A","B"])));
  const summary=()=>[...state.nodes.values()].find(n=>n.props.accessibilityLabel==="Details");
  for (const open of [true,false,true,false]) {
    app.dispatchEvent(summary().slot,summary().gen,"press");
    assert.equal(app.container.lastError,null);
    assert.equal([...state.nodes.values()].some(n=>n.text==="2."),open);
  }
  app.unmount();
  assert.equal(state.nodes.size,0);
  assert.equal(app.container.liveBySlot.size,0);
});

test("a page with none of these elements: identical bytes as before this step",async t=>{
  const {createHash}=await import("node:crypto");
  const commits=[];
  const app=mountNativeApp(h("div",{style:{padding:8}},h("p",null,"Hi"),h("button",null,"OK")),
    {commit(bytes){ commits.push(bytes); return null; }},Reconciler);
  t.after(()=>app.unmount());
  // Digest of the original full buffer in css.test.mjs.
  assert.equal(createHash("sha256").update(commits[0]).digest("hex"),
    "c9290e7cb2c576b2c043e787e21c992a3431bf7ebd8ef81a3232bdc4719fa9c2");
});

test("insertion sends one position record per changed row, content edits keep the marker first",t=>{
  const page=ids=>h("ol",null,ids.map(id=>h("li",{key:id,id},h("span",{key:"name"},id))));
  const {commits,byId,app,state}=track(t,page(["A","B"]));
  app.update(page(["A","X","B"]));
  const positions=commits.at(-1).filter(op=>op.opcode===2 && op.props.accessibilityValue);
  assert.deepEqual(positions.map(op=>op.props.accessibilityValue),["1 of 3","2 of 3","3 of 3"]);
  const marker=byId("A").children[0];
  app.update(h("ol",null,h("li",{key:"A",id:"A"},h("span",{key:"prefix"},"New "),h("span",{key:"name"},"A"))));
  assert.equal(byId("A").children[0],marker);
  assert.equal(state.nodes.get(marker).text,"1.");
  assert.equal(byId("A").props.accessibilityLabel,"New A");
});

test("a symbol carries its color without hiding the following text", async t=>{
  const page=h("div",null,h("welt-icon",{name:"chevron.right",color:"red",size:13}),h("p",null,"Next"));
  const icon=[...wire(t,page).nodes.values()].find(n=>n.kind===36);
  assert.ok(icon.inlineStyles.has(43));
  assert.ok((await screen(t,page)).describe().elements.some(n=>n.label==="Next"));
});
