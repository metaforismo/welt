# WELT_ERR_TEST_CONFIG

Incomplete test driver configuration.

- **Severity**: `error`
- **Phase**: `test`

## Reason

createWebTest, createPhoneTest, createWeltTest, or welt test --target phone was called without the required url/root/handler or configurePhoneTest({ render }) hook.

## Fix

Pass url, root, or handler for web tests, or call configurePhoneTest({ render }) in the test file before running with --target phone.

## Related

- [Guide](../testing.md)
- [All error codes](./index.md)
