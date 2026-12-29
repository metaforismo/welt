# Deploying

Every Welt server build emits a standard `fetch(request)` handler in `dist/server/entry.mjs` plus hashed assets in `dist/client/`. Select an adapter in `welt.config.ts` or via `--adapter`.

## Available adapters

| Adapter | Output | Notes |
| --- | --- | --- |
| `static` | `dist/static/` | Pre-rendered HTML, `_headers`, `404.html`, `sitemap.xml`. Rejects `+server`/`+api` routes (`WELT_ERR_ADAPTER_STATIC`). |
| `node` | `dist/node/server.mjs` | Node HTTP server with `103 Early Hints`, confined static files, and `headersTimeout`/`requestTimeout`. |
| `bun` | `dist/bun/server.mjs` | Native `Bun.file` static serving and `export default { fetch }`. |
| `deno` | `dist/deno/server.mjs` | Standard `Deno.serve` + `deno.json` with confined static serving. |
| `vercel` | `.vercel/output/` | Build Output API v3 (`config.json`, static files, Node serverless function). |
| `cloudflare` | `dist/cloudflare/` | Workers `worker.mjs` with `ASSETS` binding and `wrangler.json`. |
| `docker` | `dist/docker/Dockerfile` | Non-root `node:22-alpine` image with `HEALTHCHECK` running `dist/node/server.mjs`. |

## Build for an adapter

```sh
welt build --adapter node
node dist/node/server.mjs

welt build --adapter docker
docker build -f dist/docker/Dockerfile -t my-app .
```

## Running the built Node handler programmatically

```ts welt-example:deploying
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveWeltConfig } from "welt/config";
import { buildProject } from "welt/vite";

const dir = mkdtempSync(join(tmpdir(), "welt-doc-deploy-"));
try {
  symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "doc-deploy", type: "module" }));
  mkdirSync(join(dir, "app"), { recursive: true });
  writeFileSync(
    join(dir, "app/index+static.tsx"),
    'export const client = false;\nexport default function Home() { return <h1>Live</h1>; }\n',
  );
  const res = await buildProject(resolveWeltConfig(dir, { web: { adapter: "static" } }));
  if (!existsSync(join(res.outDir, "static/index.html"))) {
    throw new Error("Expected static/index.html");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
```

## Production security defaults

- Per-request cryptographic CSP nonces on all `<script>` tags (`script-src 'self' 'nonce-...'`).
- Security headers on every HTML response: `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`.
- Production errors (`dev: false`) never expose stack traces or internal error messages.
- `Link` preload headers and Node `103 Early Hints` for client entry modules and stylesheets.
