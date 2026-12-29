export const PROTOCOL_MAGIC = 0x574c5443; // "WLTC"
export const PROTOCOL_VERSION = 1;
export const HEADER_SIZE = 32;
export const ROW_STRIDE = 32;
export const STYLE_RECORD_SIZE = 8;

export const MAX_ROWS = 65_536;
export const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
export const MAX_SLOTS = 1_048_576;
export const MAX_GEN = 0x001f_ffff; // 21-bit generation -> fits in 53-bit JS safe int
export const MAX_STYLE_ID = 65_535;
export const MAX_PROP_ENTRIES = 256;
export const MAX_STRING_ARRAY_ITEMS = 10_000;

export const INDEX_APPEND = 0xffff_ffff;
export const STYLE_ID_CLEAR = 0xffff_ffff;

export const FLAG_RESET = 1 << 0;
export const VALID_HEADER_FLAGS = FLAG_RESET;

export const REMOVE_FLAG_DESTROY = 1 << 0;
export const VALID_REMOVE_FLAGS = REMOVE_FLAG_DESTROY;

export const TEXT_FLAG_SELECTABLE = 1 << 0;
export const VALID_TEXT_FLAGS = TEXT_FLAG_SELECTABLE;

export const Opcode = {
  CREATE: 1,
  UPDATE_PROPS: 2,
  INSERT: 3,
  REMOVE: 4,
  MOVE: 5,
  TEXT: 6,
  STYLE_TABLE: 7,
  EVENT_REG: 8,
} as const;

export type OpcodeValue = (typeof Opcode)[keyof typeof Opcode];

export const ElementKind = {
  View: 1,
  Text: 2,
  Image: 3,
  Scroll: 4,
  List: 5,
  TextField: 6,
  TextArea: 7,
  Pressable: 8,
  Switch: 9,
  Slider: 10,
  Button: 11,
  Picker: 12,
  DatePicker: 13,
  Alert: 14,
  Sheet: 15,
  NavStack: 16,
  NavScreen: 17,
  TabBar: 18,
  TabItem: 19,
  RawText: 20,
  SwiftView: 21,
  Canvas: 22,
  WebView: 23,
  Map: 24,
  Video: 25,
  SegmentedControl: 26,
  Stepper: 27,
  Menu: 28,
  ContextMenu: 29,
  Toolbar: 30,
  SearchField: 31,
  ProgressView: 32,
  ColorPicker: 33,
  ShareLink: 34,
  Gauge: 35,
  Icon: 36,
} as const;

export type ElementKindValue = (typeof ElementKind)[keyof typeof ElementKind];

export const ELEMENT_KIND_MIN = 1;
export const ELEMENT_KIND_MAX = 36;

export const EventBit = {
  press: 1 << 0,
  longPress: 1 << 1,
  change: 1 << 2,
  submit: 1 << 3,
  focus: 1 << 4,
  blur: 1 << 5,
  scroll: 1 << 6,
  layout: 1 << 7,
  refresh: 1 << 8,
  dismiss: 1 << 9,
  action: 1 << 10,
  navPop: 1 << 11,
  tabSelect: 1 << 12,
  itemPress: 1 << 13,
  endReached: 1 << 14,
  pan: 1 << 15,
  pinch: 1 << 16,
  rotate: 1 << 17,
  hover: 1 << 18,
  drag: 1 << 19,
  drop: 1 << 20,
  swiftEvent: 1 << 21,
  load: 1 << 22,
  error: 1 << 23,
  message: 1 << 24,
  cancel: 1 << 25,
  pressIn: 1 << 26,
  pressCancel: 1 << 27,
} as const;

export const VALID_EVENT_MASK_LO = 0x0fff_ffff;

export const StyleValueTag = {
  Auto: 0,
  Px: 1,
  Percent: 2,
  Enum: 3,
  ColorRgba32: 4,
  Float: 5,
  Int: 6,
  SemanticColor: 7,
} as const;

export type StyleValueTagValue = (typeof StyleValueTag)[keyof typeof StyleValueTag];

