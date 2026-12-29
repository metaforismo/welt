# WELT_ERR_ENV_LEAK

Non-public environment variable read in client code.

- **Severity**: `error`

## Reason

Client code accesses import.meta.env.* without the PUBLIC_ prefix, or reads process.env.* directly.

## Fix

Prefix browser-safe variables with PUBLIC_, or read private secrets inside a server loader or action.

## Related

- [Guide](../data.md)
- [All error codes](./index.md)
