# WELT_ERR_VERIFY_CUTOFF

Content overflows viewport or is clipped.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

An element extended beyond the horizontal viewport boundary or clipped visible text horizontally without text-overflow: ellipsis.

## Fix

Allow text and flex/grid children to wrap (min-width: 0, flex-wrap: wrap, max-width: 100%) instead of using rigid widths wider than the viewport.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
