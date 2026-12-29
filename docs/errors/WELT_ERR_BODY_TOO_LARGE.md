# WELT_ERR_BODY_TOO_LARGE

Request body exceeds configured byte limit.

- **Severity**: `error`
- **HTTP status**: `413`

## Reason

The declared Content-Length or streamed body size exceeded `security.maxBodyBytes` (default 1 MiB).

## Fix

Send a smaller payload or raise `security.maxBodyBytes` in welt.config.ts when handling larger uploads.

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
