# WELT_ERR_DATA_VALIDATION

Row data failed schema validation.

- **Severity**: `error`
- **Phase**: `data`

## Reason

An insert or update missed a required column, passed null to a non-nullable column, supplied the wrong primitive type, named an unknown column, or used a forbidden prototype key.

## Fix

Pass values matching the table column types defined with defineTable() and omit prototype keys.

## Related

- [Guide](../storage-and-sync.md)
- [All error codes](./index.md)
