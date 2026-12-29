# WELT_ERR_BODY_TIMEOUT

Request body read timed out.

- **Severity**: `error`
- **HTTP status**: `408`

## Reason

A client took longer than `security.bodyTimeoutMs` (default 10 s) to finish sending the request body.

## Fix

Ensure clients finish uploading promptly, or increase `security.bodyTimeoutMs` for large file uploads.

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
