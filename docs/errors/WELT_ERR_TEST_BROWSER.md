# WELT_ERR_TEST_BROWSER

No Chromium browser installation found.

- **Severity**: `error`
- **Phase**: `test`

## Reason

The CDP web test driver searched standard macOS, Linux, and Windows locations and WELT_BROWSER, but found no Chrome, Edge, or Chromium binary.

## Fix

Install Chrome, Edge, or Chromium, or set WELT_BROWSER=/absolute/path/to/chrome before running welt test.

## Related

- [Guide](../testing.md)
- [All error codes](./index.md)
