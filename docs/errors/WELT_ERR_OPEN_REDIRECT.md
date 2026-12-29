# WELT_ERR_OPEN_REDIRECT

Blocked unsafe or cross-origin redirect.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

redirect() received a protocol-relative URL (//), backslash path, javascript:/data: scheme, or unapproved external origin.

## Fix

Use a same-origin path starting with a single /, or explicitly allow the origin via `{ external: true }` or `security.allowedRedirectOrigins`.

## Related

- [Guide](../sessions.md)
- [All error codes](./index.md)
