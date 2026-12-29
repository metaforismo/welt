# WELT_ERR_ROUTE_CONFLICT

Conflicting route patterns.

- **Severity**: `error`

## Reason

Two route files or API routes resolve to the same structural URL pattern (for example posts/[id].tsx and posts/[slug].tsx).

## Fix

Rename or remove one of the conflicting routes so each URL structure has one owner.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
