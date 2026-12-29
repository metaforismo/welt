# WELT_ERR_START

Production server failed to start.

- **Severity**: `error`
- **Phase**: `cli`

## Reason

welt start could not boot dist/manifest.json or bind the requested host and port.

## Fix

Run welt build first and ensure the chosen port is not already in use.

## Related

- [Guide](../deploying.md)
- [All error codes](./index.md)
