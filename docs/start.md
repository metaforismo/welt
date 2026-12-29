# Start with Welt

Welt builds a React 19 and Vite 8 project as a website and a phone app with zero extra runtime dependencies.

## Requirements

- Node.js 20.19 or newer
- Peers: `react` 19, `react-dom` 19, `vite` 8

## Create a project

Welt is not on npm yet. Build it from its repository, then point a new project at it:

```sh
git clone https://github.com/metaforismo/welt
cd welt && npm install && npm run build
node packages/create-welt/dist/bin.js ../my-app --template blank
cd ../my-app && npm install ../welt/packages/welt
npm run dev
```

Available templates: `blank`, `tabs`, and `full` (sign-in, SQLite CRUD, detail view, settings, API, dark/light theme, and tests).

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

- `welt dev` — start the single-process Vite 8 dev server with React Fast Refresh and a `0600` `.welt/dev.json` live dev door
- `welt types` — generate `.welt/routes.d.ts` from `app/` or `routes.ts`
- `welt check` — run route validation, TypeScript, leak checks, broken-link checks, and accessibility checks
- `welt build --adapter node` — build client and server bundles for deployment
- `welt start` — run the built Node production server
- `welt test` — run unified web (CDP) and phone (simulator) tests
- `welt verify` — audit every route across 9 profiles and 8 visual, accessibility, contrast, CLS, and runtime rules
- `welt describe` / `welt shot` / `welt drive` / `welt mcp` — inspect and drive a running app from the CLI or an MCP agent

Next: [Routes](./routes.md), [Data loading](./data.md), [Storage & sync](./storage-and-sync.md), and [CLI reference](./cli.md).
