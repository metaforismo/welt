import { existsSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const wasmPath = resolve(repoRoot, "crates/layout/dist/welt_layout.wasm");

function findChrome() {
  const candidates = [
    process.env.CHROME,
    process.env.WELT_BROWSER,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  for (const bin of ["google-chrome", "chromium", "chromium-browser"]) {
    const res = spawnSync("which", [bin], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const first = res.status === 0 ? res.stdout.trim().split(/\r?\n/)[0] : "";
    if (first && existsSync(first)) return first;
  }
  return null;
}

const chromeBin = findChrome();

const TREE_COUNT = Number(process.env.WELT_FLEX_TREES ?? 2000);
const MAX_DIFF_PX = 0.5;

// Seeded xorshift32 PRNG
function makeRng(seed) {
  let s = seed >>> 0;
  return {
    u32() {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return s >>> 0;
    },
    pick(arr) {
      return arr[this.u32() % arr.length];
    },
    int(min, max) {
      return min + (this.u32() % (max - min + 1));
    },
    chance(p) {
      return (this.u32() / 0xffffffff) < p;
    },
  };
}

const FLEX_DIRS = ["row", "row-reverse", "column", "column-reverse"];
const FLEX_WRAPS = ["nowrap", "wrap", "wrap-reverse"];
const JUSTIFIES = ["flex-start", "flex-end", "center", "space-between", "space-around", "space-evenly"];
const ALIGNS = ["stretch", "flex-start", "flex-end", "center"];
const ALIGN_SELF = ["auto", "stretch", "flex-start", "flex-end", "center"];
const ALIGN_CONTENTS = ["stretch", "flex-start", "flex-end", "center", "space-between", "space-around", "space-evenly"];

function randomDim(rng, opts = {}) {
  const { allowAuto = true, allowPct = true, min = 10, max = 140 } = opts;
  const r = rng.u32() % 100;
  if (allowAuto && r < 45) return { unit: 0, value: 0 };
  if (allowPct && r < 68) return { unit: 2, value: rng.pick([15, 20, 25, 33, 50, 75, 100]) };
  return { unit: 1, value: rng.int(min, max) };
}

function randomPad(rng) {
  if (!rng.chance(0.45)) return { unit: 1, value: 0 };
  return { unit: 1, value: rng.pick([0, 4, 8, 12, 16]) };
}

function randomMargin(rng, allowAuto = true) {
  const r = rng.u32() % 100;
  if (r < 65) return { unit: 1, value: 0 };
  if (allowAuto && r < 75) return { unit: 0, value: 0 }; // auto
  return { unit: 1, value: rng.pick([4, 8, 10, 14]) };
}

function generateTree(rng, treeIdx) {
  const rootW = rng.pick([320, 360, 390, 400, 420, 480]);
  const rootH = rng.pick([260, 320, 400, 480, 560]);
  let nextId = 0;

  function makeNode(depth, isRoot) {
    const id = nextId++;
    const isLeaf = !isRoot && (depth >= 3 || (depth >= 2 && rng.chance(0.65)));
    const isAbs = !isRoot && depth === 1 && rng.chance(0.1);
    const hidden = !isRoot && rng.chance(0.04);

    const style = {
      display: hidden ? 2 : 0, // 0=flex, 2=none
      position: isAbs ? 1 : 0,
      flexDirection: rng.u32() % 4,
      flexWrap: isRoot || !isLeaf ? rng.pick([0, 0, 1, 2]) : 0,
      justifyContent: rng.u32() % 6,
      alignItems: 1 + (rng.u32() % 4), // 1..4 (stretch, start, end, center)
      alignSelf: isRoot ? 0 : rng.u32() % 5, // 0..4
      alignContent: rng.u32() % 7,
      boxSizing: rng.chance(0.8) ? 0 : 1, // border-box or content-box
      overflow: rng.chance(0.5) ? 1 : 0, // hidden or visible
      direction: isRoot && rng.chance(0.12) ? 1 : 0, // ltr or rtl
      order: !isRoot && rng.chance(0.2) ? rng.int(-2, 2) : 0,
      flexGrow: !isRoot && !isAbs && rng.chance(0.35) ? rng.pick([0, 0.5, 1, 2, 3]) : 0,
      flexShrink: !isRoot && !isAbs ? rng.pick([0, 1, 1, 2]) : 1,
      flexBasis: !isRoot && !isAbs && rng.chance(0.3) ? randomDim(rng, { allowAuto: false, allowPct: true, min: 20, max: 120 }) : { unit: 0, value: 0 },
      width: isRoot ? { unit: 1, value: rootW } : randomDim(rng, { allowAuto: !isLeaf || rng.chance(0.35), min: 16, max: 130 }),
      height: isRoot ? { unit: 1, value: rootH } : randomDim(rng, { allowAuto: !isLeaf || rng.chance(0.35), min: 16, max: 110 }),
      minWidth: !isRoot && rng.chance(0.15) ? { unit: 1, value: rng.pick([10, 24, 40]) } : { unit: 0, value: 0 },
      minHeight: !isRoot && rng.chance(0.15) ? { unit: 1, value: rng.pick([10, 24, 40]) } : { unit: 0, value: 0 },
      maxWidth: !isRoot && rng.chance(0.15) ? { unit: 1, value: rng.pick([80, 140, 200]) } : { unit: 0, value: 0 },
      maxHeight: !isRoot && rng.chance(0.15) ? { unit: 1, value: rng.pick([60, 100, 160]) } : { unit: 0, value: 0 },
      aspectRatio: !isRoot && isLeaf && rng.chance(0.08) ? rng.pick([0.5, 1, 1.5, 2]) : 0,
      margin: [
        randomMargin(rng, !isRoot && !isAbs),
        randomMargin(rng, !isRoot && !isAbs),
        randomMargin(rng, !isRoot && !isAbs),
        randomMargin(rng, !isRoot && !isAbs),
      ],
      padding: [randomPad(rng), randomPad(rng), randomPad(rng), randomPad(rng)],
      border: rng.chance(0.25)
        ? [rng.pick([0, 1, 2]), rng.pick([0, 1, 2]), rng.pick([0, 1, 2]), rng.pick([0, 1, 2])]
        : [0, 0, 0, 0],
      inset: isAbs
        ? [
            rng.chance(0.7) ? { unit: 1, value: rng.int(0, 30) } : { unit: 0, value: 0 },
            rng.chance(0.4) ? { unit: 1, value: rng.int(0, 30) } : { unit: 0, value: 0 },
            rng.chance(0.4) ? { unit: 1, value: rng.int(0, 30) } : { unit: 0, value: 0 },
            rng.chance(0.7) ? { unit: 1, value: rng.int(0, 30) } : { unit: 0, value: 0 },
          ]
        : [
            { unit: 0, value: 0 },
            { unit: 0, value: 0 },
            { unit: 0, value: 0 },
            { unit: 0, value: 0 },
          ],
      rowGap: rng.chance(0.45) ? { unit: 1, value: rng.pick([0, 4, 8, 12]) } : { unit: 1, value: 0 },
      columnGap: rng.chance(0.45) ? { unit: 1, value: rng.pick([0, 4, 8, 12]) } : { unit: 1, value: 0 },
    };

    // Keep direction inherited from parent when not root so CSS and Rust agree without inheritance divergence
    if (!isRoot) style.direction = -1; // -1 = inherit from parent

    const children = [];
    if (!isLeaf && !hidden) {
      const childCount = isRoot ? rng.int(2, 6) : rng.int(1, 3);
      for (let i = 0; i < childCount; i++) {
        children.push(makeNode(depth + 1, false));
      }
    }
    return { id, style, children };
  }

  return { treeIdx, rootW, rootH, root: makeNode(0, true) };
}

function writeStyleToWasm(mem, ptr, s, inheritedDir) {
  const dv = new DataView(mem.buffer, ptr, 212);
  const dir = s.direction === -1 ? inheritedDir : s.direction;
  dv.setUint8(0, s.display);
  dv.setUint8(1, s.position);
  dv.setUint8(2, s.flexDirection);
  dv.setUint8(3, s.flexWrap);
  dv.setUint8(4, s.justifyContent);
  dv.setUint8(5, s.alignItems);
  dv.setUint8(6, s.alignSelf);
  dv.setUint8(7, s.alignContent);
  dv.setUint8(8, s.boxSizing);
  dv.setUint8(9, s.overflow);
  dv.setUint8(10, dir);
  dv.setUint8(11, 0);
  dv.setInt32(12, s.order, true);
  dv.setFloat32(16, s.flexGrow, true);
  dv.setFloat32(20, s.flexShrink, true);

  const writeDim = (off, d) => {
    dv.setUint8(off, d.unit);
    dv.setUint8(off + 1, 0);
    dv.setUint8(off + 2, 0);
    dv.setUint8(off + 3, 0);
    dv.setFloat32(off + 4, d.value, true);
  };
  writeDim(24, s.flexBasis);
  writeDim(32, s.width);
  writeDim(40, s.height);
  writeDim(48, s.minWidth);
  writeDim(56, s.minHeight);
  writeDim(64, s.maxWidth);
  writeDim(72, s.maxHeight);
  dv.setFloat32(80, s.aspectRatio, true);
  for (let i = 0; i < 4; i++) writeDim(84 + i * 8, s.margin[i]);
  for (let i = 0; i < 4; i++) writeDim(116 + i * 8, s.padding[i]);
  for (let i = 0; i < 4; i++) dv.setFloat32(148 + i * 4, s.border[i], true);
  for (let i = 0; i < 4; i++) writeDim(164 + i * 8, s.inset[i]);
  writeDim(196, s.rowGap);
  writeDim(204, s.columnGap);
}

async function computeWasmTrees(trees) {
  const wasmBytes = readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(wasmBytes, {
    env: {
      welt_measure_leaf(_lo, _hi, _mw, _wm, _mh, _hm, outPtr) {
        const view = new Float32Array(instance.exports.memory.buffer, outPtr, 2);
        view[0] = 0;
        view[1] = 0;
      },
    },
  });
  const ex = instance.exports;
  if (ex.welt_style_byte_size() !== 212) {
    throw new Error(`Unexpected WeltStyle byte size: ${ex.welt_style_byte_size()}`);
  }
  const treePtr = ex.welt_layout_tree_new();
  const stylePtr = ex.welt_alloc(212);
  const rectPtr = ex.welt_alloc(16);
  const childBufPtr = ex.welt_alloc(64 * 4);

  const t0 = performance.now();
  const allBoxes = [];

  for (const t of trees) {
    ex.welt_layout_tree_clear(treePtr);
    const idMap = new Map();

    const addRec = (node, inheritedDir) => {
      const dir = node.style.direction === -1 ? inheritedDir : node.style.direction;
      writeStyleToWasm(ex.memory, stylePtr, node.style, dir);
      const wasmId = ex.welt_layout_add_node(treePtr, BigInt(node.id), stylePtr, 0);
      idMap.set(node.id, wasmId);
      const childWasmIds = node.children.map((c) => addRec(c, dir));
      if (childWasmIds.length > 0) {
        const arr = new Uint32Array(ex.memory.buffer, childBufPtr, childWasmIds.length);
        for (let i = 0; i < childWasmIds.length; i++) arr[i] = childWasmIds[i];
        ex.welt_layout_set_children(treePtr, wasmId, childBufPtr, childWasmIds.length);
      }
      return wasmId;
    };

    const rootWasmId = addRec(t.root, t.root.style.direction);
    ex.welt_layout_compute_wasm(treePtr, rootWasmId, t.rootW, t.rootH);

    ex.welt_layout_read_abs_rect(treePtr, rootWasmId, rectPtr);
    const rf = new Float32Array(ex.memory.buffer, rectPtr, 4);
    const rootOriginX = rf[0];
    const rootOriginY = rf[1];

    const boxes = [];
    const collect = (node) => {
      const wid = idMap.get(node.id);
      ex.welt_layout_read_abs_rect(treePtr, wid, rectPtr);
      const f = new Float32Array(ex.memory.buffer, rectPtr, 4);
      if (node.style.display === 2) {
        boxes.push([0, 0, 0, 0]);
      } else {
        boxes.push([f[0] - rootOriginX, f[1] - rootOriginY, f[2], f[3]]);
      }
      for (const c of node.children) collect(c);
    };
    collect(t.root);
    allBoxes.push(boxes);
  }

  const wasmMs = performance.now() - t0;
  ex.welt_free(stylePtr, 212);
  ex.welt_free(rectPtr, 16);
  ex.welt_free(childBufPtr, 64 * 4);
  ex.welt_layout_tree_free(treePtr);
  return { allBoxes, wasmMs };
}

function buildHtmlHarness(trees) {
  const payload = JSON.stringify(trees);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; background: #fff; }
  #stage { position: relative; width: 1000px; height: 1000px; }
</style>
</head>
<body>
<div id="stage"></div>
<script>
const FLEX_DIRS = ${JSON.stringify(FLEX_DIRS)};
const FLEX_WRAPS = ${JSON.stringify(FLEX_WRAPS)};
const JUSTIFIES = ${JSON.stringify(JUSTIFIES)};
const ALIGNS = ["auto", "stretch", "flex-start", "flex-end", "center", "baseline"];
const ALIGN_CONTENTS = ${JSON.stringify(ALIGN_CONTENTS)};

function dimCss(d) {
  if (d.unit === 0) return "auto";
  if (d.unit === 1) return d.value + "px";
  return d.value + "%";
}

function applyStyle(el, s) {
  const st = el.style;
  st.display = s.display === 2 ? "none" : "flex";
  st.position = s.position === 1 ? "absolute" : "relative";
  st.flexDirection = FLEX_DIRS[s.flexDirection];
  st.flexWrap = FLEX_WRAPS[s.flexWrap];
  st.justifyContent = JUSTIFIES[s.justifyContent];
  st.alignItems = ALIGNS[s.alignItems];
  st.alignSelf = ALIGNS[s.alignSelf];
  st.alignContent = ALIGN_CONTENTS[s.alignContent];
  st.boxSizing = s.boxSizing === 1 ? "content-box" : "border-box";
  st.overflow = s.overflow === 1 ? "hidden" : "visible";
  if (s.direction !== -1) st.direction = s.direction === 1 ? "rtl" : "ltr";
  st.order = String(s.order);
  st.flexGrow = String(s.flexGrow);
  st.flexShrink = String(s.flexShrink);
  st.flexBasis = dimCss(s.flexBasis);
  st.width = dimCss(s.width);
  st.height = dimCss(s.height);
  if (s.minWidth.unit !== 0) st.minWidth = dimCss(s.minWidth);
  if (s.minHeight.unit !== 0) st.minHeight = dimCss(s.minHeight);
  if (s.maxWidth.unit !== 0) st.maxWidth = dimCss(s.maxWidth);
  if (s.maxHeight.unit !== 0) st.maxHeight = dimCss(s.maxHeight);
  if (s.aspectRatio > 0) st.aspectRatio = String(s.aspectRatio);
  st.marginTop = dimCss(s.margin[0]);
  st.marginRight = dimCss(s.margin[1]);
  st.marginBottom = dimCss(s.margin[2]);
  st.marginLeft = dimCss(s.margin[3]);
  st.paddingTop = dimCss(s.padding[0]);
  st.paddingRight = dimCss(s.padding[1]);
  st.paddingBottom = dimCss(s.padding[2]);
  st.paddingLeft = dimCss(s.padding[3]);
  st.borderStyle = "solid";
  st.borderColor = "transparent";
  st.borderTopWidth = s.border[0] + "px";
  st.borderRightWidth = s.border[1] + "px";
  st.borderBottomWidth = s.border[2] + "px";
  st.borderLeftWidth = s.border[3] + "px";
  if (s.inset[0].unit !== 0) st.top = dimCss(s.inset[0]);
  if (s.inset[1].unit !== 0) st.right = dimCss(s.inset[1]);
  if (s.inset[2].unit !== 0) st.bottom = dimCss(s.inset[2]);
  if (s.inset[3].unit !== 0) st.left = dimCss(s.inset[3]);
  st.rowGap = dimCss(s.rowGap);
  st.columnGap = dimCss(s.columnGap);
}

const trees = ${payload};
const stage = document.getElementById("stage");
const results = [];

for (let i = 0; i < trees.length; i++) {
  const t = trees[i];
  const els = [];
  const build = (node) => {
    const el = document.createElement("div");
    applyStyle(el, node.style);
    els.push(el);
    for (const c of node.children) el.appendChild(build(c));
    return el;
  };
  const rootEl = build(t.root);
  stage.textContent = "";
  stage.appendChild(rootEl);
  const rootRect = rootEl.getBoundingClientRect();
  const boxes = els.map((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0 && getComputedStyle(el).display === "none") {
      return [0, 0, 0, 0];
    }
    return [r.left - rootRect.left, r.top - rootRect.top, r.width, r.height];
  });
  results.push(boxes);
}

fetch("/report", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(results),
}).then(() => { document.title = "DONE"; });
</script>
</body>
</html>`;
}

async function runChrome(trees) {
  const html = buildHtmlHarness(trees);
  const profileDir = mkdtempSync(join(tmpdir(), "welt-chrome-"));

  return new Promise((resolvePromise, rejectPromise) => {
    let chromeProc = null;
    let settled = false;
    const stopAndRemove = async () => {
      try { server.close(); } catch {}
      if (chromeProc && chromeProc.exitCode === null && chromeProc.signalCode === null) {
        const exited = new Promise((done) => chromeProc.once("exit", () => done()));
        try {
          if (process.platform !== "win32" && chromeProc.pid) {
            process.kill(-chromeProc.pid, "SIGTERM");
          } else {
            chromeProc.kill("SIGTERM");
          }
        } catch {}
        const timer = setTimeout(() => {
          if (chromeProc.exitCode === null && chromeProc.signalCode === null) {
            try {
              if (process.platform !== "win32" && chromeProc.pid) {
                process.kill(-chromeProc.pid, "SIGKILL");
              } else {
                chromeProc.kill("SIGKILL");
              }
            } catch {}
          }
        }, 5_000);
        timer.unref();
        await Promise.race([exited, new Promise((r) => setTimeout(r, 7_000))]);
        clearTimeout(timer);
      }
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
          return;
        } catch (err) {
          if (err && (err.code === "ENOTEMPTY" || err.code === "EBUSY" || err.code === "EPERM")) {
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          break;
        }
      }
    };
    const finishOk = (parsed) => {
      if (settled) return;
      settled = true;
      void stopAndRemove().then(() => resolvePromise(parsed));
    };
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      void stopAndRemove().then(() => rejectPromise(err));
    };

    const server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      if (req.method === "POST" && req.url === "/report") {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("ok");
          finishOk(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}/`;
      chromeProc = spawn(
        chromeBin,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          `--user-data-dir=${profileDir}`,
          "--window-size=1200,1200",
          url,
        ],
        { stdio: ["ignore", "ignore", "pipe"], detached: process.platform !== "win32" },
      );
      let stderr = "";
      chromeProc.stderr.on("data", (d) => { stderr += d.toString(); });
      chromeProc.on("error", (err) => finishErr(err));
      chromeProc.on("exit", (code) => {
        finishErr(new Error(`Chrome exited early with code ${code}: ${stderr.slice(0, 500)}`));
      });
      setTimeout(() => {
        finishErr(new Error("Chrome layout test timed out after 45s"));
      }, 45_000).unref();
    });
  });
}

