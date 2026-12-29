# WELT_ERR_JSON_DEPTH

JSON payload exceeds maximum nesting depth.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

A JSON request body nested objects or arrays deeper than 32 levels.

## Fix

Flatten the JSON structure before sending it to the server.

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
