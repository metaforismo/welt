# WELT_ERR_NOT_BUILT

Production build output not found.

- **Severity**: `error`

## Reason

`welt start` was run before `welt build` generated dist/manifest.json and dist/server/entry.mjs.

## Fix

Run `welt build` before starting the production server.

## Related

- [Guide](../deploying.md)
- [All error codes](./index.md)
