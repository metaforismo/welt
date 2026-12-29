# WELT_ERR_ZERO_JS

Interactive hook or event handler in client = false page.

- **Severity**: `error`

## Reason

A route exports `client = false` (zero JavaScript) while calling client React hooks or attaching JSX event handlers.

## Fix

Remove `export const client = false`, or replace interactive handlers with links and progressive-enhancement <Form> actions.

## Related

- [Guide](../routes.md)
- [All error codes](./index.md)
