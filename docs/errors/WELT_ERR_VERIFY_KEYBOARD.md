# WELT_ERR_VERIFY_KEYBOARD

Control unreachable by keyboard or missing focus indicator.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

A clickable element cannot be focused with Tab (such as a div with an onClick handler) or suppresses its focus outline without a visible replacement.

## Fix

Use native <button>, <a>, and form controls, and keep a visible :focus-visible outline or ring.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
