# Welt: specification

One project that is a website and a phone app. It is tested in seconds, without Xcode, by the agent that writes it. On an iPhone it runs on the JavaScript engine the phone already has, so the app stays small.

A welt is the strip that joins the upper of a shoe to its sole. Its sister, Cordwain, is the material: styles and components. Each works without the other.

## What has to be true

1. **React as it is.** React 19, real DOM on the web, standard `Request` and `Response` on the server. No dialect.
2. **Real controls on a phone.** Navigation, tabs, sheets, text input, switches and pickers are UIKit's. Views are UIKit views. Nothing is a drawing of a control.
3. **One layout engine.** The Rust layout code that the phone host links is the same that the simulator runs, so a frame measured in a test is the frame on the phone.
4. **The loop closes without a person.** An agent can write, check, run, look, tap, read and fix, with short JSON answers. Every command has `--json`, stable codes and exit codes. A running app can be read and driven through MCP. (The framework we compare with cannot do the last.)
5. **Nothing fails in silence.** An API a target does not have is a build error for that target, with file, line and what to use. One generated table says what works where, and the tests read the same table.
6. **Few parts.** Peers: `react`, `react-dom`, `vite`. No other run-time dependency. No account, no telemetry, no cloud needed.
7. **Numbers are measured and published, also the lost ones.**

## Parts

```
packages/welt        npm package. Subpaths: "." (router, Link, hooks), "/server", "/ui", "/device", "/data", "/test",
                     "/vite", "/config", "/deploy/*", "/mcp". Binary: `welt`.
packages/create-welt `npm create welt`: templates (blank, tabs, full: sign-in, list, detail, settings, API, tests).
packages/protocol    The commit protocol between React and a host: numbered rows and payloads in one buffer. TypeScript + tests + docs.
hosts/ios            Swift package `WeltHost`: JavaScriptCore, view tree, layout, controls, navigation, gestures, animation, device services.
hosts/android        Later: Kotlin, same protocol.
crates/layout        The layout engine as a C library for the hosts and as wasm for tests.
site/                Documentation, built with Welt and Cordwain.
bench/  test/        Every number; suites for web, host, protocol, templates.
```

## Routes

```
app/
  _layout.tsx          frame of the folder: <Slot/>, <Stack/>, <Tabs/>, <Split/>
  index.tsx            /
  posts/[id].tsx       /posts/42            posts/[...path].tsx   any depth      posts/[[page]].tsx  optional
  (auth)/sign-in.tsx   group, not in the address
  settings.sheet.tsx   opens as a sheet over where you are; on the web a dialog with its own address
  feed+static.tsx      +static | +server | +client: how the page is made. A folder can set it.
  posts+api.ts         GET, POST, … with Request and Response
  _middleware.ts       runs before what is under it
  +not-found.tsx  +error.tsx  +loading.tsx
```
or `routes.ts` with the same meaning, never both. Addresses, parameters, search and loader data are typed from the files, without a watcher running (`welt types` writes them, `dev` and `check` do it on their own).

- `loader` runs on the server or while building, and its code never reaches the browser or the phone: proven by a test on the output. `action` answers forms: `<Form>` works before JavaScript has loaded. Redirects, headers, cookies, deferred data, streaming, cancelled requests, revalidation by tag and by time.
- Parameters and search are checked with any Standard Schema validator, or none.
- Moving: `Link`, `navigate`, `back`, prefetch on intent, scroll kept, focus moved to the new page's heading, view transitions on the web, the system's own push, sheet and zoom on the phone, swipe back always works. Deep links and universal links open the right stack. Guards run before the first frame.
- A static page can ship **no JavaScript at all** (`export const client = false`), and says at build time if it uses something that needs it.
- A tab keeps its state. A screen out of sight does no work, and says so to its effects.

## Server and web

- Build output is a `fetch(request)` handler and files. Adapters, small and tested against the real output format: static, Node, Bun, Deno, Cloudflare, Vercel, Docker.
- Streaming HTML, `<head>` and metadata, sitemap, robots, open graph pictures from a component, images with sizes, fonts without a jump, content security policy with a nonce, early hints, ETag.
- After a new version is online, an open page does not break: old files stay reachable, and a client that is too old reloads at the next move, not in the middle of typing.
- Server-only code is refused in the client by name and by file (`*.server.ts`, `server-only`). Secrets: only `PUBLIC_` variables reach the client; a test looks for the others in the output.

