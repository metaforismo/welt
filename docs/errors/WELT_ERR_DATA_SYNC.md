# WELT_ERR_DATA_SYNC

Sync client requires sync-enabled database.

- **Severity**: `error`
- **Phase**: `data`

## Reason

createSyncClient() was called on a database opened without sync: true.

## Fix

Pass sync: true or sync: { clientId } to openDatabase() before creating a sync client.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
