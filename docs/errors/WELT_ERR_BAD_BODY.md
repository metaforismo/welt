# WELT_ERR_BAD_BODY

Malformed request body.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

A multipart/form-data or form-encoded request body was malformed or missing its boundary.

## Fix

Let the browser or fetch FormData construct the Content-Type boundary automatically.

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
