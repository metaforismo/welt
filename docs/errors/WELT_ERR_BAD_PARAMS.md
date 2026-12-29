# WELT_ERR_BAD_PARAMS

Route parameter schema validation failed.

- **Severity**: `error`
- **HTTP status**: `400`

## Reason

URL path parameters failed the route's exported `paramsSchema` Standard Schema validator.

## Fix

Pass valid route parameters matching `paramsSchema`.

## Related

- [Guide](../data.md)
- [All error codes](./index.md)
