# Contributing to Welt

Thank you for helping improve Welt. Keep changes small, plain, and tested.

## Set up

Requirements: Node.js 20.19 or newer. Optional: Rust with the `wasm32-unknown-unknown` target for the layout engine, a Chromium browser for end-to-end tests, and macOS with Xcode for iOS builds.

```sh
git clone https://github.com/metaforismo/welt
cd welt
npm ci
npm run build
```

To build the layout WebAssembly module used by the phone simulator tests:

```sh
npm run build:layout
```

## Run tests

```sh
npm run typecheck
npm run test:web
npm run test:web:browser
npm run test:phone
npm run test:shop
npm run test:agents
```

Tests that require `welt_layout.wasm`, Chrome, or Xcode skip with the command to run when that tool is missing. A skipped test is not counted as passed.

For the Rust layout crate and the Swift iOS package:

```sh
cargo test --manifest-path crates/layout/Cargo.toml
swift test --package-path hosts/ios
```

## Style and rules

- TypeScript is strict: no `any`, no `as unknown as`, no `@ts-ignore`.
- No new runtime dependencies without prior agreement. React 19 and Vite 8 are the only peers.
- Write a failing test before fixing a bug or adding behavior.
- Every new error code must be registered in `packages/welt/src/errors.ts` and documented in `docs/errors/`.
- Keep documentation, errors, and commit messages in plain English sentence case.

## Review process

Open a pull request describing the change, why it is needed, and the checks you ran. CI runs build, typecheck, web tests, browser tests, Rust layout tests, and docs tests on Linux, and runs simulator-free Swift tests on macOS when native files change. A maintainer reviews the diff and merges after all relevant checks pass.
