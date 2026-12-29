# WELT_ERR_ROUTES_BOTH

Both routes.ts and app/ directory present.

- **Severity**: `error`

## Reason

A project defined both a programmatic routes.ts file and file-based routes under app/.

## Fix

Choose one routing mode: delete routes.ts to use app/ file routes, or move files out of app/ to use routes.ts.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
