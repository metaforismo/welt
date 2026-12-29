# WELT_ERR_CSRF

Cross-site state-changing request blocked.

- **Severity**: `error`
- **HTTP status**: `403`

## Reason

A non-GET request failed Origin, Referer, or Sec-Fetch-Site verification (or lacked all three while carrying cookies).

## Fix

Submit forms from the same origin, or configure trusted endpoints appropriately if intentionally exposing a public cross-origin API.

## Related

- [Guide](../sessions.md)
- [All error codes](./index.md)
