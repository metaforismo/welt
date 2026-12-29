# WELT_ERR_HEADER_INJECTION

HTTP header or cookie injection blocked.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

A header name, header value, redirect target, or cookie attribute contained CR/LF, NUL, control characters, or invalid syntax.

## Fix

Strip control characters and untrusted semicolons before writing HTTP headers or cookies.

## Related

- [Guide](../sessions.md)
- [All error codes](./index.md)
