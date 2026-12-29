# WELT_ERR_BAD_PATH

Malformed request pathname.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

The request pathname contains double slashes (//) or disallowed control characters.

## Fix

Send canonical single-slash URL paths without control characters.

## Related

- [Guide](../start.md)
- [All error codes](./index.md)
