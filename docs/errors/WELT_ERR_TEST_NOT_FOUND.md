# WELT_ERR_TEST_NOT_FOUND

Control or field not found on screen.

- **Severity**: `error`
- **Phase**: `test`

## Reason

screen.tap, screen.type, screen.choose, or screen.scroll waited until timeout without finding a visible element matching the given name, label, testId, or selector.

## Fix

Check the visible elements and closest-match suggestion printed in the failure message, and align the test label or component accessible name.

## Related

- [Guide](../testing.md)
- [All error codes](./index.md)
