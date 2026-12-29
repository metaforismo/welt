# WELT_ERR_UNSUPPORTED_MEDIA_TYPE

Unsupported Content-Type for request body.

- **Severity**: `error`
- **HTTP status**: `415`

## Reason

A form action or schema-validated API route received a Content-Type it does not accept (such as text/plain).

## Fix

Send application/x-www-form-urlencoded, multipart/form-data, or application/json (application/json for JSON API body schemas).

## Related

- [Guide](../forms.md)
- [All error codes](./index.md)
