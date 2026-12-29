# WELT_ERR_TEST_RECONCILER

react-reconciler could not be loaded.

- **Severity**: `error`
- **Phase**: `test`

## Reason

The phone simulator driver imports react-reconciler at runtime, and the package could not be resolved.

## Fix

Run npm install so the optional react-reconciler dependency is installed in node_modules.

## Related

- [Guide](../phone.md)
- [All error codes](./index.md)
