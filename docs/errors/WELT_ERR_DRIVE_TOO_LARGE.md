# WELT_ERR_DRIVE_TOO_LARGE

Drive socket request exceeded size limit.

- **Severity**: `error`
- **Phase**: `drive`

## Reason

A single JSON message sent over the drive UNIX socket exceeded the maximum allowed byte length.

## Fix

Send concise command payloads instead of large inline data blobs over the control socket.

## Related

- [Guide](../drive-and-mcp.md)
- [All error codes](./index.md)
