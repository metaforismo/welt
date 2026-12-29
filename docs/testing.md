# Testing

Welt ships `welt/test` (zero external dependencies) and the `welt test` CLI command so routes, forms, cookies, redirects, time-sensitive logic, and mocked external APIs run in milliseconds.

## Driving an app with `createAppTest`

`createAppTest` provides:

- `screen.visit(path)` — load a route and follow redirects while maintaining a cookie jar
- `screen.see(textOrRegex)` / `screen.dontSee(textOrRegex)` — assert visible page text
- `screen.type(name, value)` — fill a form input
- `screen.tap(label)` — click a link or submit button (preserving button `name` and `value`)
- `clock` — freeze and advance `Date.now()` (`clock.set`, `clock.advance`, `clock.restore`)
- `network` — intercept outbound `fetch()` calls and inspect recorded requests
- `permissions` — grant or deny named permissions deterministically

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

## Running checks and tests in CI

```sh
welt check --json
welt test --json
```
