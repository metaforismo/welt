# Welt

One React project that builds a website and a phone app. Routes, data, forms, sessions, tests and deploys come with it. React 19 and Vite 8 are the only peers, and there are no other run-time dependencies.

A welt is the strip that holds the parts of a shoe together. [Cordwain](https://github.com/metaforismo/cordwain) is the leather: styles and components for the same two targets. Each works without the other.

> Version 0.1, before its first release on npm. Until then, build it from this repository as shown below.

## Start

```sh
git clone https://github.com/metaforismo/welt
cd welt && npm install && npm run build
node packages/create-welt/dist/bin.js ../my-app --template tabs
cd ../my-app && npm install ../welt/packages/welt
npm run dev
```

Templates: `blank`, `tabs`, and `full` with sign-in, a SQLite list, an item page, settings, an API and tests.

## What is in the box

- **The web**: file routes or a `routes.ts`, loaders and actions, forms that work without JavaScript, streaming, static pages with 0 bytes of JavaScript, caching by tag, signed sessions, share images, and adapters for static hosts, Node, Bun, Deno, Vercel, Cloudflare and Docker.
- **The phone**: React on UIKit through a binary commit protocol and a layout engine in Rust, with the same router core. Swift files can be imported as components. Today a phone app has an entry file and screens of its own; running the pages of `app/` on the phone is being built. See [the phone guide](docs/phone.md).
- **Tests**: `welt test` drives a browser or the phone simulator with the same steps, and a failure prints what was on the screen, the closest label and the line of the test.
- **Checks**: `welt verify` opens every route in nine profiles and reports cut text, overlaps, missing names, contrast, layout shift and errors, each with its file, line and fix.
- **Local data**: `welt/data` is SQLite on the server and IndexedDB in the browser, with live queries and offline sync.
- **Agents**: `welt describe` tells a page in under 400 tokens, and `welt mcp` serves nine tools in about 760.

## Routes in short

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
npm run build:layout
npm run typecheck
npm run test:web
npm run test:web:browser
npm run test:phone
npm run test:shop
```

Every command takes `--json` and reports stable codes:

```sh
welt create my-app --template tabs
welt dev
welt build --adapter node
welt start
welt types
welt check --json
welt test --json
```

## Measured

Measured on Apple M3 (darwin arm64), Node v25.8.2, 2026-12-29, load average `10.62 14.72 20.52` (`uptime`):

| Metric | Command | Measured | Notes |
| --- | --- | ---: | --- |
| JavaScript for `/`, three routes | `npm run bench:web:size` | 76.99 KB gzip | Bare React 19.3.1 + `hydrateRoot` alone is 65.83 KB gzip; Welt adds 11.16 KB |
| Static page with `client = false` | `npm run bench:web:zero-js` | 0 B | 0 `<script>` tags, 397 B HTML |
| Build, three routes | `npm run bench:web:build` | 0.278 s | Median of 5 runs (233–300 ms); cold 0.295 s |
| Save to screen, web, state kept | `npm run bench:web:hmr` | 33.71 ms | Median of 10 saves in Chrome (27.95–38.57 ms), `useState` kept |

Shop benchmark (`examples/shop`, 9 page routes, 3 API routes, 10 pre-rendered pages), measured on Apple M3 (darwin arm64), Node v25.8.2, 2026-12-29, high shared-machine load average `18.54 13.75 13.73` (`uptime`):

| Metric | Command | Measured | Notes |
| --- | --- | ---: | --- |
| Shop JS: `/en/manifesto` (`client = false`) | `npm run bench:web:shop` | 0 B | 0 `<script>` tags |
| Shop JS: interactive routes (`/en`, `[slug]`, `search`, `cart`, `sign-in`) | `npm run bench:web:shop` | 82.34–84.23 KB gzip | Route-split; React 19.3.1 baseline is 65.75 KB gzip |
| Shop TTFB: cached `[slug]` / dynamic SSR routes | `npm run bench:web:shop` | 0.67 ms / 3.81–7.63 ms | Median of 7 requests on built Node server |
| Shop build (9 page + 3 API routes) | `npm run bench:web:shop` | 1.886 s (min 0.706 s) | Median of 5 runs under load 18.54 (0.249 s single build on packed copy) |
| Shop save to screen, state kept | `npm run bench:web:shop` | 31.63 ms | Median of 7 saves in Chrome (27.11–44.76 ms), input state kept |

## License

MIT (Copyright 2026 Francesco Giannicola).
