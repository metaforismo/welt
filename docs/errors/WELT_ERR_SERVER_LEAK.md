# WELT_ERR_SERVER_LEAK

Server-only module imported into client code.

- **Severity**: `error`

## Reason

Client-reachable code imports welt/server, server-only, a node:* built-in, or a *.server.* module.

## Fix

Move the import into a loader, action, +api route, _middleware.ts, or *.server.ts module, or use `import type` for types.

## Related

- [Guide](../data.md)
- [All error codes](./index.md)