async function main() {
  if (!existsSync(wasmPath)) {
    console.log("SKIPPED: crates/layout/dist/welt_layout.wasm is missing. Run: npm run build:layout");
    return;
  }
  if (!chromeBin) {
    console.log("SKIPPED: Chrome or Chromium is not installed. Set CHROME=/path/to/chrome, then run: node test/phone/layout-chrome.test.mjs");
    return;
  }
  const rng = makeRng(0x574c5401);
  const trees = [];
  for (let i = 0; i < TREE_COUNT; i++) {
    trees.push(generateTree(rng, i));
  }

  const { allBoxes: wasmBoxes, wasmMs } = await computeWasmTrees(trees);
  const tChrome = performance.now();
  const chromeBoxes = await runChrome(trees);
  const chromeMs = performance.now() - tChrome;

  let totalBoxes = 0;
  let overLimitBoxes = 0;
  let overLimitTrees = 0;
  let maxDiff = 0;
  const worst = [];

  for (let i = 0; i < trees.length; i++) {
    const wb = wasmBoxes[i];
    const cb = chromeBoxes[i];
    let treeBad = false;
    for (let j = 0; j < wb.length; j++) {
      totalBoxes++;
      const w = wb[j];
      const c = cb[j];
      const dx = Math.abs(w[0] - c[0]);
      const dy = Math.abs(w[1] - c[1]);
      const dw = Math.abs(w[2] - c[2]);
      const dh = Math.abs(w[3] - c[3]);
      const d = Math.max(dx, dy, dw, dh);
      if (d > maxDiff) maxDiff = d;
      if (d > MAX_DIFF_PX) {
        overLimitBoxes++;
        treeBad = true;
        if (worst.length < 15) {
          worst.push({ tree: i, node: j, diff: Number(d.toFixed(3)), wasm: w.map((v) => Number(v.toFixed(2))), chrome: c.map((v) => Number(v.toFixed(2))) });
        }
      }
    }
    if (treeBad) overLimitTrees++;
  }

  if (process.env.WELT_DEBUG_TREE) {
    const dumpTree = (idx) => {
      const t = trees[idx];
      const lines = [];
      const flat = [];
      const walk = (n, depth) => {
        const j = flat.length;
        flat.push(n);
        const w = wasmBoxes[idx][j];
        const c = chromeBoxes[idx][j];
        const d = Math.max(Math.abs(w[0]-c[0]), Math.abs(w[1]-c[1]), Math.abs(w[2]-c[2]), Math.abs(w[3]-c[3]));
        const mark = d > MAX_DIFF_PX ? " <-- DIFF " + d.toFixed(2) : "";
        lines.push(`${"  ".repeat(depth)}#${j} wasm=[${w.map(v=>v.toFixed(2))}] chrome=[${c.map(v=>v.toFixed(2))}]${mark} style=${JSON.stringify(n.style)}`);
        for (const ch of n.children) walk(ch, depth + 1);
      };
      walk(t.root, 0);
      console.error(`\n=== TREE ${idx} (${t.rootW}x${t.rootH}) ===\n${lines.join("\n")}`);
    };
    const seen = new Set();
    for (const w of worst) {
      if (!seen.has(w.tree) && seen.size < 3) {
        seen.add(w.tree);
        dumpTree(w.tree);
      }
    }
  }
  const summary = {
    trees: trees.length,
    totalBoxes,
    wasmMs: Number(wasmMs.toFixed(2)),
    chromeMs: Number(chromeMs.toFixed(2)),
    maxDiffPx: Number(maxDiff.toFixed(4)),
    overLimitBoxes,
    overLimitTrees,
    pass: maxDiff < MAX_DIFF_PX,
    worst,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (overLimitBoxes > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
