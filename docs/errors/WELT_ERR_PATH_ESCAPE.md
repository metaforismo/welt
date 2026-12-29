# WELT_ERR_PATH_ESCAPE

Path traversal or encoded slash rejected.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

The request path contains dot traversal (..), encoded slashes (%2f), encoded dots (%2e), backslashes, NUL bytes, or a symlink escaping the root directory.

## Fix

Keep request paths confined to valid route segments and static files under public/ or dist/client/.

## Related

- [Guide](../start.md)
- [All error codes](./index.md)
