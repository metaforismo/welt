# Routes

Welt reads routes from `app/` or from a programmatic `routes.ts` file, never both (`WELT_ERR_ROUTES_BOTH`).

## File conventions

| File pattern | URL | Notes |
| --- | --- | --- |
| `app/index.tsx` | `/` | Index route |
| `app/products/[slug].tsx` | `/products/boot` | Required parameter |
| `app/posts/[[page]].tsx` | `/posts` or `/posts/2` | Optional parameter |
| `app/docs/[...path].tsx` | `/docs/a/b` | Catch-all rest parameter |
| `app/(auth)/sign-in.tsx` | `/sign-in` | Group folder omitted from URL |
| `app/settings.sheet.tsx` | `/settings` | Modal dialog over current page |
| `app/api/health+api.ts` | `/api/health` | HTTP method handlers (`GET`, `POST`, ...) |

## Render mode suffixes

Add `+static`, `+server`, `+client`, or `+api` to any file or folder:

- `+static`: pre-rendered at build time, optional `revalidate` TTL and `client = false` for zero JavaScript.
- `+server`: rendered on the server on each request.
- `+client`: client-only shell.
- `+api`: returns standard `Response` objects.

## Layouts and boundaries

- `_layout.tsx`: renders parent frame and `<Slot />` (or `<Stack />`, `<Tabs />`, `<Split />`).
- `_middleware.ts`: runs before routes in the folder and subfolders.
- `+error.tsx`: catches loader, action, and render errors inside its folder while leaving outer layouts mounted.
- `+not-found.tsx`: renders 404 responses inside ancestor layouts.
- `+loading.tsx`: Suspense fallback for its subtree.

## Programmatic matching and typed URLs

```ts welt-example:routes
import { compileFromFiles, createMatcher, href } from "welt/router/core";

const tree = compileFromFiles([
  { relativePath: "_layout.tsx", file: "app/_layout.tsx" },
  { relativePath: "[lang]/products/[slug]+static.tsx", file: "app/[lang]/products/[slug]+static.tsx" },
  { relativePath: "[lang]/search+server.tsx", file: "app/[lang]/search+server.tsx" },
]);

const matcher = createMatcher(tree.routes, tree);
const match = matcher.match("/it/products/goodyear-boot");
if (!match || match.params.lang !== "it" || match.params.slug !== "goodyear-boot") {
  throw new Error("Route match failed");
}

const url = href("/[lang]/search", { lang: "en" }, { q: "boot" });
if (url !== "/en/search?q=boot") throw new Error(`Unexpected href: ${url}`);
```

## Two languages in the path

Place localized routes under `app/[lang]/` with `app/[lang]/_layout.tsx` validating `params.lang`, returning `notFound()` for unsupported locales, and setting `<html lang>` via `meta`:

```ts welt-example:routes-meta
const meta = ({ params }: { params: Record<string, string | undefined> }) => [
  { tagName: "html" as const, lang: params.lang ?? "en" },
];
const tags = meta({ params: { lang: "it" } });
if (tags[0]?.lang !== "it") throw new Error("Expected html lang=it");
```

## Zero-JavaScript pages

Export `export const client = false;` on a `+static` route to omit all `<script>` tags from the HTML response. Navigating to a zero-JS page via `<Link>` performs a clean document navigation.
