import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { compileStyleObject, encodeWireStyleRecords, mountNativeApp } from "welt/native";
import { ProtocolState } from "../../packages/protocol/dist/index.js";
import { cssToNative } from "../../packages/welt/dist/native/css.js";

const ctx = { dark:false, fontSize:20, rootFontSize:17, width:200, height:100, color:"#456",
  onUnknown(name) { assert.fail(name); } };
const native = [
  { display:"flex" }, { position:"absolute" }, { flexDirection:"row" }, { flexWrap:"wrap" },
  { justifyContent:"space-between" }, { alignSelf:"center" }, { alignItems:"stretch" }, { alignContent:"center" },
  { flex:1 }, { flexGrow:2, flexShrink:1, flexBasis:24 }, { width:"50%", height:42 }, { minWidth:8,maxHeight:77 },
  { margin:2, marginVertical:4 }, { paddingHorizontal:8 }, { borderWidth:2,borderLeftWidth:1 },
  { left:3, bottom:2 }, { gap:8 }, { rowGap:5,columnGap:7 }, { overflow:"hidden" }, { direction:"rtl" },
  { boxSizing:"border-box" }, { order:-1,zIndex:3 }, { color:"label",backgroundColor:"systemBackground" },
  { borderColor:"red",borderRadius:3 }, { opacity:0.6 }, { fontSize:18,fontWeight:"semibold" },
  { fontStyle:"italic",fontFamily:"monospace" }, { lineHeight:21,letterSpacing:1,textAlign:"left",textDecorationLine:"underline" },
  { shadowColor:"#121212",shadowOpacity:0.3,shadowRadius:8,tintColor:"systemBlue" },
  { scaleX:2,scaleY:3,translateX:1,translateY:-2,rotateDeg:90,aspectRatio:2 },
];
test("30 native objects preserve all wire bytes", () => {
  const bytes = style => encodeWireStyleRecords(compileStyleObject(style));
  assert.equal(native.length,30);
  for (const style of native) assert.deepEqual(bytes(cssToNative(style,ctx)),bytes(style));
});

const cases = [
  [{ margin:"0 auto" },{ marginTop:0,marginRight:"auto",marginBottom:0,marginLeft:"auto" }],
  [{ margin:"1px 2px 3px" },{ marginTop:1,marginRight:2,marginBottom:3,marginLeft:2 }],
  [{ margin:"1px 2px 3px 4px" },{ marginTop:1,marginRight:2,marginBottom:3,marginLeft:4 }],
  [{ padding:"1rem 2em" },{ paddingTop:17,paddingRight:40,paddingBottom:17,paddingLeft:40 }],
  [{ inset:"1px 2px 3px 4px" },{ top:1,right:2,bottom:3,left:4 }],
  [{ gap:"4px 8px" },{ rowGap:4,columnGap:8 }],
  [{ flex:"1 0 2rem" },{ flexGrow:1,flexShrink:0,flexBasis:34 }],
  [{ width:"25%",height:"40%" },{ width:"25%",height:"40%" }],
  [{ left:"25%",top:"25%" },{ left:50,top:25 }],
  [{ fontSize:"2em",letterSpacing:"0.5em" },{ fontSize:40,letterSpacing:20 }],
  [{ color:"currentColor" },{ color:"#456" }],
  [{ color:"#abc",borderColor:"currentColor" },{ color:"#abc",borderColor:"#abc" }],
  [{ border:"2px solid #123" },{ borderWidth:2,borderColor:"#123" }],
  [{ boxShadow:"0 2px 8px #000" },{ shadowColor:"#000",shadowOpacity:1,shadowRadius:4 }],
  [{ transform:"translate(1rem, 3px) rotate(0.5turn) scale(2)" },{translateX:17,translateY:3,rotateDeg:180,scaleX:2,scaleY:2}],
  [{ aspectRatio:"16 / 9" },{aspectRatio:16/9}],
  [{ fontFamily:"system-ui, sans-serif" },{fontFamily:"system-ui"}],
  [{ color:"hsl(120 100% 50%)" },{color:"#00ff00ff"}],
  [{ color:"rgb(100% 0% 0% / 50%)" },{color:"#ff000080"}],
  [{ color:"#1234" },{color:"#11223344"}],
];
for (const name of "width height minWidth minHeight maxWidth maxHeight top right bottom left margin padding gap borderRadius lineHeight letterSpacing translateX translateY".split(" ")) {
  for (const [value,expected] of [["5px",5],["2rem",34],["1.5em",30],["min(3px, 1rem)",3],
    ["max(3px, 1rem)",17],["clamp(4px, 2rem, 22px)",22]]) {
    cases.push([{[name]:value},{[name]:expected}]);
  }
}
test("CSS table has at least 120 exact input/output pairs", () => {
  assert.ok(cases.length>=120);
  for (const [style,expected] of cases) assert.deepEqual(cssToNative(style,ctx),expected,JSON.stringify(style));
});

