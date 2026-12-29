# Welt 0.1.0 Agent Guide

Welt builds one React 19 + Vite 8 project as a website and a phone app.

## Commands (all support `--json` and stable codes)

- `welt create <dir> [--template blank|tabs] [--json]`
- `welt dev [--port 3000] [--json]`
- `welt build [--adapter static|node|bun|vercel|cloudflare] [--json]`
- `welt start [--port 3000] [--json]`
- `welt types [--json]`
- `welt check [--no-types] [--json]`

## Routes (`app/` or `routes.ts`, never both)

- `index.tsx` -> `/`
- `posts/[id].tsx` -> required param; `posts/[[page]].tsx` -> optional param; `posts/[...path].tsx` -> rest param
- `(group)/` -> layout group, omitted from URL
- `settings.sheet.tsx` -> modal sheet with its own URL
- Render modes: `+static`, `+server`, `+client`, `+api` (file or folder suffix)
- Boundaries: `_layout.tsx`, `_middleware.ts`, `+error.tsx`, `+not-found.tsx`, `+loading.tsx`

## Data, Forms, and Zero-JS

- Export `loader(ctx)` and `action(ctx)` in route files; both are stripped from client bundles.
- Use `<Form method="post">` for progressive-enhancement forms that work without JavaScript.
- Export `client = false` on `+static` pages for zero-JavaScript HTML output.
- Server-only code goes in `*.server.ts`, `welt/server`, loaders, actions, middleware, or `+api.ts`.
- Only `PUBLIC_*` environment variables are exposed to client bundles.

## Subpaths

- `welt`: `Link`, `Form`, `Slot`, `Outlet`, `Stack`, `Tabs`, `Split`, `Await`, `Head`, `defer`, `href`, router hooks
- `welt/router/core`: DOM-free route compiler, ranked matcher, Standard Schema validation, pure navigation state
- `welt/routes`: `defineRoutes`, `index`, `route`, `layout`, `group`, `sheet`, `api`, `middleware`, `notFound`, `errorBoundary`, `loading`
- `welt/server`: `createRequestHandler`, `redirect`, `notFound`, `json`, `revalidateTag`, `revalidatePath`, `Cookies`, `SafeHeaders`
- `welt/config`: `defineConfig`
- `welt/capabilities`: target API capability table read by `welt check` and tests
