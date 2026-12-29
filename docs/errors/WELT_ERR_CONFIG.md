# WELT_ERR_CONFIG

Failed to load welt.config.ts.

- **Severity**: `error`
- **Phase**: `cli`

## Reason

welt.config.ts threw an error or exported an invalid configuration object.

## Fix

Export defineConfig({ ... }) as the default export of welt.config.ts and verify TypeScript syntax.

## Related

- [Guide](../start.md)
- [All error codes](./index.md)
