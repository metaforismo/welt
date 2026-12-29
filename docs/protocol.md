# Welt Commit Protocol (v1)

The commit protocol carries an entire React commit from the JavaScript thread to the native host (or simulator) in a single immutable binary buffer (`ArrayBuffer` / `Uint8Array`). The host validates the entire buffer against a staging overlay before touching any live view. If any invariant fails, the commit is refused atomically with a structured error (`code`, `rowIndex`, `reason`) and zero mutations take effect.

All multi-byte integers and IEEE-754 floats are **little-endian**.

---

## 1. Buffer Layout

```
+----------------------------------------------+ offset 0
| Header (32 bytes, 8 x uint32)                |
+----------------------------------------------+ offset 32
| Rows (rowCount x 32 bytes, 8 x uint32 each)  |
+----------------------------------------------+ offset payloadOffset = 32 + rowCount * 32
| Payload Area (payloadLength bytes)           |
+----------------------------------------------+ offset buffer.byteLength
```

Because `Header` is 32 bytes and every row is 32 bytes, `payloadOffset` is always 32-byte (and 8-byte) aligned.

### Header (32 bytes)

| Byte Offset | Field | Type | Constraints |
| --- | --- | --- | --- |
| `0..4` | `magic` | `uint32` | Must equal `0x574C5443` (`"WLTC"`). |
| `4..8` | `version` | `uint32` | Must equal `1`. |
| `8..12` | `commitSeq` | `uint32` | Must be `>= 1`. Must be strictly greater than `lastCommitSeq` unless `FLAG_RESET` is set. |
| `12..16` | `flags` | `uint32` | Bit `0` = `FLAG_RESET` (clears live tree and styles before applying rows). Bits `1..31` must be `0`. |
| `16..20` | `rowCount` | `uint32` | `0 <= rowCount <= 65536`. |
| `20..24` | `rowStride` | `uint32` | Must equal `32`. |
| `24..28` | `payloadOffset` | `uint32` | Must equal `32 + rowCount * 32`. |
| `28..32` | `payloadLength` | `uint32` | `0 <= payloadLength <= 16777216` (16 MiB). `payloadOffset + payloadLength` must equal `buffer.byteLength`. |

---

## 2. Generational Handles

Every node is identified by `(slot: uint32, gen: uint32)`:

- **Root handle**: `(slot = 0, gen = 0)`. Always alive; cannot be created, removed, moved, or given text.
- **Allocated handles**: `slot` in `1 .. 1_048_576` (`MAX_SLOTS`), `gen` in `1 .. 2_097_151` (`0x001F_FFFF`, 21-bit generation).
- Packing into a 53-bit IEEE-754 safe JS integer: `handle = gen * 4294967296 + slot` (max `0x001F_FFFF_FFFF_FFFF == Number.MAX_SAFE_INTEGER`).
- When a node is destroyed (`REMOVE` with `REMOVE_DESTROY`), its slot records `lastRetiredGen[slot] = gen`. Any subsequent `CREATE` on that slot must have `newGen > lastRetiredGen[slot]`. When `lastRetiredGen[slot] == 0x001F_FFFF`, the slot is permanently retired.
- Late events or commits referencing an older `(slot, gen)` fail with `STALE_HANDLE` and never touch a recycled view.

---

## 3. Fixed-Width Rows (32 bytes = 8 x `uint32`)

| Word | Byte Offset | Field | Meaning |
| --- | --- | --- | --- |
| 0 | `0..4` | `opcode` | Operation code (`1..8`). |
| 1 | `4..8` | `targetSlot` | Target node slot (or `0` for style table definition). |
| 2 | `8..12` | `targetGen` | Target node generation (or `0` for root/style table definition). |
| 3 | `12..16` | `argA` | Opcode-specific argument A. |
| 4 | `16..20` | `argB` | Opcode-specific argument B. |
| 5 | `20..24` | `argC` | Opcode-specific argument C. |
| 6 | `24..28` | `payloadOff` | Offset within Payload Area. Must be `0` when `payloadLen == 0`. |
| 7 | `28..32` | `payloadLen` | Byte length within Payload Area. `payloadOff + payloadLen <= payloadLength`. |

