# WELT_ERR_DRIVE_SOCKET

UNIX socket path exceeds OS limit.

- **Severity**: `error`
- **Phase**: `drive`

## Reason

The resolved local socket path for welt drive exceeded the 98-byte safe limit for UNIX domain sockets (macOS sun_path is 104 bytes).

## Fix

Pass a shorter --socket path (for example under /tmp) or start the session from a shorter working directory.

## Related

- [Guide](../drive-and-mcp.md)
- [All error codes](./index.md)
