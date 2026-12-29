# WELT_ERR_DATA_BROWSER

IndexedDB backend unavailable or uninitialized.

- **Severity**: `error`
- **Phase**: `data`

## Reason

createIndexedDbBackend() was called in an environment without global indexedDB, or queried before openDatabase() initialized it.

## Fix

Use openDatabase() in browser contexts where IndexedDB is enabled, or pass a SQLite driver in Node, Bun, or iOS.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
