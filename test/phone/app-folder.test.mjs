import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import * as scan from "../../packages/welt/dist/router/scan.js";
import { compileFromFiles } from "../../packages/welt/dist/router/core/tree.js";
import { loadWeltConfig } from "../../packages/welt/dist/config.js";
import { scaffoldProject } from "../../packages/welt/dist/cli/scaffold.js";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";

function project(t) {
  const root = mkdtempSync(resolve(".phone-app-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const file = (relativePath) => ({ relativePath, file: "app/" + relativePath });
test("platform is selected before bucketing special files", () => {
  for (const stem of [
    "page",
    "_layout",
    "+error",
    "+not-found",
    "+loading",
    "(shop)/settings.sheet",
    "page+server",
  ]) {
    const files = ["", ".native", ".ios", ".web"].map((s) => file(stem + s + ".tsx"));
    for (const [platform, index] of [
      ["web", 3],
      ["ios", 2],
    ]) {
      assert.deepEqual(scan.pickPlatformFiles(files, platform), [{ ...files[0], file: files[index].file }]);
    }
    assert.deepEqual(scan.pickPlatformFiles(files.slice(0, 2), "ios"), [{ ...files[0], file: files[1].file }]);
    assert.deepEqual(scan.pickPlatformFiles([files[3]], "ios"), []);
    assert.deepEqual(scan.pickPlatformFiles([files[1]], "web"), []);
  }
});
for (const template of ["tabs", "full", "shop"])
  test(template + " website tree stays equal", async (t) => {
    const root = template === "shop" ? resolve("examples/shop") : project(t);
    if (template !== "shop") scaffoldProject({ dir: root, template });
    const config = await loadWeltConfig(root);
    const files = readdirSync(join(root, "app"), { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => file(join(d.parentPath, d.name).slice(join(root, "app").length + 1)));
    assert.deepEqual(
      await scan.discoverRouteTree(config),
      compileFromFiles(files, { rootDir: "app", defaultMode: config.web.defaultRenderMode }),
    );
  });
test("app and entry exclude each other", async (t) => {
  const root = project(t);
  await assert.rejects(
    bundlePhone({ app: root, entry: "bad", outFile: join(root, "bad.js") }),
    /entry.*app|app.*entry/,
  );
});
test("12 pages stay lazy, strip server code and choose platform routes and imports", async (t) => {
  const root = project(t),
    outFile = join(root, "phone.mjs");
  mkdirSync(join(root, "app"));
  const write = (name, code) => writeFileSync(join(root, "app", name), code);
  for (let i = 0; i < 12; i++)
    write(
      i === 0 ? "index.tsx" : "p" + i + ".tsx",
      `
    import { readFileSync } from "node:fs";
    import { secret } from "./_private.server";
    import "server-only";
    import value from "./_value";
    export function loader(){return readFileSync("LOADER_SECRET")+secret;}
    export function action(){return "ACTION_SECRET"}
    globalThis.opened?.push(${i});
    export default function Page(){return value}
  `,
    );
  write("_private.server.ts", 'export const secret="PRIVATE_SECRET"');
  write("_layout.tsx", "export default function Layout(){return null}");
  write("api+api.ts", 'export const GET=()=>"API_SECRET"');
  write("_middleware.ts", 'export const middleware=()=>"MIDDLEWARE_SECRET"');
  for (const name of ["plain", "native", "ios", "web"]) {
    const suffix = name === "plain" ? "" : "." + name;
    write("_value" + suffix + ".ts", 'export default "IMPORT_' + name + '"');
    write("special" + suffix + ".tsx", 'export default function Page(){return "PAGE_' + name + '"}');
  }
  write("browser.web.tsx", "export default function Page(){return null}");
  write("phone.native.tsx", "export default function Page(){return null}");
  const config = await loadWeltConfig(root);
  const web = await scan.discoverRouteTree(config);
  assert.equal(web.byId.special.file, "app/special.web.tsx");
  assert.ok(!web.byId.phone);
  await bundlePhone({ app: root, target: "node", outFile });
  assert.doesNotMatch(readFileSync(outFile, "utf8"), /_SECRET|node:fs|server-only/);
  globalThis.opened = [];
  t.after(() => delete globalThis.opened);
  const { tree, modules, webOnly } = await import(outFile);
  assert.ok(tree.byId.phone && !tree.byId.browser);
  assert.ok(webOnly.includes("/browser"));
  assert.equal((await modules.special()).default(), "PAGE_ios");
  assert.equal((await modules.index()).default(), "IMPORT_ios");
  assert.deepEqual(globalThis.opened, [0]);
  await modules.p1();
  assert.deepEqual(globalThis.opened, [0, 1]);
  execFileSync(process.execPath, [resolve("packages/welt/dist/cli/bin.js"), "build"], {
    cwd: root,
    stdio: "pipe",
  });
  const assets = join(root, config.outDir, "client", "assets");
  const js = readdirSync(assets)
    .filter((s) => s.endsWith(".js"))
    .map((s) => readFileSync(join(assets, s), "utf8"))
    .join("");
  assert.match(js, /IMPORT_web/);
  assert.doesNotMatch(js, /(IMPORT|PAGE)_(ios|native)/);
});

test("a package's version for the phone is chosen by its condition", async (t) => {
  const root = project(t);
  const kit = join(root, "node_modules/kit");
  mkdirSync(kit, { recursive: true });
  mkdirSync(join(root, "app"));
  const file = (name) => writeFileSync(join(kit, name + ".js"), `export const from = "KIT_${name}"`);
  ["phone", "browser", "node", "plain"].forEach(file);
  const exports = { "welt-native": "./phone.js", browser: "./browser.js", node: "./node.js", default: "./plain.js" };
  writeFileSync(join(kit, "package.json"), JSON.stringify({ name: "kit", type: "module", exports }));
  writeFileSync(join(root, "app/index.tsx"), 'import { from } from "kit"; export default () => from');
  for (const target of ["phone", "node"]) {
    const outFile = join(root, target + ".mjs");
    await bundlePhone({ app: root, target, outFile });
    assert.deepEqual(readFileSync(outFile, "utf8").match(/KIT_\w+/g), ["KIT_phone"]);
  }
});

test("phone accepts client-only and refuses server-only in a client component", async (t) => {
  const root = project(t);
  mkdirSync(join(root, "app"));
  const outFile = join(root, "phone.mjs");
  const page = join(root, "app/index.tsx");
  writeFileSync(page, 'import "client-only"; export default () => null');
  await bundlePhone({ app: root, target: "node", outFile });
  writeFileSync(page, 'import "server-only"; export default () => null');
  await assert.rejects(bundlePhone({ app: root, target: "node", outFile }), /WELT_ERR_SERVER_LEAK/);
  assert.throws(
    () =>
      execFileSync(process.execPath, [resolve("packages/welt/dist/cli/bin.js"), "build"], {
        cwd: root,
        stdio: "pipe",
      }),
    /WELT_ERR_SERVER_LEAK.*Server-only module "server-only" cannot be imported into client code/,
  );
});
test("a linked package outside the project draws with the project's own Welt", async (t) => {
  const root = project(t), kit = mkdtempSync(join(tmpdir(), "welt-linked-kit-"));
  t.after(() => rmSync(kit, { recursive: true, force: true }));
  writeFileSync(join(kit, "package.json"), JSON.stringify({ name: "kit", type: "module", exports: "./kit.js" }));
  writeFileSync(join(kit, "kit.js"), 'import { View } from "welt/native"; export const Kit = View;');
  mkdirSync(join(root, "node_modules"));
  mkdirSync(join(root, "app"));
  symlinkSync(kit, join(root, "node_modules/kit"));
  writeFileSync(join(root, "app/index.tsx"), 'import { Kit } from "kit"; export default () => <Kit />');
  const outFile = join(root, "phone.mjs");
  await bundlePhone({ app: root, outFile });
  assert.doesNotMatch(readFileSync(outFile, "utf8"), /from "welt/);
});
