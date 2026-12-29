# WELT_ERR_DRIVE_ACTIVE

A drive session is already running.

- **Severity**: `error`
- **Phase**: `drive`

## Reason

welt drive start found an active drive daemon PID for this project and socket.

## Fix

Reuse the running session directly, or run welt drive stop before starting a new session.

## Related

- [Guide](../drive-and-mcp.md)
- [All error codes](./index.md)
