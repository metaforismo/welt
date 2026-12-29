# Phone apps and simulator (`welt/native`)

Welt builds a React 19 app for iOS using a custom React reconciler, a binary commit protocol (`@welt/protocol`), a clean-room Rust CSS Flexbox layout engine (`crates/layout`), and a Swift UIKit/SwiftUI host (`hosts/ios`).

The pages of `app/` do not run on the phone yet. A phone app has an entry file and screens of its own, and shares its router core, data and plain TypeScript with the website.

## Architecture

1. **Binary commit protocol** (`docs/protocol.md`, `@welt/protocol`): React tree mutations are encoded into one little-endian binary buffer per commit with 21-bit generational handles and validated atomically before applying to UIKit views.
2. **Rust Flexbox layout** (`crates/layout`): Compiled both as a native static library (`WeltLayout.xcframework`) for iOS and as WebAssembly (`welt_layout.wasm`) for the Node simulator driver.
3. **Native controls and navigation** (`welt/native`): Provides `View`, `Text`, `Image`, `Scroll`, `List` (recycled `UICollectionView`), `TextField`, `TextArea`, `Pressable`, `Switch`, `Slider`, `Button`, `Picker`, `DatePicker`, `Alert`, `Sheet`, and bidirectional `Stack` / `Tabs` / `SheetRoute` synced with `RouterStore`.
4. **Simulator without Xcode** (`welt/native/simulator`): Runs React 19 native trees through the binary commit protocol and Rust Flexbox WASM in Node.js so `welt test --target phone` runs on any machine without opening Xcode.

## Running on iOS Simulator

```sh
welt run ios
```

## Driving a phone tree in Node (`welt/native/simulator`)

```tsx welt-example:phone-simulator
import React, { useState } from "react";
import { createRouterStore } from "welt/router/core";
import { Button, Text, View } from "welt/native";
import { createPhoneTest } from "welt/test";

function CounterPhoneApp() {
  const [count, setCount] = useState(0);
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Text testID="heading">Counter</Text>
      <Text testID="count">Count: {count}</Text>
      <Button title="Increment" onPress={() => setCount((n) => n + 1)} />
    </View>
  );
}

const router = createRouterStore({ initialUrl: "/" });
const phone = await createPhoneTest({
  render: () => <CounterPhoneApp />,
  router,
});

try {
  await phone.screen.see("Count: 0");
  await phone.screen.tap("Increment");
  await phone.screen.see("Count: 1");
} finally {
  await phone.close();
}
```

## Native-only seams

- Phone tests run through the same `screen.open`, `tap`, `type`, `choose`, `see`, `gone`, `back`, `scroll`, and `picture` language as web tests (`welt test --target all`).
- Device capabilities (23 typed services with value refusals, permission checks, and a steerable fake) are available under `welt/device`.
- Local SQLite persistence on iPhone plugs into `welt/data` through the 5-method `SqliteDriver` interface described in [docs/seams.md](./seams.md).

## What a layout draws around its pages

These rules apply to siblings of Tabs, Slot, Outlet and Stack in a shared layout.

| Layout content | Phone placement |
| --- | --- |
| Links and buttons in a header or nav | The first three go on the trailing side of the navigation bar. More holds the rest. An Icon inside a link supplies its icon. |
| Text, strong or a picture alone in a header or nav | Omitted so the page title stands alone. |
| Other controls in a header or nav | Above the page. |
| Footer links and buttons | In a bottom toolbar without tabs. With tabs the footer stays in the page. |
| Other siblings | Before or after the page, in source order. |
| `data-phone="content"` or `data-phone="hidden"` | Keep the element in the page or omit it, respectively. |
| `_layout.native.tsx` | Draw the layout as written. |

Each screen mounts its own copy of a nested layout.
Put state shared by several screens in the root layout or above it.
Returning to a screen restores its own layout state.
