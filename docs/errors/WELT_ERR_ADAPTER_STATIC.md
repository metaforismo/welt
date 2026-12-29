# WELT_ERR_ADAPTER_STATIC

Static adapter cannot export server or API routes.

- **Severity**: `error`

## Reason

The static deployment adapter was selected for a project containing +server or +api routes.

## Fix

Switch the adapter to node, bun, deno, vercel, cloudflare, or docker, or convert routes to +static.

## Related

- [Guide](../deploying.md)
- [All error codes](./index.md)
