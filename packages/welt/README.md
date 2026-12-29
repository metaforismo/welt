# welt

One React 19 + Vite 8 project for the web and phones. Zero runtime dependencies beyond peers `react` 19, `react-dom` 19, and `vite` 8.

## Quick start

```sh
npx create-welt my-app --template blank
cd my-app && npm install && npm run dev
```

## Route module essentials

- `export async function loader(ctx)` — runs on the server (`ctx`: `request`, `url`, `params`, `search`, `cookies`, `headers`, `context`, `signal`, `tags`), stripped from client bundles. Read with `useLoaderData()`.
- `export async function action(ctx)` — handles `<Form method="post">` with and without JavaScript (`ctx.fields`, `ctx.formData`, `ctx.json`). Read with `useActionData()` and `useNavigation()`.
- `export const meta = ({ data, params }) => [...]` — sets `<title>`, `<meta>`, `<link>`, `<html lang data-theme>`, and CSP-nonced `<script>` / `<style>`.
- `export const client = false` — zero-JavaScript `+static` page (0 `<script>` tags).
- `export const revalidate = 60` / `export const tags = [...]` — cached revalidation with ETag/304 and `revalidateTag()`.
- `createCookieSession()` and `renderOgImage()` from `welt/server` — signed HMAC cookie sessions and Open Graph PNG/SVG share images.

See [AGENTS.md](./AGENTS.md) for the full concise reference.
