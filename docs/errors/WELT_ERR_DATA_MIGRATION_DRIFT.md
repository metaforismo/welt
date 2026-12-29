# WELT_ERR_DATA_MIGRATION_DRIFT

Applied migration changed after execution.

- **Severity**: `error`
- **Phase**: `data`

## Reason

A migration already recorded in _welt_migrations produced a different checksum than when it was first applied.

## Fix

Never edit an already-applied migration; append a new migration with the next higher version number instead.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
