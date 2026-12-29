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
| [`WELT_ERR_TEST_BROWSER`](./WELT_ERR_TEST_BROWSER.md) | error | test | No Chromium browser installation found |
| [`WELT_ERR_TEST_CONFIG`](./WELT_ERR_TEST_CONFIG.md) | error | test | Incomplete test driver configuration |
| [`WELT_ERR_TEST_WASM`](./WELT_ERR_TEST_WASM.md) | error | test | Phone layout WASM binary not found |
| [`WELT_ERR_TEST_RECONCILER`](./WELT_ERR_TEST_RECONCILER.md) | error | test | react-reconciler could not be loaded |
| [`WELT_ERR_TEST_NOT_FOUND`](./WELT_ERR_TEST_NOT_FOUND.md) | error | test | Control or field not found on screen |
| [`WELT_ERR_TEST_ASSERT`](./WELT_ERR_TEST_ASSERT.md) | error | test | Screen assertion timed out |
| [`WELT_ERR_TEST_FAILED`](./WELT_ERR_TEST_FAILED.md) | error | test | Test case failed with an error |
| [`WELT_ERR_VERIFY_CUTOFF`](./WELT_ERR_VERIFY_CUTOFF.md) | error | verify | Content overflows viewport or is clipped |
| [`WELT_ERR_VERIFY_OVERLAP`](./WELT_ERR_VERIFY_OVERLAP.md) | error | verify | Visible interactive controls overlap |
| [`WELT_ERR_VERIFY_UNNAMED`](./WELT_ERR_VERIFY_UNNAMED.md) | error | verify | Interactive control or image lacks an accessible name |
| [`WELT_ERR_VERIFY_KEYBOARD`](./WELT_ERR_VERIFY_KEYBOARD.md) | error | verify | Control unreachable by keyboard or missing focus indicator |
| [`WELT_ERR_VERIFY_CONTRAST`](./WELT_ERR_VERIFY_CONTRAST.md) | error | verify | Text contrast ratio below WCAG 2.1 AA |
| [`WELT_ERR_VERIFY_SHIFT`](./WELT_ERR_VERIFY_SHIFT.md) | error | verify | Layout shifted while loading |
| [`WELT_ERR_VERIFY_BROKEN`](./WELT_ERR_VERIFY_BROKEN.md) | error | verify | Broken image, failed asset, or blank no-JS page |
| [`WELT_ERR_VERIFY_ERROR`](./WELT_ERR_VERIFY_ERROR.md) | error | verify | Uncaught runtime exception or server error during verification |
| [`WELT_ERR_DRIVE_SOCKET`](./WELT_ERR_DRIVE_SOCKET.md) | error | drive | UNIX socket path exceeds OS limit |
| [`WELT_ERR_DRIVE_PERMS`](./WELT_ERR_DRIVE_PERMS.md) | error | drive | Could not set 0600 permissions on drive socket |
| [`WELT_ERR_DRIVE_ACTIVE`](./WELT_ERR_DRIVE_ACTIVE.md) | error | drive | A drive session is already running |
| [`WELT_ERR_DRIVE_ARGS`](./WELT_ERR_DRIVE_ARGS.md) | error | drive | Invalid or missing drive command arguments |
| [`WELT_ERR_DRIVE_NOT_FOUND`](./WELT_ERR_DRIVE_NOT_FOUND.md) | error | drive | Element not found in active drive session |
| [`WELT_ERR_DRIVE_TOO_LARGE`](./WELT_ERR_DRIVE_TOO_LARGE.md) | error | drive | Drive socket request exceeded size limit |
| [`WELT_ERR_DATA_SCHEMA`](./WELT_ERR_DATA_SCHEMA.md) | error | data | Invalid welt/data table or schema definition |
| [`WELT_ERR_DATA_MIGRATION`](./WELT_ERR_DATA_MIGRATION.md) | error | data | Invalid migration definition |
| [`WELT_ERR_DATA_MIGRATION_DRIFT`](./WELT_ERR_DATA_MIGRATION_DRIFT.md) | error | data | Applied migration changed after execution |
| [`WELT_ERR_DATA_MIGRATION_ORDER`](./WELT_ERR_DATA_MIGRATION_ORDER.md) | error | data | Out-of-order migration version |
| [`WELT_ERR_DATA_VALIDATION`](./WELT_ERR_DATA_VALIDATION.md) | error | data | Row data failed schema validation |
| [`WELT_ERR_DATA_CONFLICT`](./WELT_ERR_DATA_CONFLICT.md) | error | data | Primary key conflict on insert |
| [`WELT_ERR_DATA_QUERY`](./WELT_ERR_DATA_QUERY.md) | error | data | Unknown column in query filter or sort |
| [`WELT_ERR_DATA_BROWSER`](./WELT_ERR_DATA_BROWSER.md) | error | data | IndexedDB backend unavailable or uninitialized |
| [`WELT_ERR_DATA_SYNC`](./WELT_ERR_DATA_SYNC.md) | error | data | Sync client requires sync-enabled database |
| [`WELT_ERR_USAGE`](./WELT_ERR_USAGE.md) | error | cli | Invalid CLI command or flags |
| [`WELT_ERR_CONFIG`](./WELT_ERR_CONFIG.md) | error | cli | Failed to load welt.config.ts |
| [`WELT_ERR_ROUTES`](./WELT_ERR_ROUTES.md) | error | cli | Route tree discovery failed |
| [`WELT_ERR_BUILD`](./WELT_ERR_BUILD.md) | error | cli | Production build failed |
| [`WELT_ERR_CHECK`](./WELT_ERR_CHECK.md) | error | cli | Static project checks failed |
| [`WELT_ERR_TEST`](./WELT_ERR_TEST.md) | error | cli | One or more welt test cases failed |
| [`WELT_ERR_VERIFY`](./WELT_ERR_VERIFY.md) | error | cli | Visual or accessibility verification found errors |
| [`WELT_ERR_DRIVE`](./WELT_ERR_DRIVE.md) | error | cli | Browser drive, describe, or shot command failed |
| [`WELT_ERR_MCP`](./WELT_ERR_MCP.md) | error | cli | MCP stdio server encountered a fatal error |
| [`WELT_ERR_START`](./WELT_ERR_START.md) | error | cli | Production server failed to start |
| [`WELT_ERR_CREATE`](./WELT_ERR_CREATE.md) | error | cli | Project scaffolding failed |
| [`WELT_ERR_DEV`](./WELT_ERR_DEV.md) | error | cli | Development server failed to start |
| [`WELT_ERR_UNKNOWN`](./WELT_ERR_UNKNOWN.md) | error | cli | Unexpected CLI error |
| [`WELT_ERR_MISSING_PERMISSION`](./WELT_ERR_MISSING_PERMISSION.md) | error | build/ios | Missing iOS permission usage description or background task identifier |
