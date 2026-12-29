# WELT_ERR_ROUTE_SEGMENT

Invalid dynamic route segment.

- **Severity**: `error`

## Reason

A filename mixes static text and brackets inside one segment (for example item-[id].tsx).

## Fix

Place dynamic parameters in their own path segment, such as items/[id].tsx.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
