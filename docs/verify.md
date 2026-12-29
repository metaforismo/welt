# Visual and accessibility verification

`welt verify` opens every route in a real Chromium browser over CDP across nine profiles and checks eight layout, accessibility, contrast, layout-shift, and runtime rules. Each finding includes a stable error code, the route, the failing profiles, the element, the attributed source file and line, and a concrete fix.

## Profiles checked

| Profile | Viewport / condition | What it tests |
| --- | --- | --- |
| `desktop-light` | `1280x800`, light color scheme | Layout, accessibility, contrast, broken media, runtime errors |
| `desktop-dark` | `1280x800`, dark color scheme | Contrast and dark-mode styling |
| `tablet-light` | `768x1024`, light color scheme | Mid-width responsive layout |
| `phone-light` | `390x844`, light color scheme | Mobile overflow, overlap, and contrast |
| `phone-dark` | `390x844`, dark color scheme | Mobile dark-mode contrast |
| `text-200` | `1280x800`, `200%` root font size | Text reflow without cutoff or overlap |
| `rtl` | `1280x800`, `dir="rtl"` | Right-to-left layout integrity |
| `slow-network` | `1280x800`, throttled Slow 3G | Cumulative layout shift (CLS) and slow asset failures |
| `js-off` | `1280x800`, JavaScript disabled | Server-rendered progressive enhancement and broken media |

## Rules and stable codes

| Rule | Code | What fails |
| --- | --- | --- |
| `cutoff` | [`WELT_ERR_VERIFY_CUTOFF`](./errors/WELT_ERR_VERIFY_CUTOFF.md) | Horizontal page overflow or clipped text that does not intentionally truncate with ellipsis |
| `overlap` | [`WELT_ERR_VERIFY_OVERLAP`](./errors/WELT_ERR_VERIFY_OVERLAP.md) | Visible interactive controls intersecting on screen |
| `unnamed` | [`WELT_ERR_VERIFY_UNNAMED`](./errors/WELT_ERR_VERIFY_UNNAMED.md) | Interactive control without an accessible name or `<img>` without `alt` |
| `keyboard` | [`WELT_ERR_VERIFY_KEYBOARD`](./errors/WELT_ERR_VERIFY_KEYBOARD.md) | Clickable non-focusable element or focusable control whose focus outline is suppressed |
| `contrast` | [`WELT_ERR_VERIFY_CONTRAST`](./errors/WELT_ERR_VERIFY_CONTRAST.md) | Text contrast ratio below WCAG 2.1 AA (`4.5:1` normal text, `3.0:1` large text) |
| `shift` | [`WELT_ERR_VERIFY_SHIFT`](./errors/WELT_ERR_VERIFY_SHIFT.md) | Layout shift during load (`CLS > 0.1` or displacement `>= 40 px`) |
| `broken` | [`WELT_ERR_VERIFY_BROKEN`](./errors/WELT_ERR_VERIFY_BROKEN.md) | Broken images, failed resources, or blank page with JavaScript off |
| `error` | [`WELT_ERR_VERIFY_ERROR`](./errors/WELT_ERR_VERIFY_ERROR.md) | Uncaught page exceptions, console errors, or HTTP 5xx responses |

## CLI usage

```sh
welt verify
welt verify --routes /,/settings --profiles desktop-light,phone-dark --json
```

When `dist/manifest.json` exists, `welt verify` boots the production build automatically. Otherwise it starts a temporary dev server so `welt check && welt test && welt verify` works without a prior build step.

## Programmatic API

```ts welt-example:verify-rules
import { ALL_VERIFY_PROFILES, VERIFY_RULE_CODES } from "welt/verify";

if (ALL_VERIFY_PROFILES.length !== 9) {
  throw new Error(`Expected 9 verify profiles, got ${ALL_VERIFY_PROFILES.length}`);
}
if (VERIFY_RULE_CODES.contrast !== "WELT_ERR_VERIFY_CONTRAST") {
  throw new Error("Unexpected contrast error code");
}
if (VERIFY_RULE_CODES.shift !== "WELT_ERR_VERIFY_SHIFT") {
  throw new Error("Unexpected shift error code");
}
```
