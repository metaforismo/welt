# WELT_ERR_ROUTE_REST

Rest parameter not in final segment.

- **Severity**: `error`

## Reason

A catch-all segment ([...path] or [[...path]]) appeared before another path segment.

## Fix

Move the catch-all segment to the final position in the route path.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
