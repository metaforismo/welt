import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { resolveWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { buildProject } from "welt/vite";
import { createThreeRouteBenchApp, machineInfo } from "./fixture.mjs";

const dir = createThreeRouteBenchApp();

try {
  const cfg = resolveWeltConfig(dir, { web: { adapter: "node", skewProtection: false } });
  await buildProject(cfg);

  const staticHtml = readFileSync(join(dir, "dist/client/about/index.html"), "utf8");
  const srv = await startBuiltServer(cfg, { port: 0 });
  try {
    const res = await fetch(`${srv.url}/about`);
    const servedHtml = await res.text();
    const staticScripts = staticHtml.match(/<script\b/gi)?.length ?? 0;
    const servedScripts = servedHtml.match(/<script\b/gi)?.length ?? 0;

    const result = {
      benchmark: "static-client-false-js",
      goalBytes: 0,
      staticHtmlBytes: Buffer.byteLength(staticHtml, "utf8"),
      staticScriptTags: staticScripts,
      servedScriptTags: servedScripts,
      jsBytes: staticScripts === 0 && servedScripts === 0 ? 0 : -1,
      machine: machineInfo(),
    };
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await srv.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
