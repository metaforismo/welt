import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromeSkipReason } from "../env.mjs";

const CDP = pathToFileURL(resolve(import.meta.dirname, "../../packages/welt/dist/test/cdp.js")).href;
const skip = process.platform === "win32" ? "not on Windows" : chromeSkipReason("node --test test/agents/browser-guard.test.mjs");
const running = (profile) => spawnSync("pgrep", ["-f", profile], { encoding: "utf8" }).stdout.trim() !== "";

test("a killed test run leaves no browser behind", { skip }, async () => {
  // The run starts a browser, prints its profile folder and is then killed without any chance to clean up.
  const run = spawn(process.execPath, ["--input-type=module", "-e", `
    import { spawnSync } from "node:child_process";
    const { launchCdpBrowser } = await import(${JSON.stringify(CDP)});
    await launchCdpBrowser();
    const list = spawnSync("pgrep", ["-fl", "-P", String(process.pid)], { encoding: "utf8" }).stdout;
    console.log(/--user-data-dir=(\\S+)/.exec(list)[1]);
    setInterval(() => {}, 1000);
  `], { stdio: ["ignore", "pipe", "inherit"] });
  const profile = await new Promise((done) => run.stdout.once("data", (chunk) => done(String(chunk).trim())));
  assert.match(profile, /welt-cdp-/);
  assert.equal(running(profile), true);
  run.kill("SIGKILL");
  for (let i = 0; i < 40 && running(profile); i++) await wait(250);
  assert.equal(running(profile), false);
});
