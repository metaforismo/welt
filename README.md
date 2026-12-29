# Welt

One React 19 + Vite 8 project that builds a website and a phone app.

## Packages

- `packages/welt` — router core, web runtime, Vite 8 environments plugin, CLI (`welt`), and deploy adapters (`static`, `node`, `bun`, `vercel`, `cloudflare`). Peers: `react` 19, `react-dom` 19, `vite` 8. Zero other runtime dependencies.
- `packages/create-welt` — project scaffolder with `blank` and `tabs` templates.
- `packages/protocol`, `crates/`, `hosts/` — native phone commit protocol, layout engine, and host runtime.

## Commands

```sh
npm run build
npm run typecheck
npm run test:web
npm run test:web:browser
```

CLI commands (all support `--json` and stable codes):

```sh
welt create my-app --template tabs
welt dev
welt build --adapter node
welt start
welt types
welt check --json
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
