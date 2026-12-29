import test from "node:test";
import assert from "node:assert/strict";
import { cssToNative } from "../../packages/welt/dist/native/css.js";

test("physical and logical sides share one border color", () => {
  const warnings = [];
  const css = style => cssToNative(style, { onUnknown: name => warnings.push(name) });
  for (const [name, side] of Object.entries({ Top:"Top", Right:"Right", Bottom:"Bottom", Left:"Left",
    InlineStart:"Left", InlineEnd:"Right", BlockStart:"Top", BlockEnd:"Bottom" })) {
    assert.deepEqual(css({["border"+name]:"3px solid #123"}), {["border"+side+"Width"]:3,borderColor:"#123"});
  }
  assert.equal(css({direction:"rtl",borderInlineStart:"1px solid red"}).borderRightWidth,1);
  assert.deepEqual(css({borderStyle:"none"}),{borderWidth:0});
  assert.deepEqual(css({borderStyle:"solid"}),{});
  assert.equal(warnings.length,0);
  assert.equal(css({borderLeft:"1px solid #abc",borderTop:"2px solid #def"}).borderColor,"#abc");
  assert.equal(warnings.length,1);
  for (const style of ["dashed","dotted"]) {
    assert.equal(css({borderRight:"1px "+style+" red"}).borderRightWidth,1);
  }
  assert.equal(warnings.length,3);
});
