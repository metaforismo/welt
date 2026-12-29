## Summary

Explain what changed and why.

## Checks run

Paste the commands you ran and their result (note any skipped checks and why).

- [ ] `npm run build`
- [ ] `npm run typecheck`
- [ ] `npm run test:web`
- [ ] `npm run test:web:browser` (if web or Chrome code changed)
- [ ] `npm run test:phone` (if protocol, layout, or native code changed)
- [ ] `cargo test --manifest-path crates/layout/Cargo.toml` (if `crates/` changed)
- [ ] `swift test --package-path hosts/ios` (if `hosts/` or `packages/protocol` changed)

## Checklist

- [ ] Tests cover the change and failed before the fix.
- [ ] No new runtime dependencies added.
- [ ] Any new error code is in `packages/welt/src/errors.ts` and `docs/errors/`.
