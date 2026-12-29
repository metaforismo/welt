import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { resolveWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { buildProject, startDevServer } from "welt/vite";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

function createFixtureDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  // Link workspace node_modules so Vite resolves react, react-dom, and welt cleanly.
  symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "fixture-app", type: "module", private: true }),
  );
  return dir;
}

function readAllJsFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...readAllJsFiles(p));
    else if (/\.(js|mjs)$/.test(entry.name)) out.push({ path: p, code: readFileSync(p, "utf8") });
  }
  return out;
}

test("Vite 8 build strips loader, action, *.server.ts, and non-PUBLIC_ env vars from client output", async () => {
  const dir = createFixtureDir("welt-vite-build-");
  try {
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(
      join(dir, ".env"),
      "SECRET_API_KEY=SUPER_SECRET_NEVER_LEAK_777\nPUBLIC_APP_LABEL=WELT_PUBLIC_VISIBLE_42\n",
    );
    writeFileSync(
      join(dir, "app/db.server.ts"),
      `export function readSecret() { return "DB_SERVER_ONLY_MARKER_999"; }\n`,
    );
    writeFileSync(
      join(dir, "app/_layout.tsx"),
      `import { Slot } from "welt";\nexport default function Layout() { return <div><Slot /></div>; }\n`,
    );
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { useLoaderData } from "welt";
import { redirect } from "welt/server";
import { readSecret } from "./db.server";

const LOADER_PRIVATE_HELPER_MARKER = "LOADER_PRIVATE_SECRET_MARKER_888";

export async function loader() {
  const s = readSecret();
  if (!s) return redirect("/zero");
  return { label: s + ":" + LOADER_PRIVATE_HELPER_MARKER };
}

export async function action() {
  return { secretAction: "ACTION_PRIVATE_MARKER_666" };
}

export default function Home() {
  const data = useLoaderData<{ label: string }>();
  const pub = import.meta.env.PUBLIC_APP_LABEL;
  return <main><h1>{data?.label}</h1><p>{pub}</p></main>;
}
`,
    );
    writeFileSync(
      join(dir, "app/zero+static.tsx"),
      `export const client = false;
export default function ZeroPage() {
  return <article><h1>Zero JS Page</h1></article>;
}
`,
    );

    const cfg = resolveWeltConfig(dir, { web: { adapter: "node", skewProtection: true } });
    const envBefore = process.env.NODE_ENV;
    const res1 = await buildProject(cfg);
    assert.equal(process.env.NODE_ENV, envBefore, "buildProject must not mutate host process.env.NODE_ENV");

    assert.ok(res1.manifest.buildId.length >= 8);
    assert.ok(res1.manifest.clientEntryScripts.length >= 1);
    assert.match(res1.manifest.clientEntryScripts[0], /^\/assets\/.+-[A-Za-z0-9_-]+\.js$/);
    assert.deepEqual(res1.manifest.zeroJsPages, ["/zero"]);

    // Inspect EVERY emitted client JS file to prove zero server leaks!
    const clientJs = readAllJsFiles(join(dir, "dist/client"));
    assert.ok(clientJs.length > 0, "Expected emitted client JS chunks");
    const combinedClient = clientJs.map((f) => f.code).join("\n");

    for (const forbidden of [
      "SUPER_SECRET_NEVER_LEAK_777",
      "SECRET_API_KEY",
      "DB_SERVER_ONLY_MARKER_999",
      "LOADER_PRIVATE_SECRET_MARKER_888",
      "ACTION_PRIVATE_MARKER_666",
    ]) {
      assert.equal(
        combinedClient.includes(forbidden),
        false,
        `Client bundle leaked server marker: ${forbidden}`,
      );
    }
    assert.equal(
      combinedClient.includes("WELT_PUBLIC_VISIBLE_42"),
      true,
      "PUBLIC_ env variable should be embedded in client bundle",
    );

    // Zero-JS pre-rendered HTML must have ZERO <script> tags
    const zeroHtml = readFileSync(join(dir, "dist/client/zero/index.html"), "utf8");
    assert.match(zeroHtml, /Zero JS Page/);
    assert.equal(zeroHtml.includes("<script"), false);

    // Skew protection: modify route, rebuild v2, assert old v1 hashed entry stays reachable!
    const v1AssetPath = res1.manifest.clientEntryScripts[0];
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { useLoaderData } from "welt";
export async function loader() { return { label: "V2_BUILD" }; }
export default function Home() {
  const data = useLoaderData<{ label: string }>();
  return <main><h1>{data?.label}</h1><p>Version 2</p></main>;
}
`,
    );
    const res2 = await buildProject(cfg);
    assert.notEqual(res2.manifest.buildId, res1.manifest.buildId);
    assert.ok(
      existsSync(join(dir, "dist/client", v1AssetPath.slice(1))),
      `Old v1 asset ${v1AssetPath} must remain reachable after v2 build`,
    );

    // Start built server, verify old v1 asset returns 200 and per-request CSP nonces differ!
    const srv = await startBuiltServer(cfg, { port: 0 });
    try {
      const oldAssetRes = await fetch(`${srv.url}${v1AssetPath}`);
      assert.equal(oldAssetRes.status, 200);
      assert.match(oldAssetRes.headers.get("cache-control") ?? "", /immutable/);

      const r1 = await fetch(`${srv.url}/`);
      const r2 = await fetch(`${srv.url}/`);
      assert.equal(r1.status, 200);
      assert.equal(r1.headers.get("x-content-type-options"), "nosniff");
      assert.equal(r1.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.equal(r1.headers.get("x-welt-build-id"), res2.manifest.buildId);

      const n1 = /'nonce-([^']+)'/.exec(r1.headers.get("content-security-policy") ?? "")?.[1];
      const n2 = /'nonce-([^']+)'/.exec(r2.headers.get("content-security-policy") ?? "")?.[1];
      assert.ok(n1 && n2);
      assert.notEqual(n1, n2, "Each HTML response must get a fresh CSP nonce");
      const html1 = await r1.text();
      assert.ok(html1.includes(`nonce="${n1}"`));
    } finally {
      await srv.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Vite 8 build rejects client imports of *.server.ts, non-PUBLIC_ env vars, and hooks in client=false pages", async () => {
  // 1. Direct *.server.ts import used inside client component
  const dir1 = createFixtureDir("welt-fail-server-");
  try {
    mkdirSync(join(dir1, "app"), { recursive: true });
    writeFileSync(join(dir1, "app/db.server.ts"), "export const secret = 1;");
    writeFileSync(
      join(dir1, "app/index+server.tsx"),
      `import { secret } from "./db.server";
export default function Home() { return <div>{secret}</div>; }
`,
    );
    await assert.rejects(
      () => buildProject(resolveWeltConfig(dir1)),
      /WELT_ERR_SERVER_LEAK/,
    );
  } finally {
    rmSync(dir1, { recursive: true, force: true });
  }

  // 2. Non-PUBLIC_ env access in client component
  const dir2 = createFixtureDir("welt-fail-env-");
  try {
    mkdirSync(join(dir2, "app"), { recursive: true });
    writeFileSync(
      join(dir2, "app/index+server.tsx"),
      `export default function Home() { return <div>{import.meta.env.SECRET_KEY}</div>; }`,
    );
    await assert.rejects(
      () => buildProject(resolveWeltConfig(dir2)),
      /WELT_ERR_ENV_LEAK/,
    );
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }

  // 3. client = false page using useState / onClick
  const dir3 = createFixtureDir("welt-fail-zerojs-");
  try {
    mkdirSync(join(dir3, "app"), { recursive: true });
    writeFileSync(
      join(dir3, "app/index+static.tsx"),
      `import { useState } from "react";
export const client = false;
export default function Home() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>{n}</button>;
}
`,
    );
    await assert.rejects(
      () => buildProject(resolveWeltConfig(dir3)),
      /WELT_ERR_ZERO_JS/,
    );
  } finally {
    rmSync(dir3, { recursive: true, force: true });
  }
});

