# Coming from other frameworks

Welt uses standard React 19, Vite 8, and Web Fetch `Request`/`Response` primitives without custom compilers or server-action dialects.

## From Next.js (App Router)

| Next.js | Welt |
| --- | --- |
| `app/layout.tsx` | `app/_layout.tsx` with `<Slot />` |
| `app/products/[slug]/page.tsx` | `app/products/[slug]+static.tsx` or `+server.tsx` |
| `app/api/items/route.ts` | `app/api/items+api.ts` |
| `middleware.ts` | `app/_middleware.ts` (folder-scoped, nested) |
| `error.tsx` / `not-found.tsx` / `loading.tsx` | `+error.tsx` / `+not-found.tsx` / `+loading.tsx` |
| `export const revalidate = 60` | `export const revalidate = 60` |
| `revalidateTag("x")` | `revalidateTag("x")` from `welt/server` |
| Server Actions (`"use server"`) | Route `action(ctx)` + `<Form method="post">` |
| `generateMetadata` | `export const meta = ({ data, params }) => [...]` |
| `next/image` | `<Image width={...} height={...} alt="..." />` |

## From Remix / React Router

| Remix / React Router | Welt |
| --- | --- |
| `loader({ request, params })` | `loader(ctx)` with `ctx.cookies`, `ctx.search`, `ctx.headers`, `ctx.tags` |
| `action({ request })` | `action(ctx)` with bounded `ctx.fields`, `ctx.formData`, `ctx.json` |
| `<Outlet />` | `<Slot />` (or `<Outlet />` alias) |
| `<Form>` + `useNavigation()` | `<Form>` + `useNavigation()` + `useSubmit()` |
| `defer()` + `<Await>` | `defer()` + `<Await resolve={...} fallback={...}>` |
| `createCookieSessionStorage` | `createCookieSession` from `welt/server` |

## From SvelteKit / Astro

- Suffix render modes per file or folder (`+static`, `+server`, `+client`, `+api`) instead of toggling adapter flags.
- Export `export const client = false;` on `+static` pages to ship zero bytes of JavaScript, verified at build time (`WELT_ERR_ZERO_JS`).

## Metadata and Open Graph share images

```tsx welt-example:migrating
import React from "react";
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler, renderOgImage } from "welt/server";

const tree = compileFromFiles([
  { relativePath: "[lang]/products/[slug]+server.tsx", file: "app/[lang]/products/[slug]+server.tsx" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async () => ({
    meta: ({ params }: { params: Record<string, string | undefined> }) => [
      { tagName: "html" as const, lang: params.lang ?? "en" },
      { title: `${params.slug} — Shop` },
      { property: "og:image", content: `/api/og/${params.slug}` },
    ],
    default: () => <h1>Product</h1>,
  }),
});

const html = await (await handler(new Request("https://shop.example/it/products/boot"))).text();
if (!html.includes('lang="it"') || !html.includes('property="og:image"')) {
  throw new Error("Expected localized html lang and og:image metadata");
}

const ogRes = renderOgImage({ title: "Goodyear Boot", subtitle: "$290" }, { format: "png" });
if (ogRes.headers.get("content-type") !== "image/png") {
  throw new Error("Expected image/png OG response");
}
```
