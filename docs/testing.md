# Testing

Welt ships `welt/test` (zero external dependencies) and the `welt test` CLI command with one declarative language across real Chromium browsers (over CDP, reusing one browser with an isolated `BrowserContext` per test) and the Node phone simulator driver (`welt/native/simulator`).

## Unified web and phone tests (`test(...)`)

Write one test file using `test` from `welt/test` and run it with `welt test` (`--target web`, `--target phone`, or `--target all`):

- `screen.open(path)` — navigate to a route
- `screen.tap(labelOrTestId)` — tap a button, link, or control (auto-waits for visibility; never sleeps)
- `screen.type(field, value)` — enter text into a labeled field
- `screen.choose(field, option?)` — choose a select option or toggle a checkbox/switch
- `screen.see(textOrRegex)` / `screen.gone(textOrRegex)` — assert visible or absent text
- `screen.back()` / `screen.scroll(opts)` / `screen.picture()` — history, scrolling, and PNG capture
- `clock`, `network`, and `permissions` — deterministic time, request interception, and permission state

On failure, `WeltTestFailure` reports the stable code (`WELT_ERR_TEST_NOT_FOUND` or `WELT_ERR_TEST_ASSERT`), what was visible on screen, the closest matching label, and the calling file and line.

## Fast HTTP request handler tests (`createAppTest`)

`createAppTest` tests server loaders, actions, forms, cookies, redirects, frozen clocks, mocked `fetch()`, and permissions directly in-process:

```tsx welt-example:testing
import React from "react";
import { Form, useLoaderData } from "welt";
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler, json, redirect } from "welt/server";
import { createAppTest } from "welt/test";

const notes: string[] = [];
const tree = compileFromFiles([
  { relativePath: "notes+server.tsx", file: "app/notes+server.tsx" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async () => ({
    loader: () => ({ notes: [...notes], ts: Date.now() }),
    action: (ctx: { fields: Record<string, string | readonly string[]> }) => {
      const body = String(ctx.fields.body ?? "").trim();
      if (body) notes.push(body);
      return redirect("/notes", 303);
    },
    default: () => {
      const data = useLoaderData<{ notes: string[]; ts: number }>();
      return (
        <main>
          <p>Now: {data.ts}</p>
          <Form method="post">
            <input name="body" />
            <button type="submit">Save</button>
          </Form>
          <ul>{data.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </main>
      );
    },
  }),
});

const app = createAppTest({ handler, initialTimeMs: 1_700_000_000_000 });
try {
  await app.screen.visit("/notes");
  app.screen.see("Now: 1700000000000");

  app.clock.advance(60_000);
  app.screen.type("body", "Ship tests");
  await app.screen.tap("Save");
  app.screen.see("Ship tests");
  app.screen.see("Now: 1700000060000");

  app.network.intercept("https://rates.example/", () => json({ eur: 0.91 }));
  const r = await fetch("https://rates.example/latest");
  const fx = (await r.json()) as { eur: number };
  if (fx.eur !== 0.91) throw new Error("Expected intercepted response");
} finally {
  app.close();
}
```

## Running tests in CI

```sh
welt check --json
welt test --target web --workers 2 --junit reports/welt.xml --json
welt test --target all --watch
```