### Opcodes

| Opcode | Name | Target | `argA` | `argB` | `argC` | Payload |
| --- | --- | --- | --- | --- | --- | --- |
| `1` | `CREATE` | New `(slot, gen)` | `elementKind` (`1..20`) | `styleId` (`0` = none, `1..65535` = existing style table entry) | `0` | Optional binary prop stream (`0` bytes allowed). |
| `2` | `UPDATE_PROPS` | Live `(slot, gen)` | `0` (binary prop stream) | `styleIdAction` (`0` = unchanged, `0xFFFFFFFF` = clear, `1..65535` = bind) | `0` | Optional binary prop stream (`0` bytes allowed). |
| `3` | `INSERT` | Detached live child `(slot, gen)` | `parentSlot` | `parentGen` | `index` (`0xFFFFFFFF` = append, else `<= parent.children.length`) | Empty (`0`). |
| `4` | `REMOVE` | Live non-root `(slot, gen)` | `flags` (`bit 0` = `REMOVE_DESTROY`; `0` = detach only) | `0` | `0` | Empty (`0`). |
| `5` | `MOVE` | Live non-root `(slot, gen)` | `parentSlot` | `parentGen` | `newIndex` (`0xFFFFFFFF` = append) | Empty (`0`). |
| `6` | `TEXT` | Live non-root `(slot, gen)` | `flags` (`bit 0` = `TEXT_SELECTABLE`) | `0` | `0` | Valid UTF-8 text bytes. |
| `7` | `STYLE_TABLE` | `(0, 0)` for table entry, or live non-root `(slot, gen)` for inline style | Table mode: `styleId` (`1..65535`). Node mode: `baseStyleId` (`0` = keep, `0xFFFFFFFF` = clear, `1..65535` = set). | Table mode: `0`. Node mode: `0` = replace inline, `1` = patch inline. | `0` | `N x 8`-byte binary style records (`payloadLen % 8 == 0`). |
| `8` | `EVENT_REG` | Live non-root `(slot, gen)` | `eventMaskLo` (bits `0..14`) | `eventMaskHi` (`0` in v1) | `0` | Empty (`0`). |

---

## 4. Element Kinds and HTML Mapping Table

### Element Kinds

| ID | Element | iOS UIKit Control |
| --- | --- | --- |
| `1` | `View` | `UIView` (`WeltContainerView`) |
| `2` | `Text` | `UILabel` / selectable `UITextView` (`WeltTextView`) |
| `3` | `Image` | `UIImageView` |
| `4` | `Scroll` | `UIScrollView` |
| `5` | `List` | `UICollectionView` (cell recycling) |
| `6` | `TextField` | `UITextField` |
| `7` | `TextArea` | `UITextView` (editable) |
| `8` | `Pressable` | `WeltPressableView` (`UIView` + tap/long-press recognizers) |
| `9` | `Switch` | `UISwitch` |
| `10` | `Slider` | `UISlider` |
| `11` | `Button` | `UIButton` |
| `12` | `Picker` | `UISegmentedControl` / `UIButton` with `UIMenu` / `UIPickerView` |
| `13` | `DatePicker` | `UIDatePicker` |
| `14` | `Alert` | `UIAlertController` |
| `15` | `Sheet` | Modal `UIViewController` with `UISheetPresentationController` |
| `16` | `NavStack` | `UINavigationController` |
| `17` | `NavScreen` | Screen `UIViewController` hosted inside `UINavigationController` |
| `18` | `TabBar` | `UITabBarController` |
| `19` | `TabItem` | Tab child `UIViewController` with `UITabBarItem` |
| `20` | `RawText` | Virtual text run inside `Text` (no standalone `UIView`) |

