# Changelog

All notable changes to Welt are documented here.

## 0.1.0 (not released)

- File routes (`app/`) and programmatic `routes.ts` compiled to one shared `RouteTree` IR, with typed `href()` and `welt types`.
- React 19 server and client rendering across `+static`, `+server`, `+client`, and `+api` modes, with zero-JavaScript `client = false` pages, `<Form>`, `defer()`, `<Await>`, tag/TTL revalidation, and HMAC cookie sessions.
- Vite 8 build and dev server with server-export stripping, client leak checks, CSP nonces, skew protection, and adapters for static, Node, Bun, Deno, Vercel, Cloudflare, and Docker.
- Binary commit protocol (`@welt/protocol`), clean-room Rust CSS Flexbox layout engine (`crates/layout`), Swift UIKit/SwiftUI host (`hosts/ios`), native motion/gestures, `.swift` component bridge, `welt/device`, SQLite driver, and Ed25519 OTA updater.
- Local data layer (`welt/data`) with typed schemas, checksummed migrations, live queries, SQLite and IndexedDB backends, and LWW sync.
- Tooling: `welt create`, `welt check`, `welt test`, `welt verify`, `welt describe`, `welt shot`, `welt drive`, and `welt mcp`.
- Templates (`blank`, `tabs`, `full`), reference shop app (`examples/shop`), task docs, error catalog, and static documentation site (`site/`).
- Long pages are sent in order, so they can be read without JavaScript and nothing moves while they load.
- Phone apps are bundled with Vite. Bun is not needed.
