import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, createRef } from "react";
import Reconciler from "react-reconciler";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mountNativeApp, createSimulatorSession, setNativeEnvironment } from "welt/native";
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
const img = (p) => h("img", { id: "i", src: "/pic", alt: "Photo", ...p });
for (const [objectFit, mode] of Object.entries({
  cover: "cover",
  contain: "contain",
  fill: "stretch",
  none: "center",
  "scale-down": "contain",
}))
  test("fit " + objectFit, (t) => {
    const { get } = mount(t, img({ style: { objectFit } }));
    assert.equal(get("i").props.resizeMode, mode);
  });
test("image frame and ratio stay fixed after load", async (t) => {
  const s = await screen(t, img({ width: 200, height: 100, style: { width: 120 }, loading: "lazy" }));
  const frame = () => s.describe().elements[0].frame;
  const before = { ...frame() };
  assert.deepEqual([before.width, before.height], [120, 60]);
  s.update(img({ width: 200, height: 100, style: { width: 120 }, src: "/loaded" }));
  assert.deepEqual(frame(), before);
  const { get, send } = mount(t, img({ width: 200, height: 100, onLoad: () => {} }));
  const styles = [...get("i").inlineStyles];
  send("i", "load");
  assert.deepEqual([...get("i").inlineStyles], styles);
});
test("alt rules, default fill and source", (t) => {
  const log = t.mock.method(console, "warn", () => {});
  const { get } = mount(
    t,
    h("div", null, img({}), img({ alt: "", id: "empty" }), img({ alt: undefined }), img({ alt: undefined })),
  );
  const p = get("i").props;
  assert.deepEqual(
    [p.source, p.resizeMode, p.accessibilityLabel, p.accessibilityRole],
    ["/pic", "stretch", "Photo", "image"],
  );
  assert.equal(get("empty").props.accessibilityHidden, true);
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments.join(" "), /html-media.test.mjs:\d+.*alt/);
});
test("srcSet densities, px and vw width candidates", (t) => {
  setNativeEnvironment({ window: { width: 400, height: 800, scale: 2 } });
  const { get, app } = mount(t, img({ srcSet: "/two 2x, /three 3x" }));
  assert.equal(get("i").props.source, "/two");
  setNativeEnvironment({ window: { width: 400, height: 800, scale: 3 } });
  assert.equal(get("i").props.source, "/three");
  for (const sizes of ["25vw", "100px"]) {
    app.update(img({ sizes, srcSet: "/small 200w, /ok 320w, /big 800w" }));
    assert.equal(get("i").props.source, "/ok");
  }
});
test("picture follows dark, skips SVG and checks width", (t) => {
  setNativeEnvironment({ colorScheme: "light" });
  const { get } = mount(
    t,
    h(
      "picture",
      null,
      h("source", { type: "image/svg+xml", srcSet: "/no" }),
      h("source", { media: "(prefers-color-scheme: dark)", type: "image/webp", srcSet: "/dark" }),
      h("source", { media: "(max-width: 100px)", srcSet: "/small" }),
      h("source", { media: "(min-width: 300px)", srcSet: "/light" }),
      img({}),
    ),
  );
  assert.equal(get("i").props.source, "/light");
  setNativeEnvironment({ colorScheme: "dark" });
  assert.equal(get("i").props.source, "/dark");
});
test("figure has a footnote caption", (t) => {
  const { get } = mount(t, h("figure", null, img({}), h("figcaption", { id: "c" }, "Caption")));
  assert.equal(get("c").props.textStyle, "footnote");
  assert.equal(get("c").inlineStyles.get(51).value, 13);
});
for (const tag of ["video", "audio"])
  test(tag + " play pause seek and unmount", async (t) => {
    const ref = createRef(),
      events = [];
    const s = await screen(
      t,
      h(tag, {
        id: "player",
        ref,
        src: "/movie",
        controls: true,
        onPlay: () => events.push("play"),
        onPause: () => events.push("pause"),
      }),
    );
    const player = ref.current;
    const info = () => s.describe().elements.find((n) => n.testID === "player");
    if (tag === "audio") assert.equal(info().frame.height, 44);
    player.play();
    assert.equal(info().value, "playing 0");
    player.currentTime = 12;
    assert.equal(info().value, "playing 12");
    player.pause();
    assert.equal(info().value, "paused 12");
    assert.deepEqual(events, ["play", "pause"]);
    player.play();
    s.update(null);
    assert.equal(player.paused, true);
    assert.equal(ref.current, null);
  });
test("metadata, poster until first frame, time, ended and error", (t) => {
  const ref = createRef(),
    events = [];
  const { get, state, send } = mount(
    t,
    h("video", {
      id: "v",
      ref,
      src: "/movie",
      poster: "/still",
      autoPlay: true,
      muted: true,
      controls: true,
      onLoadedMetadata: () => events.push("metadata"),
      onTimeUpdate: () => events.push("time"),
      onEnded: () => events.push("ended"),
      onError: () => events.push("error"),
    }),
  );
  const p = get("v").props;
  assert.deepEqual([p.source, p.paused, p.muted, p.controls, p.loop], ["/movie", false, true, true, false]);
  const poster = () => [...state.nodes.values()].some((n) => n.kind === 3 && n.props.source === "/still");
  assert.ok(poster());
  send("v", "action", { event: "firstFrame" });
  assert.ok(!poster());
  send("v", "action", { event: "loadedmetadata", duration: 20 });
  send("v", "action", { event: "timeupdate", currentTime: 8 });
  send("v", "action", { event: "ended" });
  send("v", "error");
  assert.deepEqual(events, ["metadata", "time", "ended", "error"]);
  assert.deepEqual([ref.current.duration, ref.current.ended], [20, true]);
});
test("audio controls and hidden audio", async (t) => {
  const s = await screen(
    t,
    h("div", null, h("audio", { src: "/song", controls: true }), h("audio", { src: "/quiet" })),
  );
  const elements = s.describe().elements;
  assert.equal(elements.filter((n) => n.kind === "Video").length, 1);
  for (const kind of ["Button", "ProgressView", "Text"]) assert.ok(elements.some((n) => n.kind === kind));
  assert.ok(s.tap("Play").ok);
  assert.ok(s.describe().elements.some((n) => n.value === "playing 0"));
});
test("non-media bytes unchanged", (t) => {
  const { bytes } = mount(t, h("section", null, h("p", null, "Plain")));
  assert.equal(
    createHash("sha256").update(bytes[0]).digest("hex"),
    "e9f3350ecadc41f82dc6d1b59dc87caff5bf64570bc4c1043a4bbc443aa70d7f",
  );
});
