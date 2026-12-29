# WELT_ERR_CHECK

Static project checks failed.

- **Severity**: `error`
- **Phase**: `cli`

## Reason

welt check found one or more route, TypeScript, leak, broken-link, or static error diagnostics.

## Fix

Inspect the diagnostics array in --json output (each item has code, file, line, column, message, and fix) and resolve every error.

## Related

- [Guide](../cli.md)
- [All error codes](./index.md)
