# WELT_ERR_TEST_WASM

Phone layout WASM binary not found.

- **Severity**: `error`
- **Phase**: `test`

## Reason

The phone simulator driver could not locate crates/layout/dist/welt_layout.wasm or the path in WELT_LAYOUT_WASM.

## Fix

Build crates/layout for wasm32-unknown-unknown or set WELT_LAYOUT_WASM to the compiled welt_layout.wasm file.

## Related

- [Guide](../phone.md)
- [All error codes](./index.md)