test("Chrome canvas sRGB reference bytes, tolerance one channel step", () => {
  for (const [color,dark,bytes] of [
    ["oklch(60% .12 40)",false,[187,101,70,255]],["oklch(70% .1 220)",false,[74,173,201,255]],
    ["oklch(.5 .05 300 / 50%)",false,[104,94,124,128]],
    ["light-dark(#123456,#abcdef)",false,[18,52,86,255]],["light-dark(#123456,#abcdef)",true,[171,205,239,255]],
  ]) {
    const [record] = compileStyleObject(cssToNative({color},{...ctx,dark}));
    bytes.forEach((v,i)=>assert.ok(Math.abs(((record.value >>> (24-8*i)) & 255)-v)<=1,color));
  }
});

test("unsupported values drop and report promptly", () => {
  for (const [name,value] of [["width","calc("],["color","url(x)"],["height",NaN],["padding",""],
    ["width","(".repeat(10000)],["foo",2],["left","10%"],["boxShadow","0 0 red, 1px 2px blue"],
    ["transform","skew(90deg)"],["display","grid"],["objectFit","cover"],["color","rgb(1 2)"]]) {
    const reports = [];
    const start = performance.now();
    const out = cssToNative({[name]:value},{...ctx,width:undefined,onUnknown:n=>reports.push(n)});
    assert.ok(performance.now()-start < 5);
    assert.deepEqual(out,{});
    assert.deepEqual(reports,[name]);
  }
});

test("renderer inherits on mount and update and warns once per file and name", t => {
  const warnings = t.mock.method(console,"warn",()=>{});
  const state = new ProtocolState();
  const page = size => h("div",{style:{fontSize:21,color:"#123456",width:240}},
    h("p",{style:{fontSize:size,marginLeft:"25%",letterSpacing:"1em",color:"currentColor",bogus:1}},"Hi"));
  const app = mountNativeApp(page("2em"),{commit(bytes) {
    const result = state.applyBuffer(bytes);
    return result.ok ? null : result.error;
  }},Reconciler);
  t.after(()=>app.unmount());
  const style = () => [...state.nodes.values()].find(n=>n.inlineStyles.has(56)).inlineStyles;
  assert.equal(style().get(56).value,42);
  assert.equal(style().get(22).value,60);
  assert.equal(style().get(43).value,0x123456ff);
  app.update(page("1rem"));
  assert.equal(style().get(56).value,17);
  assert.equal(warnings.mock.callCount(),1);
  assert.match(warnings.mock.calls[0].arguments.join(" "),/WELT_UNSUPPORTED_CSS css.test.mjs:\d+.*bogus/);
});

test("CSS keywords and sRGB functional colours", () => {
  for (const [value,color] of [["rebeccapurple","#663399"],["aliceblue","#f0f8ff"],
    ["color(srgb 0.5 0 1 / .5)","#8000ff80"],["color(srgb-linear 1 0 0)","#ff0000ff"]]) {
    assert.deepEqual(cssToNative({color:value},ctx),{color});
  }
});
