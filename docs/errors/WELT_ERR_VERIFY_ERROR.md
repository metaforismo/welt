# WELT_ERR_VERIFY_ERROR

Uncaught runtime exception or server error during verification.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

The page logged a console.error, threw an uncaught exception, or received an HTTP 5xx response while audited.

## Fix

Fix the runtime exception or server error shown in the finding message and rerun welt verify.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
