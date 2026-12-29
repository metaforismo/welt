import assert from "node:assert/strict";
import test from "node:test";
import { compileFromFiles } from "welt/router/core";
import { createRequestHandler, verifyCsrfOrigin } from "welt/server";

const site = "https://app.example";
const other = "https://other.example";
const cookie = "session=test";
const app = "welt";

function verify(headers) {
  verifyCsrfOrigin(new Request(site, { method: "POST", headers }), { requireOriginOnCookies: true });
}

function expectStatus(headers, expected) {
  if (expected === 200) assert.doesNotThrow(() => verify(headers));
  else assert.throws(() => verify(headers), { code: "WELT_ERR_CSRF", status: 403 });
}

// Cookie, app header, Origin, Sec-Fetch-Site, expected status.
const cases = [
  [false, false, site, "same-origin", 200],
  [false, false, site, "cross-site", 403],
  [false, false, site, null, 200],
  [false, false, other, "same-origin", 403],
  [false, false, other, "cross-site", 403],
  [false, false, other, null, 403],
  [false, false, "null", "same-origin", 403],
  [false, false, "null", "cross-site", 403],
  [false, false, "null", null, 403],
  [false, false, null, "same-origin", 200],
  [false, false, null, "cross-site", 403],
  [false, false, null, null, 200],

  [false, true, site, "same-origin", 200],
  [false, true, site, "cross-site", 403],
  [false, true, site, null, 200],
  [false, true, other, "same-origin", 403],
  [false, true, other, "cross-site", 403],
  [false, true, other, null, 403],
  [false, true, "null", "same-origin", 403],
  [false, true, "null", "cross-site", 403],
  [false, true, "null", null, 403],
  [false, true, null, "same-origin", 200],
  [false, true, null, "cross-site", 403],
  [false, true, null, null, 200],

  [true, false, site, "same-origin", 200],
  [true, false, site, "cross-site", 403],
  [true, false, site, null, 200],
  [true, false, other, "same-origin", 403],
  [true, false, other, "cross-site", 403],
  [true, false, other, null, 403],
  [true, false, "null", "same-origin", 403],
  [true, false, "null", "cross-site", 403],
  [true, false, "null", null, 403],
  [true, false, null, "same-origin", 200],
  [true, false, null, "cross-site", 403],
  [true, false, null, null, 403],

  [true, true, site, "same-origin", 200],
  [true, true, site, "cross-site", 403],
  [true, true, site, null, 200],
  [true, true, other, "same-origin", 403],
  [true, true, other, "cross-site", 403],
  [true, true, other, null, 403],
  [true, true, "null", "same-origin", 403],
  [true, true, "null", "cross-site", 403],
  [true, true, "null", null, 403],
  [true, true, null, "same-origin", 200],
  [true, true, null, "cross-site", 403],
  [true, true, null, null, 200],
];

for (const [withCookie, withApp, origin, fetchSite, status] of cases) {
  test(`POST cookie=${withCookie} app=${withApp} origin=${origin ?? "absent"} site=${fetchSite ?? "absent"}`, () => {
    const headers = {};
    if (withCookie) headers.cookie = cookie;
    if (withApp) headers["x-welt-app"] = app;
    if (origin !== null) headers.origin = origin;
    if (fetchSite !== null) headers["sec-fetch-site"] = fetchSite;
    expectStatus(headers, status);
  });
}

test("only a nonblank app header of at most 200 characters qualifies", () => {
  for (const value of ["", "  \t ", "a".repeat(201)]) expectStatus({ cookie, "x-welt-app": value }, 403);
  expectStatus({ cookie, "x-welt-app": "a".repeat(200) }, 200);
});

test("app header cannot override browser headers", () => {
  const headers = { cookie, "x-welt-app": app };
  expectStatus({ ...headers, referer: other }, 403);
  expectStatus({ ...headers, referer: "invalid" }, 403);
  expectStatus({ ...headers, referer: site + "/account" }, 200);
  expectStatus({ ...headers, "sec-fetch-site": "none" }, 403);
  expectStatus({ ...headers, "sec-fetch-site": "" }, 403);
});

function fixture(grant) {
  let calls = 0;
  const files = grant ? ["_middleware.ts", "index+server.tsx"] : ["index+server.tsx"];
  const tree = compileFromFiles(files.map((relativePath) => ({ relativePath, file: "app/" + relativePath })));
  const modules = {
    _middleware: {
      middleware({ request }, next) {
        if (request.method !== "OPTIONS") return next();
        return new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": other,
            "access-control-allow-credentials": "true",
            "access-control-allow-methods": "POST",
            "access-control-allow-headers": "x-welt-app",
          },
        });
      },
    },
    "index+server": { action: () => ({ calls: ++calls }) },
  };
  const handle = createRequestHandler({ tree, loadModule: async (id) => modules[id] });
  const preflight = () => handle(new Request(site, {
    method: "OPTIONS",
    headers: {
      origin: other,
      "access-control-request-method": "POST",
      "access-control-request-headers": "x-welt-app",
    },
  }));
  return { handle, preflight, calls: () => calls };
}

test("default preflight does not grant x-welt-app", async () => {
  const response = await fixture(false).preflight();
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("access-control-allow-headers"), null);
});

test("middleware granting preflight cannot authorize a foreign or null Origin on POST", async () => {
  const { handle, preflight, calls } = fixture(true);
  const response = await preflight();
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), other);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  assert.equal(response.headers.get("access-control-allow-methods"), "POST");
  assert.equal(response.headers.get("access-control-allow-headers"), "x-welt-app");
  for (const origin of [other, "null"]) {
    const post = await handle(new Request(site, {
      method: "POST",
      headers: { cookie, origin, "x-welt-app": app, "content-type": "application/x-www-form-urlencoded" },
      body: "name=test",
    }));
    assert.equal(post.status, 403);
    assert.equal((await post.json()).code, "WELT_ERR_CSRF");
    assert.equal(calls(), 0);
  }
  const native = await handle(new Request(site, {
    method: "POST",
    headers: { cookie, "x-welt-app": app, "x-welt-action": "1", "content-type": "application/x-www-form-urlencoded" },
    body: "name=test",
  }));
  assert.equal(native.status, 200);
  assert.equal(calls(), 1);
});
