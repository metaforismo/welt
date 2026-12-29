# WELT_ERR_USAGE

Invalid CLI command or flags.

- **Severity**: `error`
- **Phase**: `cli`

## Reason

A welt CLI invocation omitted a required argument or passed an unknown command, flag, adapter, or target.

## Fix

Run welt --help to inspect valid commands and flags; exit code is 2.

## Related

- [Guide](../cli.md)
- [All error codes](./index.md)
