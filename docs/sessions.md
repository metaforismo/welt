# Sessions and middleware

Use `createCookieSession` from `welt/server` for HMAC-SHA256 signed, tamper-proof `HttpOnly` cookie sessions with zero external dependencies.

## Signed cookie sessions

`createCookieSession` uses Web Crypto (`crypto.subtle`) so it works identically on Node, Bun, Deno, Vercel, and Cloudflare Workers. Pass an array of secrets to rotate signing keys without signing users out.

```ts welt-example:sessions
import { compileFromFiles } from "welt/router/core";
import {
  createCookieSession,
  createRequestHandler,
  json,
  redirect,
  type MiddlewareFunction,
} from "welt/server";

interface UserSession {
  readonly email: string;
  readonly role: "admin";
}

const session = createCookieSession<UserSession>({
  name: "app_session",
  secret: "replace-with-a-long-env-secret-key",
  maxAge: 60 * 60 * 24,
  httpOnly: true,
  sameSite: "Lax",
});

const guard: MiddlewareFunction = async (ctx, next) => {
  const user = await session.get(ctx.cookies);
  if (!user) return redirect("/sign-in");
  ctx.context.user = user;
  return next();
};

const tree = compileFromFiles([
  { relativePath: "admin/_middleware.ts", file: "app/admin/_middleware.ts" },
  { relativePath: "admin/index+api.ts", file: "app/admin/index+api.ts" },
  { relativePath: "login+api.ts", file: "app/login+api.ts" },
]);

const handler = createRequestHandler({
  tree,
  loadModule: async (id) => {
    if (id === "admin/_middleware") return { middleware: guard };
    if (id === "admin/index+api") return { GET: ({ context }) => json({ user: context.user }) };
    if (id === "login+api") {
      return {
        POST: async ({ cookies }) => {
          await session.set(cookies, { email: "ada@example.com", role: "admin" });
          return json({ ok: true });
        },
      };
    }
    return undefined;
  },
});

const unauth = await handler(new Request("https://app.example/admin"));
if (unauth.status !== 302 || unauth.headers.get("location") !== "/sign-in") {
  throw new Error("Expected redirect for unauthenticated request");
}

const loginRes = await handler(
  new Request("https://app.example/login", {
    method: "POST",
    headers: { origin: "https://app.example" },
  }),
);
const setCookie = loginRes.headers.getSetCookie()[0] ?? "";
const cookiePair = setCookie.split(";")[0] ?? "";

const authed = await handler(
  new Request("https://app.example/admin", { headers: { cookie: cookiePair } }),
);
if (authed.status !== 200) throw new Error(`Expected 200, got ${authed.status}`);
```

## Middleware contract

`_middleware.ts` runs before every page and API route inside its folder and subfolders.

- `ctx.cookies` reads and writes cookies on the response.
- `ctx.headers` attaches headers safely (CRLF-checked).
- `ctx.context` passes authenticated user records to downstream loaders, actions, and API handlers.
- Returning or throwing `redirect()` works seamlessly for both full document requests (302) and client-side `<Link>` navigations (`_welt_data=1` JSON envelope).

## Cross-site request protection

Non-GET page actions and API requests enforce `Origin`, `Referer`, and `Sec-Fetch-Site` verification (`WELT_ERR_CSRF`, HTTP 403). Authenticated page actions carrying cookies without any of those three headers are rejected.
