# WELT_ERR_BAD_JSON

Malformed JSON request body.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

A request declared Content-Type: application/json but its body could not be parsed as valid JSON.

## Fix

Send well-formed UTF-8 JSON matching the expected schema.

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
