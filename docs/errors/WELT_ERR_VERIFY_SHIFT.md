# WELT_ERR_VERIFY_SHIFT

Layout shifted while loading.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

Visible page elements moved unexpectedly during slow-network loading (CLS > 0.1 or displacement >= 40 px).

## Fix

Set explicit width and height or CSS aspect-ratio on images and reserve vertical space for async or deferred regions.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
