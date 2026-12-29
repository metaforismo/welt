# WELT_ERR_INVALID_STATUS

Invalid redirect HTTP status code.

- **Severity**: `error`
- **HTTP status**: `500`

## Reason

redirect() received a status code outside 301, 302, 303, 307, or 308.

## Fix

Pass one of 301, 302, 303, 307, or 308 to redirect().

## Related

- [Guide](../start.md)
- [All error codes](./index.md)
