# Forms and actions

`<Form>` renders a standard HTML `<form>` so mutations work before JavaScript loads (or with JavaScript disabled) and upgrade smoothly to fetch submissions once hydrated.

## Progressive-enhancement action

Export `action(ctx)` alongside the route component. `ctx.fields` holds form fields, `ctx.formData` holds the parsed `FormData` (including uploaded `File` objects), and `ctx.json` holds parsed JSON bodies.

- Without JS: `POST` runs `action(ctx)`. Returning data re-renders SSR HTML with `useActionData()`; returning `redirect()` responds with `303 See Other` (Post/Redirect/Get).
- With JS: `<Form>` intercepts submit (preserving the clicked submitter button's `name` and `value`), calls the action with `x-welt-action: 1`, follows redirects or refreshes loader data, and exposes in-flight state via `useNavigation()`.

```tsx welt-example:forms
import React from "react";
import { Form, useActionData, useLoaderData } from "welt";
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler, redirect } from "welt/server";

const items: string[] = [];
const tree = compileFromFiles([
  { relativePath: "cart+server.tsx", file: "app/cart+server.tsx" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async () => ({
    loader: () => ({ items: [...items] }),
    action: (ctx: { fields: Record<string, string | readonly string[]> }) => {
      const intent = String(ctx.fields.intent ?? "add");
      const sku = String(ctx.fields.sku ?? "").trim();
      if (intent === "add" && sku) {
        items.push(sku);
        return redirect("/cart", 303);
      }
      return { error: "Select a product." };
    },
    default: () => {
      const data = useLoaderData<{ items: string[] }>();
      const res = useActionData<{ error?: string }>();
      return (
        <div>
          <Form method="post">
            <input name="sku" defaultValue="boot" />
            <button type="submit" name="intent" value="add">Add</button>
          </Form>
          {res?.error ? <p>{res.error}</p> : null}
          <p>Count: {data.items.length}</p>
        </div>
      );
    },
  }),
});

const postRes = await handler(
  new Request("https://shop.example/cart", {
    method: "POST",
    headers: {
      origin: "https://shop.example",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "intent=add&sku=boot",
  }),
);
if (postRes.status !== 303 || postRes.headers.get("location") !== "/cart") {
  throw new Error(`Expected 303 PRG redirect, got ${postRes.status}`);
}
if (items.length !== 1) throw new Error("Expected item added");
```

## Search forms in the URL

Use `<Form method="get" action="/en/search">` to update the URL query string (`?q=boot`) both with and without JavaScript.

## Optimistic updates

Read `useNavigation()` (`navigation.state === "submitting"` and `navigation.formData`) or React 19 `useOptimistic()` to reflect mutations immediately while the server action is in flight.

## File uploads

Set `encType="multipart/form-data"` on `<Form method="post">` and read `ctx.formData?.get("photo")` inside `action(ctx)`. Request bodies are strictly bounded by `security.maxBodyBytes` (413) and `security.bodyTimeoutMs` (408). Unsupported `Content-Type` headers return 415.
