# Error reference

Every Welt CLI, build, static check, and runtime security error has a stable code, a documented reason, and a concrete fix.

| Code | Severity | Phase / HTTP | Summary |
| --- | --- | --- | --- |
| [`WELT_ERR_ROUTES_BOTH`](./WELT_ERR_ROUTES_BOTH.md) | error | build/check | Both routes.ts and app/ directory present |
| [`WELT_ERR_ROUTES_CONFIG`](./WELT_ERR_ROUTES_CONFIG.md) | error | build/check | Invalid routes.ts default export |
| [`WELT_ERR_ROUTE_INVALID`](./WELT_ERR_ROUTE_INVALID.md) | error | build/check | Invalid route definition |
| [`WELT_ERR_ROUTE_CONFLICT`](./WELT_ERR_ROUTE_CONFLICT.md) | error | build/check | Conflicting route patterns |
| [`WELT_ERR_ROUTE_MODE`](./WELT_ERR_ROUTE_MODE.md) | error | build/check | Unknown render mode suffix |
| [`WELT_ERR_ROUTE_SEGMENT`](./WELT_ERR_ROUTE_SEGMENT.md) | error | build/check | Invalid dynamic route segment |
| [`WELT_ERR_ROUTE_PARAM`](./WELT_ERR_ROUTE_PARAM.md) | error | build/check | Invalid route parameter name |
| [`WELT_ERR_ROUTE_REST`](./WELT_ERR_ROUTE_REST.md) | error | build/check | Rest parameter not in final segment |
| [`WELT_ERR_ROUTE_DUP_PARAM`](./WELT_ERR_ROUTE_DUP_PARAM.md) | error | build/check | Duplicate parameter name in route |
| [`WELT_ERR_SERVER_LEAK`](./WELT_ERR_SERVER_LEAK.md) | error | build/check | Server-only module imported into client code |
| [`WELT_ERR_ENV_LEAK`](./WELT_ERR_ENV_LEAK.md) | error | build/check | Non-public environment variable read in client code |
| [`WELT_ERR_ZERO_JS`](./WELT_ERR_ZERO_JS.md) | error | build/check | Interactive hook or event handler in client = false page |
| [`WELT_ERR_TARGET_API`](./WELT_ERR_TARGET_API.md) | error | build/check | API unavailable on target platform |
| [`WELT_ERR_BROKEN_LINK`](./WELT_ERR_BROKEN_LINK.md) | error | build/check | Internal Link points to unknown route |
| [`WELT_ERR_ADAPTER_STATIC`](./WELT_ERR_ADAPTER_STATIC.md) | error | build/check | Static adapter cannot export server or API routes |
| [`WELT_ERR_NOT_BUILT`](./WELT_ERR_NOT_BUILT.md) | error | build/check | Production build output not found |
| [`WELT_ERR_BAD_PATH`](./WELT_ERR_BAD_PATH.md) | error | 400 | Malformed request pathname |
| [`WELT_ERR_PATH_ESCAPE`](./WELT_ERR_PATH_ESCAPE.md) | error | 400 | Path traversal or encoded slash rejected |
| [`WELT_ERR_OPEN_REDIRECT`](./WELT_ERR_OPEN_REDIRECT.md) | error | 400 | Blocked unsafe or cross-origin redirect |
| [`WELT_ERR_HEADER_INJECTION`](./WELT_ERR_HEADER_INJECTION.md) | error | 400 | HTTP header or cookie injection blocked |
| [`WELT_ERR_INVALID_STATUS`](./WELT_ERR_INVALID_STATUS.md) | error | 500 | Invalid redirect HTTP status code |
| [`WELT_ERR_CSRF`](./WELT_ERR_CSRF.md) | error | 403 | Cross-site state-changing request blocked |
| [`WELT_ERR_BODY_TOO_LARGE`](./WELT_ERR_BODY_TOO_LARGE.md) | error | 413 | Request body exceeds configured byte limit |
| [`WELT_ERR_BODY_TIMEOUT`](./WELT_ERR_BODY_TIMEOUT.md) | error | 408 | Request body read timed out |
| [`WELT_ERR_UNSUPPORTED_MEDIA_TYPE`](./WELT_ERR_UNSUPPORTED_MEDIA_TYPE.md) | error | 415 | Unsupported Content-Type for request body |
| [`WELT_ERR_BAD_JSON`](./WELT_ERR_BAD_JSON.md) | error | 400 | Malformed JSON request body |
| [`WELT_ERR_BAD_BODY`](./WELT_ERR_BAD_BODY.md) | error | 400 | Malformed request body |
| [`WELT_ERR_JSON_DEPTH`](./WELT_ERR_JSON_DEPTH.md) | error | 400 | JSON payload exceeds maximum nesting depth |
| [`WELT_ERR_BAD_PARAMS`](./WELT_ERR_BAD_PARAMS.md) | error | 400 | Route parameter schema validation failed |
| [`WELT_ERR_BAD_SEARCH`](./WELT_ERR_BAD_SEARCH.md) | error | 400 | Query string schema validation failed |
| [`WELT_WARN_A11Y_ALT`](./WELT_WARN_A11Y_ALT.md) | warning | build/check | Image missing alt attribute |
| [`WELT_WARN_A11Y_NAME`](./WELT_WARN_A11Y_NAME.md) | warning | build/check | Interactive control missing accessible name |
| [`WELT_WARN_A11Y_CONTRAST`](./WELT_WARN_A11Y_CONTRAST.md) | warning | build/check | Low foreground/background contrast in inline style |
