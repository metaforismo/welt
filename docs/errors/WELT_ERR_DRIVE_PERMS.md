# WELT_ERR_DRIVE_PERMS

Could not set 0600 permissions on drive socket.

- **Severity**: `error`
- **Phase**: `drive`

## Reason

welt drive requires local UNIX domain sockets to be owner-only (mode 0600), and chmod failed.

## Fix

Place the socket in a local POSIX filesystem directory owned by your user account.

## Related

- [Guide](../drive-and-mcp.md)
- [All error codes](./index.md)
