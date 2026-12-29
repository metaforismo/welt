# WELT_ERR_ROUTE_DUP_PARAM

Duplicate parameter name in route.

- **Severity**: `error`

## Reason

The same dynamic parameter name appears more than once in one route path.

## Fix

Give each parameter in the path a distinct name, such as /[lang]/products/[slug].

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
