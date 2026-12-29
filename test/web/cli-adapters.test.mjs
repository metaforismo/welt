import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { CAPABILITY_TABLE, isSupportedOnTarget } from "welt/capabilities";
import { resolveWeltConfig } from "welt/config";
import { buildProject } from "welt/vite";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const WELT_BIN = join(REPO_ROOT, "packages/welt/dist/cli/bin.js");

function runWelt(args, cwd = REPO_ROOT) {
  try {
    const stdout = execFileSync(process.execPath, [WELT_BIN, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      status: err.status ?? 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

function linkNodeModules(dir) {
  symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
}

test("CLI commands support --json and stable codes/exit codes", () => {
  const tmp = mkdtempSync(join(tmpdir(), "welt-cli-"));
  const proj = join(tmp, "demo");
  try {
    // Unknown command -> exit 2 + WELT_ERR_USAGE
    const bad = runWelt(["unknown-cmd", "--json"]);
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).code, "WELT_ERR_USAGE");

    // create --json
    const created = runWelt(["create", proj, "--template", "blank", "--json"]);
    assert.equal(created.status, 0);
    const createdJson = JSON.parse(created.stdout);
    assert.equal(createdJson.ok, true);
    assert.equal(createdJson.code, "WELT_OK");
    assert.equal(createdJson.template, "blank");

    linkNodeModules(proj);

    // types --json
    const types = runWelt(["types", "--root", proj, "--json"]);
    assert.equal(types.status, 0);
    const typesJson = JSON.parse(types.stdout);
    assert.equal(typesJson.code, "WELT_OK");
    assert.ok(existsSync(typesJson.file));

    // check --json (clean template must pass!)
    const check = runWelt(["check", "--root", proj, "--json"]);
    assert.equal(check.status, 0, check.stdout);
    const checkJson = JSON.parse(check.stdout);
    assert.equal(checkJson.ok, true);
    assert.equal(checkJson.code, "WELT_OK");

    // Introduce broken link + server global violation from CAPABILITY_TABLE -> check must fail with structured codes!
    assert.equal(isSupportedOnTarget("dom:window", "server"), false);
    assert.ok(CAPABILITY_TABLE.some((c) => c.id === "dom:window"));

    writeFileSync(
      join(proj, "app/broken+server.tsx"),
      `import { Link } from "welt";\nexport default function Broken() { return <Link href="/does-not-exist">Bad</Link>; }\n`,
    );
    writeFileSync(
      join(proj, "app/bad.server.ts"),
      `export function readWin() { return window.location.href; }\n`,
    );

    const badCheck = runWelt(["check", "--root", proj, "--no-types", "--json"]);
    assert.equal(badCheck.status, 1);
    const badCheckJson = JSON.parse(badCheck.stdout);
    assert.equal(badCheckJson.ok, false);
    assert.equal(badCheckJson.code, "WELT_ERR_CHECK");
    const codes = new Set(badCheckJson.diagnostics.map((d) => d.code));
    assert.ok(codes.has("WELT_ERR_BROKEN_LINK"), `Expected WELT_ERR_BROKEN_LINK in ${[...codes]}`);
    assert.ok(codes.has("WELT_ERR_TARGET_API"), `Expected WELT_ERR_TARGET_API in ${[...codes]}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("static adapter outputs pure static site and rejects +server/+api routes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-adapter-static-"));
  try {
    linkNodeModules(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "static-app", type: "module" }));
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(
      join(dir, "app/index+static.tsx"),
      `export const client = false;\nexport const meta = [{ title: "Static Home" }];\nexport default function Home() { return <h1>Static Home</h1>; }\n`,
    );

    const res = await buildProject(resolveWeltConfig(dir, { web: { adapter: "static" } }));
    assert.equal(res.manifest.adapter, "static");
    const staticDir = join(dir, "dist/static");
    assert.ok(existsSync(join(staticDir, "index.html")));
    assert.ok(existsSync(join(staticDir, "_headers")));
    assert.ok(existsSync(join(staticDir, "404.html")));
    assert.ok(existsSync(join(staticDir, "sitemap.xml")));
    const html = readFileSync(join(staticDir, "index.html"), "utf8");
    assert.match(html, /Static Home/);
    assert.equal(html.includes("<script"), false);

    // Adding an API route must make static adapter fail explicitly!
    writeFileSync(join(dir, "app/ping+api.ts"), `import { json } from "welt/server";\nexport function GET() { return json({ ok: true }); }\n`);
    await assert.rejects(
      () => buildProject(resolveWeltConfig(dir, { web: { adapter: "static" } })),
      /WELT_ERR_ADAPTER_STATIC/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("node, bun, vercel, and cloudflare adapters emit valid runnable outputs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-adapters-"));
  try {
    linkNodeModules(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "multi-adapter", type: "module" }));
    mkdirSync(join(dir, "app/api"), { recursive: true });
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { useLoaderData } from "welt";
export async function loader() { return { greeting: "ADAPTER_OK" }; }
export default function Home() {
  const d = useLoaderData<{ greeting: string }>();
  return <h1>{d?.greeting}</h1>;
}
`,
    );
    writeFileSync(
      join(dir, "app/api/ping+api.ts"),
      `import { json } from "welt/server";\nexport function GET() { return json({ adapter: true }); }\n`,
    );

    // 1. Node adapter
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "node" } }));
    const nodeEntry = join(dir, "dist/node/server.mjs");
    assert.ok(existsSync(nodeEntry));
    const nodeMod = await import(`${pathToFileURL(nodeEntry).href}?t=1`);
    const nodeSrv = await nodeMod.startServer({ port: 0 });
    try {
      const r = await fetch(`${nodeSrv.url}/`);
      assert.equal(r.status, 200);
      assert.match(await r.text(), /ADAPTER_OK/);
      const a = await fetch(`${nodeSrv.url}/api/ping`);
      assert.deepEqual(await a.json(), { adapter: true });
    } finally {
      await nodeSrv.close();
    }

    // 2. Bun adapter (test fetch directly + spawn real bun process if installed)
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "bun" } }));
    const bunEntry = join(dir, "dist/bun/server.mjs");
    assert.ok(existsSync(bunEntry));
    const bunMod = await import(`${pathToFileURL(bunEntry).href}?t=2`);
    const bunRes = await bunMod.fetch(new Request("http://127.0.0.1/api/ping"));
    assert.equal(bunRes.status, 200);
    assert.deepEqual(await bunRes.json(), { adapter: true });
    const bunEscape = await bunMod.fetch(new Request("http://127.0.0.1/%252e%252e/package.json"));
    assert.equal(bunEscape.status, 400);

    // Also verify bun executable can import and run the emitted Bun adapter!
    const bunBin = process.env.BUN_BIN ?? "bun";
    if (spawnSync(bunBin, ["--version"]).status === 0) {
      const out = execFileSync(
        bunBin,
        [
          "-e",
          `import m from ${JSON.stringify(bunEntry)}; const r = await m.fetch(new Request("http://localhost/")); console.log(r.status, (await r.text()).includes("ADAPTER_OK"));`,
        ],
        { cwd: dir, encoding: "utf8" },
      );
      assert.match(out.trim(), /^200 true$/);
    }

    // 3. Vercel adapter (Build Output API v3)
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "vercel" } }));
    const vcCfgPath = join(dir, ".vercel/output/config.json");
    const vcFnDir = join(dir, ".vercel/output/functions/index.func");
    assert.ok(existsSync(vcCfgPath));
    assert.ok(existsSync(join(dir, ".vercel/output/static")));
    assert.ok(existsSync(join(vcFnDir, ".vc-config.json")));
    assert.ok(existsSync(join(vcFnDir, "package.json")));
    assert.ok(existsSync(join(vcFnDir, "index.mjs")));
    const vcCfg = JSON.parse(readFileSync(vcCfgPath, "utf8"));
    assert.equal(vcCfg.version, 3);
    assert.ok(vcCfg.routes.some((r) => r.handle === "filesystem"));
    const vcMod = await import(`${pathToFileURL(join(vcFnDir, "index.mjs")).href}?t=3`);
    const vcRes = await vcMod.default(new Request("https://example.vercel.app/api/ping"));
    assert.equal(vcRes.status, 200);
    assert.deepEqual(await vcRes.json(), { adapter: true });

    // 4. Cloudflare adapter (Workers + Assets)
    await buildProject(resolveWeltConfig(dir, { web: { adapter: "cloudflare" } }));
    const cfDir = join(dir, "dist/cloudflare");
    assert.ok(existsSync(join(cfDir, "wrangler.json")));
    assert.ok(existsSync(join(cfDir, "worker.mjs")));
    assert.ok(existsSync(join(cfDir, "assets")));
    const wrangler = JSON.parse(readFileSync(join(cfDir, "wrangler.json"), "utf8"));
    assert.equal(wrangler.main, "./worker.mjs");
    assert.equal(wrangler.assets.binding, "ASSETS");
    const cfMod = await import(`${pathToFileURL(join(cfDir, "worker.mjs")).href}?t=4`);
    let assetCalled = false;
    const mockEnv = {
      ASSETS: {
        async fetch() {
          assetCalled = true;
          return new Response("console.log(1)", { status: 200, headers: { "content-type": "application/javascript" } });
        },
      },
    };
    const cfAsset = await cfMod.default.fetch(new Request("https://cf.example/assets/app-123.js"), mockEnv, {});
    assert.equal(assetCalled, true);
    assert.equal(cfAsset.status, 200);
    assert.match(cfAsset.headers.get("cache-control") ?? "", /immutable/);

    const cfPage = await cfMod.default.fetch(new Request("https://cf.example/"), mockEnv, {});
    assert.equal(cfPage.status, 200);
    assert.match(await cfPage.text(), /ADAPTER_OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