### HTML Name Mapping Table

| HTML Tag(s) | Welt Element | Default Behavior / Notes |
| --- | --- | --- |
| `div`, `section`, `main`, `article`, `header`, `footer`, `nav`, `aside`, `form`, `ul`, `ol`, `li`, `figure`, `figcaption` | `View` | Block/flex container; `nav`/`main`/`header`/`footer` set semantic accessibility traits/landmarks where applicable. |
| `p`, `span`, `label`, `small` | `Text` | Inline/block text run; nested `Text` merges into `NSAttributedString`. |
| `h1`..`h6` | `Text` | Sets heading accessibility trait and default heading font scale (`h1`: 28pt bold, `h2`: 24pt bold, `h3`: 20pt semibold, `h4`: 18pt semibold, `h5`: 16pt semibold, `h6`: 14pt semibold). |
| `strong`, `b` | `Text` | `fontWeight: "700"`. |
| `em`, `i` | `Text` | `fontStyle: "italic"`. |
| `code`, `pre` | `Text` | Monospaced font family (`fontFamily: "monospace"`). |
| `a` | `Text` / `Pressable` | Link accessibility trait; pressable when `href` or `onPress` is provided. |
| `img` | `Image` | Maps `src` -> `source`, `alt` -> `accessibilityLabel`. |
| `button` | `Button` | Maps `disabled`, `title`/text children, `onClick` -> `onPress`. |
| `input` | `TextField` / `Switch` / `Slider` / `DatePicker` | `type="checkbox"` -> `Switch`; `type="range"` -> `Slider`; `type="date"\|"time"\|"datetime-local"` -> `DatePicker`; `type="password"` -> secure `TextField`; other types -> `TextField`. |
| `textarea` | `TextArea` | Multiline `UITextView`. |
| `select` | `Picker` | Native picker / segmented / menu control. |
| `dialog` | `Sheet` | Modal sheet presentation (or `Alert` when `role="alertdialog"`). |

---

## 5. Binary Style Records (8 bytes each)

Each style record in `OP_STYLE_TABLE` is 8 bytes:

| Bytes | Field | Type |
| --- | --- | --- |
| `0..2` | `propId` | `uint16` |
| `2` | `tag` | `uint8` (`0`=Auto/None, `1`=Px `f32`, `2`=Percent `f32`, `3`=Enum `u32`, `4`=ColorRgba32 `u32`, `5`=Float `f32`, `6`=Int `i32`, `7`=SemanticColor `u32`) |
| `3` | `flags` | `uint8` (`0` in v1) |
| `4..8` | `value` | `uint32` / `int32` / `float32` (NaN and Infinity are rejected for float tags; must be `0` when `tag == 0`) |

Color RGBA32 packs `(r << 24) | (g << 16) | (b << 8) | a` as an unsigned 32-bit integer.

Semantic colors (`tag == 7`) resolve dynamically for Light and Dark Mode:
`1` = `label`, `2` = `secondaryLabel`, `3` = `tertiaryLabel`, `4` = `systemBackground`, `5` = `secondarySystemBackground`, `6` = `tertiarySystemBackground`, `7` = `separator`, `8` = `systemBlue`, `9` = `systemRed`, `10` = `systemGreen`, `11` = `systemOrange`, `12` = `systemGray`, `13` = `systemFill`, `14` = `secondarySystemFill`.

---

## 6. Binary Property Stream (`CREATE` / `UPDATE_PROPS`)

- Header: `entryCount: uint16` (`<= 256`), `reserved: uint16` (`0`).
- Each entry:
  - `keyLen: uint16` (`1..128`), `valTag: uint8`, `reserved: uint8` (`0`)
  - `key`: `keyLen` UTF-8 bytes
  - Value:
    - `0` (`Null`): 0 bytes (deletes prop)
    - `1` (`Bool`): 1 byte (`0` or `1`)
    - `2` (`Int32`): 4 bytes (`int32`)
    - `3` (`Float64`): 8 bytes (`float64`, NaN rejected)
    - `4` (`String`): `len: uint32` + `len` UTF-8 bytes
    - `5` (`StringArray`): `count: uint32` (`<= 10_000`) + `count` length-prefixed UTF-8 strings
    - `6` (`Json`): `len: uint32` + `len` UTF-8 bytes containing valid JSON
