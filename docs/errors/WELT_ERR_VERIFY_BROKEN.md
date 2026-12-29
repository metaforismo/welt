# WELT_ERR_VERIFY_BROKEN

Broken image, failed asset, or blank no-JS page.

- **Severity**: `error`
- **Phase**: `verify`

## Reason

An image failed to decode, a subresource returned an HTTP error, or the page rendered empty when JavaScript was disabled.

## Fix

Fix broken asset URLs and server-render initial HTML (+server or +static) so content displays with JavaScript off.

## Related

- [Guide](../verify.md)
- [All error codes](./index.md)