export const StylePropId = {
  display: 1,
  position: 2,
  flexDirection: 3,
  flexWrap: 4,
  justifyContent: 5,
  alignItems: 6,
  alignSelf: 7,
  alignContent: 8,
  flexGrow: 9,
  flexShrink: 10,
  flexBasis: 11,
  width: 12,
  height: 13,
  minWidth: 14,
  minHeight: 15,
  maxWidth: 16,
  maxHeight: 17,
  aspectRatio: 18,
  marginTop: 19,
  marginRight: 20,
  marginBottom: 21,
  marginLeft: 22,
  paddingTop: 23,
  paddingRight: 24,
  paddingBottom: 25,
  paddingLeft: 26,
  borderTopWidth: 27,
  borderRightWidth: 28,
  borderBottomWidth: 29,
  borderLeftWidth: 30,
  top: 31,
  right: 32,
  bottom: 33,
  left: 34,
  rowGap: 35,
  columnGap: 36,
  overflow: 37,
  direction: 38,
  boxSizing: 39,
  order: 40,
  zIndex: 41,
  backgroundColor: 42,
  color: 43,
  borderColor: 44,
  borderRadius: 45,
  borderTopLeftRadius: 46,
  borderTopRightRadius: 47,
  borderBottomRightRadius: 48,
  borderBottomLeftRadius: 49,
  opacity: 50,
  fontSize: 51,
  fontWeight: 52,
  fontStyle: 53,
  fontFamily: 54,
  lineHeight: 55,
  letterSpacing: 56,
  textAlign: 57,
  textDecoration: 58,
  shadowColor: 59,
  shadowOpacity: 60,
  shadowRadius: 61,
  shadowOffsetX: 62,
  shadowOffsetY: 63,
  tintColor: 64,
  scaleX: 65,
  scaleY: 66,
  translateX: 67,
  translateY: 68,
  rotateDeg: 69,
} as const;

export type StylePropIdValue = (typeof StylePropId)[keyof typeof StylePropId];
export const STYLE_PROP_ID_MAX = 69;

export const SemanticColor = {
  label: 1,
  secondaryLabel: 2,
  tertiaryLabel: 3,
  systemBackground: 4,
  secondarySystemBackground: 5,
  tertiarySystemBackground: 6,
  separator: 7,
  systemBlue: 8,
  systemRed: 9,
  systemGreen: 10,
  systemOrange: 11,
  systemGray: 12,
  systemFill: 13,
  secondarySystemFill: 14,
} as const;

export const PropValueTag = {
  Null: 0,
  Bool: 1,
  Int32: 2,
  Float64: 3,
  String: 4,
  StringArray: 5,
  Json: 6,
} as const;

export type ProtocolErrorCode =
  | "BUFFER_TOO_SHORT"
  | "BAD_MAGIC"
  | "UNSUPPORTED_VERSION"
  | "INVALID_FLAGS"
  | "INVALID_HEADER"
  | "NON_MONOTONIC_SEQ"
  | "UNKNOWN_OPCODE"
  | "PAYLOAD_OUT_OF_BOUNDS"
  | "INVALID_HANDLE"
  | "STALE_HANDLE"
  | "SLOT_ALREADY_ALIVE"
  | "NON_MONOTONIC_GEN"
  | "UNKNOWN_ELEMENT_KIND"
  | "UNKNOWN_STYLE_ID"
  | "ALREADY_ATTACHED"
  | "CYCLE_DETECTED"
  | "INDEX_OUT_OF_BOUNDS"
  | "INVALID_UTF8"
  | "INVALID_STYLE_RECORD"
  | "INVALID_PROP_PAYLOAD"
  | "INVALID_EVENT_MASK";

export interface ProtocolError {
  readonly code: ProtocolErrorCode;
  readonly rowIndex: number; // -1 for header-level errors
  readonly reason: string;
}

export interface HtmlElementMapping {
  readonly htmlTag: string;
  readonly kind: ElementKindValue;
  readonly defaultRole?: string;
  readonly defaultStyle?: Record<string, number | string>;
  readonly note: string;
}

