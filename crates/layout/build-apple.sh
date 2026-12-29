#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/welt-layout-target}"
XCFW_OUT="$REPO_ROOT/hosts/ios/Frameworks/WeltLayout.xcframework"
WASM_OUT="$SCRIPT_DIR/dist/welt_layout.wasm"

export CARGO_INCREMENTAL=0
export CARGO_TARGET_DIR="$TARGET_DIR"

cd "$SCRIPT_DIR"

cargo build -j 3 --release --target aarch64-apple-ios
cargo build -j 3 --release --target aarch64-apple-ios-sim
cargo build -j 3 --release --target aarch64-apple-darwin
RUSTUP_TOOLCHAIN=nightly cargo +nightly build -j 3 --release -Z build-std=std,panic_abort --target aarch64-apple-ios-macabi
cargo build -j 3 --release --target wasm32-unknown-unknown

mkdir -p "$(dirname "$WASM_OUT")"
cp "$TARGET_DIR/wasm32-unknown-unknown/release/welt_layout.wasm" "$WASM_OUT"

rm -rf "$XCFW_OUT"
mkdir -p "$(dirname "$XCFW_OUT")"
xcodebuild -create-xcframework \
  -library "$TARGET_DIR/aarch64-apple-ios/release/libwelt_layout.a" -headers "$SCRIPT_DIR/include" \
  -library "$TARGET_DIR/aarch64-apple-ios-sim/release/libwelt_layout.a" -headers "$SCRIPT_DIR/include" \
  -library "$TARGET_DIR/aarch64-apple-ios-macabi/release/libwelt_layout.a" -headers "$SCRIPT_DIR/include" \
  -library "$TARGET_DIR/aarch64-apple-darwin/release/libwelt_layout.a" -headers "$SCRIPT_DIR/include" \
  -output "$XCFW_OUT"

echo "Built $XCFW_OUT and $WASM_OUT"
