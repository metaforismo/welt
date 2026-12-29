# WELT_ERR_DATA_SCHEMA

Invalid welt/data table or schema definition.

- **Severity**: `error`
- **Phase**: `data`

## Reason

A table, column, or index name contained unsafe SQL characters, lacked a primary key, defined multiple primary keys, referenced an unknown column, or mismatched its schema key.

## Fix

Use alphanumeric/underscore identifiers starting with a letter or underscore, mark exactly one .primaryKey() column per table, and match schema keys to table names.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
