# Start with Welt

Welt builds a React 19 and Vite 8 project as a website and a phone app with zero extra runtime dependencies.

## Requirements

- Node.js 20.19 or newer
- Peers: `react` 19, `react-dom` 19, `vite` 8

## Create a project

```sh
npx create-welt my-app --template blank
cd my-app
npm install
npm run dev
```

Available templates: `blank` and `tabs`.

## Project layout

```
my-app/
  welt.config.ts
  app/
    _layout.tsx          Root layout wrapping pages via <Slot />
    index+server.tsx     Server-rendered page at /
    about+static.tsx     Static page (can set export const client = false)
    api/health+api.ts    Standard Request/Response API route
```

## Configure Welt

```ts welt-example:config
import { defineConfig, resolveWeltConfig } from "welt/config";

const userConfig = defineConfig({
  routesDir: "app",
  web: {
    defaultRenderMode: "server",
    adapter: "node",
    siteUrl: "https://example.com",
    skewProtection: true,
  },
  security: {
    maxBodyBytes: 1024 * 1024,
    bodyTimeoutMs: 10_000,
    csrfProtection: true,
  },
});

const resolved = resolveWeltConfig("/tmp/demo", userConfig);
if (resolved.web.adapter !== "node") throw new Error("Expected node adapter");
```

## Daily commands

Every CLI command accepts `--json` and returns stable exit codes (`0` ok, `1` error, `2` usage):

- `welt dev` — start the single-process Vite 8 dev server with React Fast Refresh
- `welt types` — generate `.welt/routes.d.ts` from `app/` or `routes.ts`
- `welt check` — run route validation, TypeScript, leak checks, broken-link checks, and accessibility checks
- `welt build --adapter node` — build client and server bundles for deployment
- `welt start` — run the built Node production server
- `welt test` — run tests with `node --test`

Next: [Routes](./routes.md) and [Data loading](./data.md).
