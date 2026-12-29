# Data loading and API routes

Export a `loader` function from any route or `_layout.tsx`. Welt runs matched layout and page loaders in parallel on the server and strips `loader`, `action`, `*.server.ts`, and unused server imports from client bundles.

## Loader context

`loader(ctx)` receives:

- `ctx.request`: standard Fetch `Request`
- `ctx.url`: parsed `URL`
- `ctx.params`: validated route parameters (prototype-key sanitized)
- `ctx.search`: validated query parameters (prototype-key sanitized)
- `ctx.cookies`: cookie reader and writer (`get`, `set`, `delete`)
- `ctx.headers`: injection-safe `SafeHeaders`
- `ctx.context`: per-request object shared from `_middleware.ts`
- `ctx.signal`: `AbortSignal` for cancelled requests
- `ctx.tags(...names)`: attach cache invalidation tags

Read loader data in the component with `useLoaderData<T>()`. Each `_layout.tsx` receives its own loader data.

## Validating parameters, search, and API bodies

Export `paramsSchema`, `searchSchema`, or (on `+api.ts`) `bodySchema` using any Standard Schema v1 validator (such as Zod, Valibot, ArkType, or a plain inline validator):

```ts welt-example:data-api
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler, json } from "welt/server";

const productSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "docs",
    validate(raw: unknown) {
      const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      if (typeof rec.name !== "string" || rec.name.length < 2) {
        return { issues: [{ message: "name must be at least 2 characters" }] };
      }
      return { value: { name: rec.name } };
    },
  },
};

const tree = compileFromFiles([
  { relativePath: "api/products+api.ts", file: "app/api/products+api.ts" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async () => ({
    bodySchema: productSchema,
    POST: ({ body }) => json({ created: body }, { status: 201 }),
  }),
});

const badRes = await handler(
  new Request("https://example.com/api/products", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "a" }),
  }),
);
if (badRes.status !== 400) throw new Error(`Expected 400, got ${badRes.status}`);

const okRes = await handler(
  new Request("https://example.com/api/products", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Welt Boot" }),
  }),
);
if (okRes.status !== 201) throw new Error(`Expected 201, got ${okRes.status}`);
```

## Redirects and 404

Return or throw `redirect("/path", 302)`, and throw `notFound()`, from any loader, action, or middleware. Open redirects (`//evil.example`, `javascript:`, backslashes, and unapproved cross-origin URLs) are blocked with `WELT_ERR_OPEN_REDIRECT`.

## Server-only code and environment variables

- Put server helpers in `*.server.ts`, `loader`, `action`, `_middleware.ts`, or `+api.ts`.
- Mixed type-and-value imports such as `import { type Product, listProducts } from "./db.server"` are safe when only the value is used inside `loader` or `action`.
- Only `PUBLIC_*` environment variables are exposed to client code (`WELT_ERR_ENV_LEAK`).
