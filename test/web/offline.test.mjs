import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launchChrome } from "./chrome.mjs";
import { loadWeltConfig } from "welt/config";
import { buildProject } from "../../packages/welt/dist/vite/build.js";
import { startBuiltServer } from "../../packages/welt/dist/deploy/node.js";
import { bundlePhone } from "../../packages/welt/dist/native/bundle.js";

function fixture(t) {
  const root = mkdtempSync(resolve(".offline-web-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "app"));
  writeFileSync(
    join(root, "welt.config.ts"),
    `
    import {defineConfig} from "welt/config";
    export default defineConfig({phone:{appStoreId:"123456"}});`,
  );
  writeFileSync(
    join(root, "app/index+server.tsx"),
    `
    import {useOffline} from "welt";
    import type {RouteModule} from "welt/client";
    export const phoneCache=true;
    export const phoneData=2;
    const options:RouteModule={phoneCache,phoneData};
    export default function Page(){
      const state=useOffline();
      const savedAt:number|undefined=state.savedAt;
      if(typeof window!=="undefined") {
        const w=window as Window & {states?:typeof state[]};
        (w.states??=[]).push(state);
      }
      return <main>List{state.offline && <p>Offline</p>}</main>
    }`,
  );
  return root;
}
test("offline page author types", (t) => {
  const root = fixture(t);
  const project = join(root, "tsconfig.json");
  writeFileSync(project, JSON.stringify({ extends: "../tsconfig.json", include: ["app", "welt.config.ts"] }));
  execFileSync("npm", ["run", "typecheck", "--", "--project", project], { stdio: "inherit" });
});
test("shared offline page hydrates, follows browser connectivity and builds for phone", async (t) => {
  const root = fixture(t);
  const config = await loadWeltConfig(root);
  await buildProject(config);
  await bundlePhone({ app: root, outFile: join(root, "phone.mjs"), target: "node", minify: true });
  const server = await startBuiltServer(config, { host: "127.0.0.1", port: 0 });
  t.after(() => server.close());
  const html = await (await fetch(server.url)).text();
  assert.match(html, /<main>List<\/main>/);
  const chrome = await launchChrome();
  try {
    const page = await chrome.openPage();
    try {
      await page.cdp("Page.addScriptToEvaluateOnNewDocument", {
        source: `
        Object.defineProperty(navigator,"onLine",{value:false,configurable:true});
        window.warnings=[];
        console.warn=(...args)=>window.warnings.push(args.join(" "));
      `,
      });
      await page.goto(server.url);
      await page.waitFor(() => document.querySelector("main p")?.textContent === "Offline");
      assert.equal(await page.evaluate(() => window.states[0].offline), false);
      for (const online of [true, false, true]) {
        await page.evaluate((value) => {
          Object.defineProperty(navigator, "onLine", { value, configurable: true });
          window.dispatchEvent(new Event(value ? "online" : "offline"));
        }, online);
        await page.waitFor((value) => Boolean(document.querySelector("main p")) === !value, [online]);
      }
      assert.equal(
        await page.evaluate(
          () =>
            new Set(window.states).size === 2 &&
            window.states.every((s) => Object.isFrozen(s) && s.savedAt === undefined),
        ),
        true,
      );
      assert.deepEqual(await page.evaluate(() => window.warnings), []);
      assert.deepEqual(page.errors, []);
    } finally {
      await page.close();
    }
  } finally {
    await chrome.close();
  }
});