export const HTML_ELEMENT_MAP: Readonly<Record<string, HtmlElementMapping>> = {
  div: { htmlTag: "div", kind: ElementKind.View, note: "Block/flex container view" },
  section: { htmlTag: "section", kind: ElementKind.View, note: "Semantic container view" },
  main: { htmlTag: "main", kind: ElementKind.View, defaultRole: "main", note: "Primary content container" },
  article: { htmlTag: "article", kind: ElementKind.View, note: "Article container" },
  header: { htmlTag: "header", kind: ElementKind.View, defaultRole: "banner", note: "Header container" },
  footer: { htmlTag: "footer", kind: ElementKind.View, defaultRole: "contentinfo", note: "Footer container" },
  nav: { htmlTag: "nav", kind: ElementKind.View, defaultRole: "navigation", note: "Navigation container" },
  aside: { htmlTag: "aside", kind: ElementKind.View, note: "Complementary container" },
  form: { htmlTag: "form", kind: ElementKind.View, note: "Form container" },
  ul: { htmlTag: "ul", kind: ElementKind.View, defaultRole: "list", note: "Unordered list container" },
  ol: { htmlTag: "ol", kind: ElementKind.View, defaultRole: "list", note: "Ordered list container" },
  li: { htmlTag: "li", kind: ElementKind.View, note: "List item container" },
  figure: { htmlTag: "figure", kind: ElementKind.View, note: "Figure container" },
  figcaption: { htmlTag: "figcaption", kind: ElementKind.Text, note: "Figure caption text" },
  p: { htmlTag: "p", kind: ElementKind.Text, note: "Paragraph text" },
  span: { htmlTag: "span", kind: ElementKind.Text, note: "Inline text span" },
  label: { htmlTag: "label", kind: ElementKind.Text, note: "Label text" },
  small: { htmlTag: "small", kind: ElementKind.Text, defaultStyle: { fontSize: 13 }, note: "Small text" },
  h1: { htmlTag: "h1", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 28, fontWeight: 700 }, note: "Heading level 1" },
  h2: { htmlTag: "h2", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 24, fontWeight: 700 }, note: "Heading level 2" },
  h3: { htmlTag: "h3", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 20, fontWeight: 600 }, note: "Heading level 3" },
  h4: { htmlTag: "h4", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 18, fontWeight: 600 }, note: "Heading level 4" },
  h5: { htmlTag: "h5", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 16, fontWeight: 600 }, note: "Heading level 5" },
  h6: { htmlTag: "h6", kind: ElementKind.Text, defaultRole: "header", defaultStyle: { fontSize: 14, fontWeight: 600 }, note: "Heading level 6" },
  strong: { htmlTag: "strong", kind: ElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Strong bold text" },
  b: { htmlTag: "b", kind: ElementKind.Text, defaultStyle: { fontWeight: 700 }, note: "Bold text" },
  em: { htmlTag: "em", kind: ElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Emphasized italic text" },
  i: { htmlTag: "i", kind: ElementKind.Text, defaultStyle: { fontStyle: "italic" }, note: "Italic text" },
  code: { htmlTag: "code", kind: ElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Monospaced inline code" },
  pre: { htmlTag: "pre", kind: ElementKind.Text, defaultStyle: { fontFamily: "monospace" }, note: "Monospaced preformatted text" },
  a: { htmlTag: "a", kind: ElementKind.Text, defaultRole: "link", note: "Hyperlink text" },
  img: { htmlTag: "img", kind: ElementKind.Image, defaultRole: "image", note: "Native UIImageView" },
  button: { htmlTag: "button", kind: ElementKind.Button, defaultRole: "button", note: "Native UIButton" },
  input: { htmlTag: "input", kind: ElementKind.TextField, note: "Maps by type attribute: checkbox->Switch, range->Slider, date/time->DatePicker, else TextField" },
  textarea: { htmlTag: "textarea", kind: ElementKind.TextArea, note: "Multiline UITextView" },
  select: { htmlTag: "select", kind: ElementKind.Picker, note: "Native Picker control" },
  dialog: { htmlTag: "dialog", kind: ElementKind.Sheet, note: "Modal Sheet (or Alert for role=alertdialog)" },
};
