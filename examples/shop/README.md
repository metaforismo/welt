# Welt Workshop (Shop Example)

Reference application exercising the web half of Welt end to end.

## Features covered

- File database (`data/shop-db.json`, `app/_lib/db.server.ts`)
- Static `[slug]` product page with 60s revalidation & `revalidateTag` (`app/[lang]/products/[slug]+static.tsx`)
- URL search with Standard Schema `searchSchema` (`app/[lang]/search+server.tsx`)
- Shopping cart `<Form>` working with and without JavaScript (`app/[lang]/cart+server.tsx`)
- Optimistic add-to-cart badge and button state via `useNavigation()` and `useOptimistic()` (`app/[lang]/_layout.tsx`, `app/[lang]/index+server.tsx`)
- Slow recommendations streamed with `defer()` and `<Await>` (`app/[lang]/index+server.tsx`)
- Signed HMAC cookie sessions (`app/_lib/auth.server.ts`, `app/[lang]/sign-in+server.tsx`)
- Guarded admin area via `_middleware.ts` (`app/[lang]/admin/_middleware.ts`)
- Admin image upload (`multipart/form-data`) served via confined binary API (`app/[lang]/admin/index+server.tsx`, `app/api/uploads/[name]+api.ts`)
- Nested layouts with an error boundary scoped only to `/[lang]/admin` (`app/[lang]/admin/_layout.tsx`, `app/[lang]/admin/+error.tsx`) and an intentional failing action
- Schema-validated API route (`app/api/products+api.ts`)
- Dynamic Open Graph PNG share images (`app/api/og/[slug]+api.ts`) and metadata
- Sitemap (`/sitemap.xml`) and `/robots.txt`
- Two languages in the path (`/en/...`, `/it/...`) with `<html lang>` (`app/[lang]/_layout.tsx`)
- Redirects (`/` -> 302 `/en`, `/shop` -> 301 `/en`) and custom 404 (`app/+not-found.tsx`)
- Zero-JavaScript static page with `export const client = false` (`app/[lang]/manifesto+static.tsx`)
- Flash-free dark mode via SSR cookie `<html data-theme>` and CSP-nonced head script (`app/_layout.tsx`)

## Commands

```sh
npm run dev
npm run check
npm run build
npm run start
npm test
```

Demo staff credentials for `/en/sign-in`: `admin@welt.shop` / `welt-shop-pass`.
