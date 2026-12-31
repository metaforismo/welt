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

A controlled dialog stays open when `onCancel` calls `preventDefault()`. Set `open` to false in `onClose` to dismiss it.

Pickers and menus size to their contents. An empty compact date or time field shows a prompt until you choose a value.

A view with `style={{ boxShadow: "1px 3px 8px #0003" }}` casts a rounded shadow on its background. Without a background the shadow follows the content. The phone draws the outer shadow with the largest blur, then the largest total offset. It ignores spread and inset shadows. Clipping hides the shadow.

Phone borders support physical and logical sides. All sides share the first color, and dotted or dashed lines appear solid.

A range such as `<div role="slider" aria-valuenow={3} aria-valuemin={1} aria-valuemax={5} />` reads as 50%. Set `aria-valuetext` to supply the spoken words.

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

Each screen chooses its title size and Back label. Only the top screen controls bar visibility.
Leading actions sit beside Back. Trailing actions follow page order, and disabled menu items stay visible.

Each screen mounts its own copy of a nested layout.
Put state shared by several screens in the root layout or above it.
Returning to a screen restores its own layout state.

## Packages with a version for the phone

A package that draws differently on the phone names that version in the `exports` of its `package.json`:

```json
{ "exports": { ".": { "welt-native": "./dist/phone.js", "default": "./dist/web.js" } } }
```

The phone bundle takes `welt-native` first. The website never sees it, so one import in your page works in both.

## Data and forms on the phone

Set `phone.server` in the Welt config to your server's HTTPS address.
Development builds also accept HTTP on loopback, private IPv4 addresses and local names ending in `.local`.
Use `phone.scheme` and `phone.domains` to configure incoming links.

When a page or one of its layouts exports a server loader, the phone requests their data together.
Each component reads its own value with `useLoaderData()`. A shared layout keeps its last value while the next page loads.
A streaming response can show the page before deferred values arrive. A text-only host waits for the full response.

Use `<Form method="post">` for an action or call `useSubmit()` with the action path and fields.
The phone sends text fields only. GET forms navigate with the fields in the search string.
Read `useNavigation().state` for submission progress and `useActionData()` for the result.
A failed submission keeps the fields in place. The error page's retry callback sends the form again.

Do not remove the Origin header in a proxy in front of Welt.
Welt uses it to reject cross-site forms even when the request includes the phone app header.

## Offline
Release builds include static pages with their data. If a refresh fails, the phone keeps showing the saved page and the last update time.
“Offline” means the server was unreachable. “Could not update” means it returned unusable data. Returning to the page retries either failure.
Call `useOffline()` in a page or layout to replace the message. On the web it reports browser connectivity without a save time.

```tsx
import { useOffline } from "welt";
export function Status() {
  const { offline, savedAt } = useOffline();
  return <small>{offline ? "Offline" : savedAt ? "Could not update" : ""}</small>;
}
```

The phone saves shareable answers up to 1 MB with a positive `max-age` or `export const phoneCache = true`. It skips session data and honors `Cache-Control: no-store`.
Raise `export const phoneData = 2` when older apps can no longer read the page or layout data. Set `phone.appStoreId` to show an Update button.

The phone plays `<video controls src={movieURL} />` with system controls and `<audio controls src={songURL} />` with a play button and elapsed time. The ref exposes `play()`, `pause()` and `currentTime`. Playback pauses in the background.

Use `const response = await fetch(url, { signal: AbortSignal.timeout(5000) })` to limit a request. Read chunks with `for await (const bytes of response.body) { console.log(bytes.length) }` or read the body once with `text()`, `json()`, `arrayBuffer()` or `blob()`. The phone accepts binary bodies and multipart forms. A server that sends page data in pieces uses `Content-Type: application/x-ndjson` and `X-Content-Type-Options: nosniff`.

VoiceOver finds headings by level and treats page headers, navigation, main content, sidebars, search and footers as landmarks. For example, `<nav aria-label="Collections"><h2>Albums</h2></nav>` names the landmark and keeps its heading reachable. An unlabeled navigation or main region adds no spoken label.

A disclosure such as `<details><summary style={{ transitionDuration: "200ms" }}>More</summary>Notes</details>` turns a system chevron as it opens. Reduce Motion removes the turn animation. Hosts without symbols omit the decoration.

Touching a local `<Link href="/items">Items</Link>` starts its data request. A tap within five seconds uses that request. Scrolling cancels it. Set `prefetch={false}` to wait for the tap.

Set `phone: { scheme: "shop", domains: ["shop.example"] }` in the project configuration. Both `shop://items/3` and `https://shop.example/items/3` select the item route. Universal links also require a signed app and the domain’s Apple association file.

The host reuses separate sessions for app data and page requests. For `const form = new FormData(); form.append("file", blob, "photo.jpg")`, a multipart body over 1 MB crosses the bridge in chunks of at most 256 KB before upload from a temporary file.
