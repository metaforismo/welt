import test from "node:test";
import assert from "node:assert/strict";
import { compileStyleObject } from "welt/native";
import { cssToNative } from "../../packages/welt/dist/native/css.js";

for (const [boxShadow,shadowColor,shadowOffsetX,shadowOffsetY,shadowRadius,warnings=0] of [
  ["0 0 red, 1px 2px blue","blue",1,2,0,1],
  ["1px 2px","#456",1,2,0],
  ["red -3px 4px 8px","red",-3,4,4],
  ["0 0 4px 1px blue","blue",0,0,2,1],
  ["1px 1px 0 0 red","red",1,1,0],
  ["0 0 6px red, 9px 9px blue","red",0,0,3,1],
  ["-1px 0 red, 0 1px blue","red",-1,0,0,1],
  ["0 0 rgb(1,2,3)","#010203ff",0,0,0],
  ["inset 0 0 red, 0 0 blue","blue",0,0,0,1],
  ["none",null],["0 0 -2px",undefined,0,0,0,1],["inset 1px 2px",null,0,0,0,1],
]) test(boxShadow,()=>{
  const reports=[];
  const out=cssToNative({boxShadow},{color:"#456",onUnknown:k=>reports.push(k)});
  assert.deepEqual(out,shadowColor===null?{shadowOpacity:0}:shadowColor===undefined?{}:
    {shadowOpacity:1,shadowColor,shadowOffsetX,shadowOffsetY,shadowRadius});
  assert.equal(reports.length,warnings);
  if (shadowColor) assert.deepEqual(compileStyleObject(out).filter(r=>r.propId>=62),
    [{propId:62,tag:1,value:shadowOffsetX},{propId:63,tag:1,value:shadowOffsetY}]);
});
