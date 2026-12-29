# WELT_ERR_TEST_ASSERT

Screen assertion timed out.

- **Severity**: `error`
- **Phase**: `test`

## Reason

screen.see or screen.gone waited until timeout, and the screen still did not match the expected text or absence of text.

## Fix

Inspect the visible screen text printed in the failure output to see whether the route navigated, an error rendered, or the expected copy differs.

## Related

- [Guide](../testing.md)
- [All error codes](./index.md)
