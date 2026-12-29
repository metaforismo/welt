# WELT_ERR_DATA_CONFLICT

Primary key conflict on insert.

- **Severity**: `error`
- **Phase**: `data`

## Reason

insert() attempted to create a row whose primary key already exists in the table.

## Fix

Use update() to modify an existing row, or generate a distinct primary key before inserting.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
