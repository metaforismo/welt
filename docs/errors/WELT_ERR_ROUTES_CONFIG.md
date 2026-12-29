# WELT_ERR_ROUTES_CONFIG

Invalid routes.ts default export.

- **Severity**: `error`

## Reason

The default export of routes.ts is not an array produced by defineRoutes().

## Fix

Export `defineRoutes([...])` as the default export from routes.ts.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
