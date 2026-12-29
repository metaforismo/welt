# Welt

One React 19 + Vite 8 project that builds a website and a phone app.

## Packages

- `packages/welt` — router core, web runtime, Vite 8 environments plugin, CLI (`welt`), testing harness (`welt/test`), and deploy adapters (`static`, `node`, `bun`, `deno`, `vercel`, `cloudflare`, `docker`). Peers: `react` 19, `react-dom` 19, `vite` 8. Zero other runtime dependencies.
- `packages/create-welt` — project scaffolder with `blank` and `tabs` templates.
- `examples/shop` — full 18-feature reference shop (file DB, static `[slug]` with revalidation, URL search, no-JS & optimistic cart, signed cookie sessions, middleware guard, scoped error boundary, `defer` streaming, image upload, schema-validated API, OG PNG share images, sitemap, two languages in path, zero-JS page, flash-free dark mode).
- `packages/protocol`, `crates/`, `hosts/` — native phone commit protocol, layout engine, and host runtime.

## Quick start

```sh
npx create-welt my-app --template blank
cd my-app && npm install && npm run dev
```

Route files live in `app/` (or programmatic `routes.ts`, never both):

- Export `loader(ctx)` and `action(ctx)` on routes (`ctx`: `request`, `url`, `params`, `search`, `cookies`, `headers`, `context`, `signal`, `tags`, plus `fields`/`formData`/`json` on actions). Read with `useLoaderData()`, `useActionData()`, and `useNavigation()`.
- Use `<Form method="post">` for progressive-enhancement forms that work without JavaScript and preserve clicked submitter buttons with JavaScript.
- Export `client = false` on `+static` pages for zero-JavaScript HTML output.
- Export `meta = ({ data, params }) => [...]` for titles, Open Graph tags, `<html lang data-theme>`, and CSP-nonced head scripts.
- Use `createCookieSession()` and `renderOgImage()` from `welt/server`, and `createAppTest()` from `welt/test`.

## Documentation

- [Start](docs/start.md) · [Routes](docs/routes.md) · [Data & APIs](docs/data.md) · [Forms](docs/forms.md) · [Sessions](docs/sessions.md)
- [Streaming](docs/streaming.md) · [Caching](docs/caching.md) · [Deploying](docs/deploying.md) · [Testing](docs/testing.md) · [Coming from other frameworks](docs/coming-from-other-frameworks.md)
- [Error reference](docs/errors/index.md) · [Agent index (`llms.txt`)](llms.txt)

## Commands

```sh
npm run build
npm run typecheck
npm run test:web
npm run test:web:browser
npm run test:shop
```

CLI commands (all support `--json` and stable codes):

```sh
welt create my-app --template tabs
welt dev
welt build --adapter node
welt start
welt types
welt check --json
welt test --json
```

## Measured Web Numbers

Measured on Apple M3 (darwin arm64), Node v25.8.2, 2026-12-29, load average `10.62 14.72 20.52` (`uptime`):

| Metric | Command | Measured | Notes |
| --- | --- | ---: | --- |
| JavaScript for `/`, three routes | `npm run bench:web:size` | 74.88 KB gzip | Bare React 19.3.1 + `hydrateRoot` alone is 65.75 KB gzip; Welt adds 9.13 KB |
| Static page with `client = false` | `npm run bench:web:zero-js` | 0 B | 0 `<script>` tags, 397 B HTML |
| Build, three routes | `npm run bench:web:build` | 0.278 s | Median of 5 runs (233–300 ms); cold 0.295 s |
| Save to screen, web, state kept | `npm run bench:web:hmr` | 33.71 ms | Median of 10 saves in Chrome (27.95–38.57 ms), `useState` kept |

## License

MIT (Copyright 2026 Francesco Giannicola).
