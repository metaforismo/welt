# Streaming and deferred data

Use `defer()` in a server loader and `<Await>` in the component to send the page shell immediately while slow data streams in.

## How streaming works

- On initial HTML loads: React 19 `renderToReadableStream` flushes the shell and `<Await fallback={...}>` right away, then streams resolved markup and CSP-nonced `window.__WELT_DEFER__` chunks as each promise settles. On hydration, Welt drains queued chunks synchronously so React 19 `use()` hydrates without a fallback flash.
- On client-side navigations: `_welt_data=1` responds with `application/x-ndjson`, sending an `initial` line immediately followed by `defer` lines as promises resolve.

```tsx welt-example:streaming
import React from "react";
import { Await, defer, useLoaderData } from "welt";
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler } from "welt/server";

const tree = compileFromFiles([
  { relativePath: "shop+server.tsx", file: "app/shop+server.tsx" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async () => ({
    loader: () => {
      const slowRecs = new Promise<string[]>((resolve) =>
        setTimeout(() => resolve(["Cedar Shoe Trees", "Bridle Belt"]), 20),
      );
      return defer({ title: "Catalog", recs: slowRecs });
    },
    default: () => {
      const data = useLoaderData<{ title: string; recs: Promise<string[]> }>();
      return (
        <section>
          <h1>{data.title}</h1>
          <Await resolve={data.recs} fallback={<p>Loading pairings...</p>}>
            {(items) => <ul>{items.map((x) => <li key={x}>{x}</li>)}</ul>}
          </Await>
        </section>
      );
    },
  }),
});

const htmlRes = await handler(new Request("https://shop.example/shop"));
const html = await htmlRes.text();
if (!html.includes("Catalog") || !html.includes("Cedar Shoe Trees")) {
  throw new Error("Expected streamed HTML with resolved deferred items");
}

const ndjsonRes = await handler(
  new Request("https://shop.example/shop?_welt_data=1", {
    headers: { "x-welt-data": "1" },
  }),
);
const lines = (await ndjsonRes.text()).trim().split("\n").map((l) => JSON.parse(l));
if (lines[0].type !== "initial" || lines[1].type !== "defer") {
  throw new Error("Expected NDJSON initial + defer frames");
}
```

## Handling deferred errors

Pass `errorElement` to `<Await>` to isolate a failing slow block without crashing the rest of the page. In production (`dev: false`), rejected deferred errors are sanitized and never leak stack traces.
