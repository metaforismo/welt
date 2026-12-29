# WELT_ERR_VERIFY_UNNAMED

Interactive control or image lacks an accessible name.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

A button, link, or input had no visible text, associated label, or aria-label, or an image omitted its alt attribute.

## Fix

Add visible label text, a <label htmlFor> element, aria-label on icon buttons, and a meaningful alt attribute (or alt="" for decorative images).

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
