# WELT_ERR_VERIFY_CONTRAST

Text contrast ratio below WCAG 2.1 AA.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

Computed text foreground color against its painted background fell below 4.5:1 for normal text or 3.0:1 for large text.

## Fix

Darken text or lighten backgrounds in light mode, and lighten text or use solid dark fill tokens in dark mode until contrast meets 4.5:1.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
