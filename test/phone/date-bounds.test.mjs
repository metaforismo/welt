import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import Reconciler from "react-reconciler";
import { mountNativeApp } from "welt/native";
import { ProtocolState } from "../../packages/protocol/dist/index.js";

test("date bounds use the same local milliseconds as the submitted value", t => {
  const state = new ProtocolState();
  const app = mountNativeApp(h("input",{type:"date",min:"2030-01-02",max:"2030-02-01"}),{
    commit(buffer) {
      const result = state.applyBuffer(buffer);
      return result.ok ? null : result.error;
    }
  },Reconciler);
  t.after(()=>app.unmount());
  const props = [...state.nodes.values()][0].props;
  assert.equal(props.min,new Date(2030,0,2).getTime());
  assert.equal(props.max,new Date(2030,1,1).getTime());
  assert.equal(props.value ?? null,null);
});
