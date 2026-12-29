import test from "node:test";
import assert from "node:assert/strict";
import * as ios from "../../packages/welt/dist/native/cli-ios.js";
import { openAddress } from "../../packages/welt/dist/native/phone-router.js";

test("address configuration leaves an unconfigured project alone",()=>{
  assert.equal(ios.addressFiles("<dict></dict>",{}),undefined);
});
test("scheme and universal domains go into different files",()=>{
  const files=ios.addressFiles("<dict></dict>",{scheme:"shop",domains:["shop.example"]});
  assert.match(files.plist,/CFBundleURLSchemes.*<string>shop<\/string>/);
  assert.match(files.entitlements,/applinks:shop.example/);
});
for (const scheme of ["javascript","file","data","https","x</string>"]) test("reject "+scheme,()=>{
  assert.throws(()=>ios.addressFiles("<dict></dict>",{scheme}),/scheme/);
});
test("reject a foreign universal link",()=>{
  assert.equal(openAddress("https://else.example/items/3",{domains:["shop.example"]}),null);
});
