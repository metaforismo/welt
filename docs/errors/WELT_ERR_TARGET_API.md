# WELT_ERR_TARGET_API

API unavailable on target platform.

- **Severity**: `error`

## Reason

A module or global is used in a file compiled for a target that does not support it (for example window in *.server.ts).

## Fix

Guard browser globals inside useEffect() or *.client.ts, and keep server modules in *.server.ts or loaders.

## Related

- [Guide](../start.md)
- [All error codes](./index.md)