## Phone (iOS first)

- JavaScriptCore from the system: no engine in the app. The bundle is built by Vite, checked by hash, loaded from the app; in development from the Mac with fast refresh that keeps state.
- React runs on its own thread. Each commit is one buffer, checked as a whole and applied on the main thread, or not at all. Handles have a generation, so a late message cannot touch the wrong view.
- Elements: `View, Text, Image, Scroll, List (recycled by UICollectionView), TextField, Pressable, Canvas (2D), WebView, Map, Video, Camera` and from `welt/ui` the system's `Button, Toggle, Slider, Stepper, Picker, DatePicker, Menu, ContextMenu, Alert, Sheet, Toolbar, SearchField, SegmentedControl, ProgressView, ColorPicker, ShareLink, Gauge`. HTML names (`div`, `p`, `button`, `input`, `ul`, …) work too, with a documented table of what they become.
- Styles from Cordwain's `host` tables, or plain objects.
- Animations and gestures run in native code: springs in Core Animation, values tied to a scroll or a finger with no JavaScript for each frame.
- Your own Swift: `import Card from "./Card.swift"` puts a SwiftUI or UIKit view in the tree with typed props; `"use native"` functions in Swift are called with a promise. In the simulator without Xcode the same file is drawn by its SwiftUI.
- `welt/device`: haptics, clipboard, share, linking, notifications, location, camera, photos, files, secure storage, biometrics, network state, contacts, calendar, motion, app state, keyboard, screen, battery, speech, brightness, review prompt, purchases, background tasks. The same names on the web where the web has it. A permission text that is missing from the config is a build error.
- `welt/data`: SQLite with a typed schema and migrations, live queries, on the phone and in the browser; a small sync protocol to your own server, no service of ours.
- Updates without the store: signed manifest (Ed25519), only changed modules, first start is a trial, goes back by itself.

## Agents and tests

- `welt check`: types, routes, loader leaks, target APIs, links that lead nowhere, missing names for screen readers, contrast. JSON with fixes.
- `welt test`: one test language for web and phone. `screen.tap("Save")`, `screen.type`, `screen.see`, a clock you control, network you control, permissions you control. The phone tests run in the simulator project's engine without Xcode (package looked up at run time; without it, on an Apple simulator).
- `welt verify`: opens every route on phone and web sizes, both looks, largest text, right to left, and lists what is cut off, overlapping, unnamed, slow or broken.
- `welt shot <route>`, `welt describe <route>`, `welt drive` (a session: tap, type, scroll, read), and the same through `welt mcp` on the running app: tree, styles, logs, network, state of the router, tap, type, back, picture.
- `AGENTS.md`, an index under 2,000 tokens, pages as Markdown, version that matches the package, in the package.

## Budgets

| | Goal | One, by its own pages |
| --- | --- | --- |
| JavaScript for `/`, three routes | under 65 KB gzip | 88.6 KB |
| Static page with `client = false` | 0 | about 88.6 KB |
| Build, three routes | under 0.7 s | 0.70 s |
| Save to screen, web, state kept | under 40 ms | 48.8 ms |
| Save to screen, phone | under 60 ms | 57.8 ms |
| iPhone app, thinned download | under 3 MB | 31.8 MB (React Native 6.2 MB) |
| Memory at the first frame, heavy list | under 40 MB | 44.2 MB |
| Eight-step test, app already built | under 0.3 s | |

A goal is not a result. The README shows only what `bench/` measured, with machine, date and load.

## Order of work

1. **Web half**: routes, types, render modes, loaders and actions, server, dev, build, `welt check`, two adapters, blank and tabs templates.
2. **Phone half**: protocol, layout library, iOS host with the elements, navigation and text input, dev reload, one app on an Apple simulator and in our own simulator from the same source. At the same time as 1.
3. Device services, Swift files, animation and gestures, data.
4. `test`, `verify`, `drive`, MCP, documentation, full template, remaining adapters, updates.
5. Release checks, benchmarks, then Android.
