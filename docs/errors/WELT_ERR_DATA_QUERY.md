# WELT_ERR_DATA_QUERY

Unknown column in query filter or sort.

- **Severity**: `error`
- **Phase**: `data`

## Reason

A where filter or orderBy clause referenced a column name not present on the target table.

## Fix

Filter and sort only by columns declared in defineTable().

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
