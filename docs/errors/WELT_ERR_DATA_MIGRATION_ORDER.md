# WELT_ERR_DATA_MIGRATION_ORDER

Out-of-order migration version.

- **Severity**: `error`
- **Phase**: `data`

## Reason

An unapplied migration has a version number lower than the highest migration version already recorded in the database.

## Fix

Give every new migration a version strictly greater than all previously applied versions.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
