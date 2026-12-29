# WELT_ERR_MISSING_PERMISSION

Missing iOS permission usage description or background task identifier.

- **Severity**: `error`
- **Phase**: `build/ios`

## Reason

The project imports a permission-requiring service from `welt/device` (such as `camera`, `photos`, `location`, `biometrics`, `contacts`, `calendar`, `motion`, `speech`, or `backgroundTasks`) without configuring the matching entry in `welt.config.ts`.

## Fix

Add the required key under `ios.permissions` (or `ios.backgroundTaskIdentifiers` for `backgroundTasks`) with a non-empty user-facing explanation in `welt.config.ts`.

## Related

- [Phone guide](../phone.md)
- [All error codes](./index.md)
