# Welt 0.1.0 Agent Guide

Welt builds one React 19 + Vite 8 project as a website and a phone app. Peers: `react` 19, `react-dom` 19, `vite` 8 (`react-reconciler` optional for phone). Zero other runtime dependencies.

## Fast Agent Loop

1. Scaffold or edit routes in `app/` (or `routes.ts`, never both).
2. Run `welt check --json` (routes, `tsc`, server/env leaks, zero-JS rules, links, static a11y).
3. Run `welt test --json` (real Chromium over CDP + phone simulator; auto-starts dev server if `dist/` is absent).
4. Run `welt verify --json` (9 profiles x 8 rules with exact `file:line` and `fix`).
5. Inspect live screens via `welt describe / --json`, `welt shot / --out page.png`, `welt drive` (`0600` UNIX socket), or `welt mcp` (9 stdio tools, attaches to running `welt dev` via `.welt/dev.json`).

## CLI Commands (all support `--json`, exit `0` ok / `1` error / `2` usage)

- `welt create <dir> [--template blank|tabs|full]`
- `welt dev [--root dir] [--port 3000] [--host 127.0.0.1]`
- `welt types [--root dir]`
- `welt check [--root dir] [--no-types]`
- `welt build [--root dir] [--adapter static|node|bun|deno|vercel|cloudflare|docker]`
- `welt start [--root dir] [--port 3000] [--host 127.0.0.1]`
- `welt test [files...] [--target web|phone|all] [--url u] [--workers n] [--watch] [--junit [f]] [--filter s]`
- `welt verify [--url u] [--routes r] [--profiles p]`
- `welt describe <route> [--viewport WxH] [--color-scheme light|dark]`
- `welt shot <route> [--out f.png] [--full-page] [--viewport WxH] [--color-scheme light|dark]`
- `welt drive <start|open|tap|type|choose|scroll|back|describe|shot|state|styles|stop> [args...] [--socket p]`
- `welt mcp [--url u] [--viewport WxH]`
- `welt run ios`

## Routing & Modes

- `index.tsx` -> `/`, `[slug].tsx` -> param, `[[page]].tsx` -> optional, `[...path].tsx` -> rest, `(group)/` -> layout group, `x.sheet.tsx` -> modal sheet, `_helper.ts` -> ignored.
- Modes: `+static`, `+server`, `+client`, `+api`. Boundaries: `_layout.tsx` (`<Slot />`), `_middleware.ts`, `+error.tsx`, `+not-found.tsx`, `+loading.tsx`.
- `loader(ctx)` & `action(ctx)` run on the server and are stripped from client bundles. Only `PUBLIC_*` env vars reach client code (`WELT_ERR_ENV_LEAK`).
- `export const client = false;` on `+static` routes emits 0 `<script>` tags (`WELT_ERR_ZERO_JS` on hooks/handlers).
- Sessions: `createCookieSession<T>({ name, secret, maxAge })` in `welt/server` (`.get`, `.set`, `.clear`). Cookies: `ctx.cookies.delete(name, { path })`. Throw `throw notFound()` in loaders, actions, and middleware. Typed API bodies: `ApiContext<typeof bodySchema>`.
- Streaming: `defer({ fast, slow })` + `<Await resolve={...} fallback={...}>`.
- Caching: `revalidate`, `tags`, `revalidateTag`, `revalidatePath`; `Cookie`/`Authorization` bypasses public cache and `Set-Cookie` is never cached publicly.

## Local Data & Sync (`welt/data`)

- `defineTable`, `column.{text,integer,real,boolean}`, `defineSchema`, single-run ordered checksummed migrations, `openDatabase`, `useLiveQuery`.
- Zero-dep SQLite in Node (`node:sqlite`) and Bun (`bun:sqlite`), native IndexedDB in browser (`0 B` WASM), 5-method `SqliteDriver` seam for iOS (`hosts/ios`).
- Field-level LWW HLC sync via `createSyncHandler(serverDb)` and `createSyncClient(db, { endpoint })` with offline outbox retention.

## Subpaths & Docs

- `welt`, `welt/server`, `welt/data`, `welt/test`, `welt/verify`, `welt/drive`, `welt/mcp`, `welt/router/core`, `welt/routes`, `welt/config`, `welt/capabilities`, `welt/errors`, `welt/native`, `welt/native/simulator`, `welt/device`.
- See `llms.txt`, `docs/`, and `docs/errors/index.md` for every stable `WELT_ERR_*` code.