test("Vite 8 single-command dev server serves SSR, API, loaders, HMR runtime, and live edits", async () => {
  const dir = createFixtureDir("welt-dev-srv-");
  try {
    mkdirSync(join(dir, "app/api"), { recursive: true });
    writeFileSync(
      join(dir, "app/index+server.tsx"),
      `import { useLoaderData } from "welt";
export async function loader() { return { msg: "DEV_HELLO_1" }; }
export default function Home() {
  const data = useLoaderData<{ msg: string }>();
  return <h1>{data?.msg}</h1>;
}
`,
    );
    writeFileSync(
      join(dir, "app/api/ping+api.ts"),
      `import { json } from "welt/server";\nexport function GET() { return json({ pong: true }); }\n`,
    );

    const dev = await startDevServer(resolveWeltConfig(dir), { port: 0 });
    try {
      const r1 = await fetch(`${dev.url}/`);
      assert.equal(r1.status, 200);
      const html1 = await r1.text();
      assert.match(html1, /DEV_HELLO_1/);
      assert.match(html1, /\/@vite\/client/);
      assert.match(html1, /\/@welt-refresh/);

      const refreshMod = await fetch(`${dev.url}/@welt-refresh`);
      assert.equal(refreshMod.status, 200);
      assert.match(await refreshMod.text(), /injectIntoGlobalHook/);

      const apiRes = await fetch(`${dev.url}/api/ping`);
      assert.equal(apiRes.status, 200);
      assert.deepEqual(await apiRes.json(), { pong: true });

      // Edit file on disk and verify SSR module runner reflects the update on next request.
      writeFileSync(
        join(dir, "app/index+server.tsx"),
        `import { useLoaderData } from "welt";
export async function loader() { return { msg: "DEV_HELLO_2" }; }
export default function Home() {
  const data = useLoaderData<{ msg: string }>();
  return <h1>{data?.msg}</h1>;
}
`,
      );
      await new Promise((r) => setTimeout(r, 120));
      const r2 = await fetch(`${dev.url}/`);
      assert.match(await r2.text(), /DEV_HELLO_2/);
    } finally {
      await dev.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
