# WELT_ERR_DATA_MIGRATION

Invalid migration definition.

- **Severity**: `error`
- **Phase**: `data`

## Reason

A migration had a non-positive or non-integer version number, or two migrations shared the same version number.

## Fix

Assign strictly increasing positive integer versions (1, 2, 3, ...) to each migration.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