- Exact byte consumption is enforced (`cursor == payloadLen`).

---

## 7. Event Registration Bitmask (`OP_EVENT_REG`)

| Bit | Mask | Event Name |
| --- | --- | --- |
| 0 | `0x0001` | `press` |
| 1 | `0x0002` | `longPress` |
| 2 | `0x0004` | `change` |
| 3 | `0x0008` | `submit` |
| 4 | `0x0010` | `focus` |
| 5 | `0x0020` | `blur` |
| 6 | `0x0040` | `scroll` |
| 7 | `0x0080` | `layout` |
| 8 | `0x0100` | `refresh` |
| 9 | `0x0200` | `dismiss` |
| 10 | `0x0400` | `action` |
| 11 | `0x0800` | `navPop` |
| 12 | `0x1000` | `tabSelect` |
| 13 | `0x2000` | `itemPress` |
| 14 | `0x4000` | `endReached` |

---

## 8. Validation Rules & Refusal Codes

Every commit is validated in full before live state changes:

| Error Code | Condition |
| --- | --- |
| `BUFFER_TOO_SHORT` | `buffer.byteLength < 32`. |
| `BAD_MAGIC` | `magic != 0x574C5443`. |
| `UNSUPPORTED_VERSION` | `version != 1`. |
| `INVALID_FLAGS` | Unknown bits set in header or row flags. |
| `INVALID_HEADER` | `rowStride != 32`, `rowCount > 65536`, `payloadOffset != 32 + rowCount * 32`, `payloadLength > 16 MiB`, or size mismatch. |
| `NON_MONOTONIC_SEQ` | `commitSeq == 0` or (`!reset && commitSeq <= lastCommitSeq`). |
| `UNKNOWN_OPCODE` | `opcode` outside `1..8`. |
| `PAYLOAD_OUT_OF_BOUNDS` | `payloadOff + payloadLen > payloadLength` or (`payloadLen == 0 && payloadOff != 0`). |
| `INVALID_HANDLE` | Slot out of bounds (`> 1_048_576`), generation `0` or `> 0x1FFFFF`, or forbidden root mutation. |
| `STALE_HANDLE` | Target or parent handle is dead, retired, or has mismatched generation. |
| `SLOT_ALREADY_ALIVE` | `CREATE` targets an already live slot. |
| `NON_MONOTONIC_GEN` | `CREATE` generation is not greater than `lastRetiredGen[slot]`. |
| `UNKNOWN_ELEMENT_KIND` | `CREATE` `argA` outside `1..20`. |
| `UNKNOWN_STYLE_ID` | Reference to a `styleId` not defined in live or staged style table. |
| `ALREADY_ATTACHED` | `INSERT` targets a child that already has a parent. |
| `CYCLE_DETECTED` | `INSERT` or `MOVE` would make a node an ancestor of itself. |
| `INDEX_OUT_OF_BOUNDS` | `INSERT` or `MOVE` index exceeds child count. |
| `INVALID_UTF8` | `TEXT` or binary prop string/key contains invalid UTF-8 bytes. |
| `INVALID_STYLE_RECORD` | Style payload length not a multiple of 8, unknown `propId`/`tag`, non-zero flags, or NaN/Infinity float. |
| `INVALID_PROP_PAYLOAD` | Malformed binary prop stream, trailing bytes, unknown value tag, invalid bool, NaN float, or invalid JSON payload. |
| `INVALID_EVENT_MASK` | Reserved bits set in `eventMaskLo` or non-zero `eventMaskHi`. |
