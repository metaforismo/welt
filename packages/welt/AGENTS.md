# Welt 0.1.0 Agent Guide

Welt builds one React 19 + Vite 8 project as a website and a phone app. Peers: `react` 19, `react-dom` 19, `vite` 8. Zero other runtime dependencies.

## Commands (all support `--json`, exit 0 ok / 1 error / 2 usage)

- `welt create <dir> [--template blank|tabs] [--json]`
- `welt dev [--root dir] [--port 3000] [--host 127.0.0.1] [--json]`
- `welt build [--root dir] [--adapter static|node|bun|deno|vercel|cloudflare|docker] [--json]`
- `welt start [--root dir] [--port 3000] [--host 127.0.0.1] [--json]`
- `welt types [--root dir] [--json]`
- `welt check [--root dir] [--no-types] [--json]`
- `welt test [files...] [--root dir] [--json]`

## Routes (`app/` or `routes.ts`, never both)

- `index.tsx` -> `/`
- `[slug].tsx` -> required param; `[[page]].tsx` -> optional param; `[...path].tsx` -> rest param
- `(group)/` -> layout group omitted from URL; `_file.ts` -> ignored helper
- `settings.sheet.tsx` -> modal sheet dialog with its own URL
- Render modes: `+static`, `+server`, `+client`, `+api` (file or folder suffix)
- Boundaries: `_layout.tsx` (`<Slot />`), `_middleware.ts`, `+error.tsx`, `+not-found.tsx`, `+loading.tsx`

## Data, Forms, Sessions, Streaming, Caching, and Zero-JS

- `loader(ctx)` and `action(ctx)` run on the server and are stripped from client bundles (including unused `*.server.ts` imports and mixed `import { type T, fn }`).
- `loader(ctx)`: `{ request, url, params, search, cookies, headers, context, signal, tags(...), env }`. Read in components via `useLoaderData<T>()`.
- `action(ctx)`: adds `{ fields, formData, json }`. `<Form method="post">` works before JS loads (303 PRG or SSR re-render) and preserves clicked submitter button `name`/`value` with JS. Read state via `useActionData<T>()` and `useNavigation()`.
- `_middleware.ts`: `export const middleware: MiddlewareFunction = (ctx, next) => ...` with `ctx.cookies`, `ctx.headers`, `ctx.context`. Returning/throwing `redirect()` works for SSR and client navigations.
- Signed sessions: `createCookieSession<T>({ name, secret, maxAge })` in `welt/server` (HMAC-SHA256 via Web Crypto).
- Streaming: return `defer({ fast, slowPromise })` from `loader` and render `<Await resolve={data.slowPromise} fallback={...}>{(v) => ...}</Await>`.
- Caching: export `revalidate = 60` and `tags = ["..."]`, call `revalidateTag()` / `revalidatePath()`. Requests with `Cookie`/`Authorization` bypass public cache; responses with `Set-Cookie` are never cached publicly.
- Metadata & dark mode: `export const meta = ({ data, params }) => [...]` supports `{ tagName: "html", lang, "data-theme" }`, `{ tagName: "style", content }`, `{ tagName: "script", content }` (auto-nonced with per-request CSP nonce; omitted on `client = false`), and OG images via `renderOgImage()` in `welt/server`.
- Zero-JS: `export const client = false;` on `+static` pages emits 0 `<script>` tags (`WELT_ERR_ZERO_JS` if interactive hooks/handlers are used).
- Only `PUBLIC_*` environment variables reach client bundles (`WELT_ERR_ENV_LEAK`).

## Subpaths

- `welt`: `Link`, `Form`, `Slot`, `Outlet`, `Stack`, `Tabs`, `Split`, `Await`, `Head`, `Image`, `fontFaceCss`, `defer`, `href`, `useRouter`, `useNavigate`, `useLocation`, `usePathname`, `useParams`, `useSearchParams`, `useLoaderData`, `useActionData`, `useMatches`, `useNavigation`, `useNavigationState`, `useSubmit`, `useNonce`, `useScreenVisibility`, `useIsFocused`, `useFocusEffect`
- `welt/server`: `createRequestHandler`, `redirect`, `notFound`, `json`, `createCookieSession`, `renderOgImage`, `revalidateTag`, `revalidatePath`, `RevalidationCache`, `Cookies`, `SafeHeaders`, `SecurityError`
- `welt/router/core`: DOM-free route compiler, Trie matcher, Standard Schema v1 validation, pure navigation state
- `welt/routes`: `defineRoutes`, `index`, `route`, `layout`, `group`, `sheet`, `api`, `middleware`, `notFound`, `errorBoundary`, `loading`
- `welt/config`: `defineConfig`, `resolveWeltConfig`
- `welt/test`: `createAppTest` (`screen.visit`, `screen.see`, `screen.type`, `screen.tap`, `clock`, `network`, `permissions`)
- `welt/capabilities`: target API capability table read by `welt check` and tests
- `welt/errors`: `WELT_ERROR_CATALOG`, `getErrorInfo`
