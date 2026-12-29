# CLI reference

Every `welt` command accepts `--json` for machine-readable output and exits with a stable status code:

- `0`: success (`WELT_OK`)
- `1`: runtime, build, check, test, verify, or drive error
- `2`: invalid CLI usage or unknown flags (`WELT_ERR_USAGE`)

## Commands

| Command | Purpose |
| --- | --- |
| `welt create <dir> [--template blank\|tabs\|full] [--json]` | Scaffold a new Welt project (`full` includes sign-in, SQLite CRUD, settings, API, dark/light theme, and tests) |
| `welt dev [--root dir] [--port 3000] [--host 127.0.0.1] [--json]` | Start the single-process Vite 8 dev server and write `.welt/dev.json` (`0600`) for live inspection |
| `welt types [--root dir] [--json]` | Generate typed route definitions in `.welt/routes.d.ts` |
| `welt check [--root dir] [--no-types] [--json]` | Validate routes, TypeScript types, server/env leaks, zero-JS rules, internal links, and static accessibility |
| `welt build [--root dir] [--adapter static\|node\|bun\|deno\|vercel\|cloudflare\|docker] [--json]` | Build client assets, server entry, static pages, sitemap, robots.txt, and deployment adapter output |
| `welt start [--root dir] [--port 3000] [--host 127.0.0.1] [--json]` | Run the built Node production server |
| `welt test [files...] [--target web\|phone\|all] [--url url] [--workers n] [--watch] [--junit [file]] [--filter text] [--json]` | Run unified web (CDP) and phone (simulator) tests |
| `welt verify [--url url] [--routes /,/about] [--profiles ...] [--root dir] [--json]` | Audit routes across all 9 profiles and 8 visual, accessibility, contrast, CLS, and runtime rules |
| `welt describe <route-or-url> [--viewport WxH] [--color-scheme light\|dark] [--json]` | Print a compact text summary of a screen (<400 tokens) |
| `welt shot <route-or-url> [--out file.png] [--full-page] [--viewport WxH] [--color-scheme light\|dark] [--json]` | Capture a PNG screenshot |
| `welt drive <start\|open\|tap\|type\|choose\|scroll\|back\|describe\|shot\|state\|styles\|stop> [args...] [--socket path] [--json]` | Control a persistent browser session over a `0600` local UNIX domain socket |
| `welt mcp [--url url] [--viewport WxH] [--root dir]` | Start the 9-tool JSON-RPC 2.0 MCP server over stdio |
| `welt run ios` | Bundle JS and launch the native iOS host in Apple Simulator |

## Checking CLI exit and JSON envelope

```ts welt-example:cli-version
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const bin = resolve("packages/welt/dist/cli/bin.js");
const raw = execFileSync(process.execPath, [bin, "--version", "--json"], {
  encoding: "utf8",
});
const parsed = JSON.parse(raw) as { ok: boolean; code: string; version: string };
if (!parsed.ok || parsed.code !== "WELT_OK" || parsed.version !== "0.1.0") {
  throw new Error(`Unexpected CLI version payload: ${raw}`);
}
```
