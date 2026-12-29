# Caching and revalidation

Welt supports static pre-rendering (`+static`), time-based revalidation (`revalidate`), on-demand invalidation (`revalidateTag`, `revalidatePath`), and conditional `ETag` (`304 Not Modified`) responses.

## Declaring revalidation and tags

Export `revalidate` (seconds) and optional `tags` on a route module, and call `ctx.tags(...)` inside `loader(ctx)` for dynamic tags such as `product:${slug}`.

## User isolation and Set-Cookie safety

Welt enforces two cache safety invariants automatically:

1. Requests carrying `Cookie` or `Authorization` bypass the shared public HTML cache (`X-Welt-Cache: BYPASS`, `Vary: Cookie, Authorization`, `Cache-Control: private, no-store`), so one user's rendered page can never leak to another.
2. Any response emitting `Set-Cookie` is never written to the public cache and never sends `Cache-Control: public`.

```tsx welt-example:caching
import React from "react";
import { useLoaderData } from "welt";
import { compileFromFiles } from "welt/router/core";
import { RevalidationCache, createRequestHandler } from "welt/server";

const cache = new RevalidationCache();
let renderCount = 0;

const tree = compileFromFiles([
  { relativePath: "products/[slug]+static.tsx", file: "app/products/[slug]+static.tsx" },
]);

const handler = createRequestHandler({
  tree,
  cache,
  dev: false,
  loadModule: async () => ({
    revalidate: 60,
    tags: ["products"],
    loader: (ctx: { params: Record<string, string | undefined>; tags: (...t: string[]) => void }) => {
      ctx.tags(`product:${ctx.params.slug}`);
      renderCount += 1;
      return { renderCount };
    },
    default: () => {
      const data = useLoaderData<{ renderCount: number }>();
      return <p>Version {data.renderCount}</p>;
    },
  }),
});

const r1 = await handler(new Request("https://shop.example/products/boot"));
if (r1.headers.get("x-welt-cache") !== "MISS") throw new Error("Expected MISS");
const etag = r1.headers.get("etag") ?? "";

const r2 = await handler(new Request("https://shop.example/products/boot"));
if (r2.headers.get("x-welt-cache") !== "HIT") throw new Error("Expected HIT");

const r304 = await handler(
  new Request("https://shop.example/products/boot", { headers: { "if-none-match": etag } }),
);
if (r304.status !== 304) throw new Error("Expected 304 Not Modified");

cache.revalidateTag("product:boot");
const r3 = await handler(new Request("https://shop.example/products/boot"));
if (r3.headers.get("x-welt-cache") !== "MISS" || renderCount !== 2) {
  throw new Error("Expected revalidation after revalidateTag");
}
```

## Version skew protection

When `web.skewProtection` is enabled (the default), `welt build` keeps the previous build's hashed client assets reachable in `dist/client/assets/`. Open tabs keep working while a user types, and on the next route transition Welt detects the new `X-Welt-Build-Id` header and performs a clean document navigation into the new release.
