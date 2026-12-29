import { createElement, type ReactNode } from "react";
import type {
  DragGestureEvent,
  DropGestureEvent,
  GestureLinkBinding,
  HoverGestureEvent,
  MotionTarget,
  MotionTransition,
  PanGestureEvent,
  PinchGestureEvent,
  RotateGestureEvent,
  ScrollLinkBinding,
} from "./motion.js";
import type { WeltStyleObject } from "./wire.js";

export interface CommonProps {
  style?: WeltStyleObject | readonly (WeltStyleObject | false | null | undefined)[];
  cwhtTableId?: number;
  themeId?: number;
  glassEffect?: "regular" | "clear" | "interactive" | "none";
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityValue?: string;
  accessibilityRole?: string;
  accessibilityHidden?: boolean;
  accessibilityActions?: readonly string[];
  enter?: MotionTarget;
  exit?: MotionTarget;
  motion?: MotionTarget;
  layoutTransition?: MotionTransition;
  sharedElementId?: string;
  scrollLink?: ScrollLinkBinding | readonly ScrollLinkBinding[];
  gestureLink?: GestureLinkBinding | readonly GestureLinkBinding[];
  draggable?: boolean;
  dragPayload?: string;
  droppable?: boolean;
  longPressMinDuration?: number;
  onLayout?: (e: { x: number; y: number; width: number; height: number }) => void;
  onAction?: (e: { name?: string; index?: number; title?: string }) => void;
  onLongPress?: (e: { state?: string; x?: number; y?: number }) => void;
  onPan?: (e: PanGestureEvent) => void;
  onPinch?: (e: PinchGestureEvent) => void;
  onRotate?: (e: RotateGestureEvent) => void;
  onHover?: (e: HoverGestureEvent) => void;
  onDrag?: (e: DragGestureEvent) => void;
  onDrop?: (e: DropGestureEvent) => void;
  children?: ReactNode;
}

export interface ViewProps extends CommonProps {}
export function View(props: ViewProps) {
  return createElement("welt-view", props);
}

export interface TextProps extends CommonProps {
  selectable?: boolean;
  numberOfLines?: number;
  onPress?: () => void;
}
export function Text(props: TextProps) {
  return createElement("welt-text", props);
}

export interface ImageProps extends CommonProps {
  source: string;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
}
export function Image(props: ImageProps) {
  return createElement("welt-image", props);
}

export interface ScrollProps extends CommonProps {
  horizontal?: boolean;
  showsIndicators?: boolean;
  paging?: boolean;
  refreshing?: boolean;
  onScroll?: (e: { x: number; y: number; contentWidth: number; contentHeight: number }) => void;
  onRefresh?: () => void;
}
export function Scroll(props: ScrollProps) {
  return createElement("welt-scroll", props);
}

export interface ListItemData {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly testID?: string;
}

export interface ListProps extends CommonProps {
  items: readonly ListItemData[];
  rowHeight?: number;
  onItemPress?: (e: { index: number; id: string }) => void;
  onScroll?: (e: { x: number; y: number; contentHeight: number }) => void;
  onEndReached?: (e: { count: number }) => void;
}
export function List(props: ListProps) {
  return createElement("welt-list", props);
}

export interface TextFieldProps extends CommonProps {
  value?: string;
  placeholder?: string;
  secure?: boolean;
  disabled?: boolean;
  keyboardType?: "default" | "email" | "number" | "decimal" | "url";
  returnKeyType?: "default" | "done" | "go" | "search" | "send" | "next";
  onChangeText?: (text: string) => void;
  onSubmitEditing?: (e: { value: string }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}
export function TextField(props: TextFieldProps) {
  return createElement("welt-textfield", props);
}

export interface TextAreaProps extends CommonProps {
  value?: string;
  placeholder?: string;
  disabled?: boolean;
  onChangeText?: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
}
export function TextArea(props: TextAreaProps) {
  return createElement("welt-textarea", props);
}

export interface PressableProps extends CommonProps {
  disabled?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}
export function Pressable(props: PressableProps) {
  return createElement("welt-pressable", props);
}

export interface SwitchProps extends CommonProps {
  value: boolean;
  disabled?: boolean;
  onValueChange?: (value: boolean) => void;
}
export function Switch(props: SwitchProps) {
  return createElement("welt-switch", props);
}

export interface SliderProps extends CommonProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onValueChange?: (value: number) => void;
}
export function Slider(props: SliderProps) {
  return createElement("welt-slider", props);
}

export interface ButtonProps extends CommonProps {
  title?: string;
  variant?: "filled" | "tinted" | "plain" | "gray" | "primary" | "secondary" | "glass" | "prominentGlass";
  role?: "default" | "cancel" | "destructive";
  icon?: string;
  disabled?: boolean;
  onPress?: () => void;
}
export function Button(props: ButtonProps) {
  return createElement("welt-button", props);
}

export interface PickerProps extends CommonProps {
  /** Disable both menu and segmented pickers. */
  disabled?: boolean;
  options: readonly string[];
  selectedIndex: number;
  pickerStyle?: "segmented" | "menu";
  onValueChange?: (value: string) => void;
  onChange?: (e: { index: number; value: string }) => void;
}
export function Picker(props: PickerProps) {
  return createElement("welt-picker", props);
}

export interface DatePickerProps extends CommonProps {
  /** Milliseconds since the epoch, or null for an empty picker. */
  value: number | null;
  /** Earliest allowed timestamp in milliseconds. */
  min?: number;
  /** Latest allowed timestamp in milliseconds. */
  max?: number;
  /** Prevent changes to the date. */
  disabled?: boolean;
  mode?: "date" | "time" | "dateAndTime";
  pickerStyle?: "compact" | "inline" | "wheels";
  onValueChange?: (timestamp: number) => void;
}
export function DatePicker(props: DatePickerProps) {
  return createElement("welt-datepicker", props);
}

export interface AlertAction {
  readonly title: string;
  readonly style?: "default" | "cancel" | "destructive";
}

export interface AlertProps extends Omit<CommonProps, "onAction"> {
  open: boolean;
  title: string;
  message?: string;
  preferredStyle?: "alert" | "actionSheet";
  actions?: readonly AlertAction[];
  onAction?: (e: { index: number; title: string }) => void;
  onDismiss?: () => void;
}
export function Alert(props: AlertProps) {
  return createElement("welt-alert", props);
}

export interface SheetProps extends CommonProps {
  open: boolean;
  sheetKey?: string;
  detents?: readonly ("medium" | "large")[];
  grabber?: boolean;
  onDismiss?: () => void;
}
export function Sheet(props: SheetProps) {
  return createElement("welt-sheet", props);
}

// MARK: - Extended Native Elements (Canvas 2D, WebView, Map, Video, Controls, iOS 26 Liquid Glass)

export interface Canvas2DCommand {
  readonly op: string;
  readonly args?: readonly number[];
  readonly color?: string;
  readonly text?: string;
  readonly font?: string;
  readonly stops?: ReadonlyArray<{ readonly offset: number; readonly color: string }>;
}

export interface Canvas2DRecorder {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  rotate(angle: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  roundRect(x: number, y: number, width: number, height: number, radius: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  linearGradient(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    stops: ReadonlyArray<{ readonly offset: number; readonly color: string }>,
  ): void;
  toCommands(): readonly Canvas2DCommand[];
}

export function createCanvas2DRecorder(): Canvas2DRecorder {
  const cmds: Canvas2DCommand[] = [];
  let _fill = "#000000";
  let _stroke = "#000000";
  let _lw = 1;
  let _alpha = 1;
  let _font = "14px sans-serif";

  return {
    get fillStyle() { return _fill; },
    set fillStyle(v: string) { _fill = v; cmds.push({ op: "setFillStyle", color: v }); },
    get strokeStyle() { return _stroke; },
    set strokeStyle(v: string) { _stroke = v; cmds.push({ op: "setStrokeStyle", color: v }); },
    get lineWidth() { return _lw; },
    set lineWidth(v: number) { _lw = v; cmds.push({ op: "setLineWidth", args: [v] }); },
    get globalAlpha() { return _alpha; },
    set globalAlpha(v: number) { _alpha = v; cmds.push({ op: "setGlobalAlpha", args: [v] }); },
    get font() { return _font; },
    set font(v: string) { _font = v; cmds.push({ op: "setFont", font: v }); },
    save() { cmds.push({ op: "save" }); },
    restore() { cmds.push({ op: "restore" }); },
    translate(x, y) { cmds.push({ op: "translate", args: [x, y] }); },
    scale(x, y) { cmds.push({ op: "scale", args: [x, y] }); },
    rotate(angle) { cmds.push({ op: "rotate", args: [angle] }); },
    clearRect(x, y, width, height) { cmds.push({ op: "clearRect", args: [x, y, width, height] }); },
    fillRect(x, y, width, height) { cmds.push({ op: "fillRect", args: [x, y, width, height] }); },
    strokeRect(x, y, width, height) { cmds.push({ op: "strokeRect", args: [x, y, width, height] }); },
    roundRect(x, y, width, height, radius) { cmds.push({ op: "roundRect", args: [x, y, width, height, radius] }); },
    beginPath() { cmds.push({ op: "beginPath" }); },
    closePath() { cmds.push({ op: "closePath" }); },
    moveTo(x, y) { cmds.push({ op: "moveTo", args: [x, y] }); },
    lineTo(x, y) { cmds.push({ op: "lineTo", args: [x, y] }); },
    arc(x, y, radius, startAngle, endAngle) { cmds.push({ op: "arc", args: [x, y, radius, startAngle, endAngle] }); },
    quadraticCurveTo(cpx, cpy, x, y) { cmds.push({ op: "quadraticCurveTo", args: [cpx, cpy, x, y] }); },
    bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y) { cmds.push({ op: "bezierCurveTo", args: [cp1x, cp1y, cp2x, cp2y, x, y] }); },
    fill() { cmds.push({ op: "fill" }); },
    stroke() { cmds.push({ op: "stroke" }); },
    fillText(text, x, y) { cmds.push({ op: "fillText", text, args: [x, y] }); },
    linearGradient(x1, y1, x2, y2, stops) { cmds.push({ op: "linearGradient", args: [x1, y1, x2, y2], stops }); },
    toCommands() { return [...cmds]; },
  };
}

export interface CanvasProps extends CommonProps {
  readonly commands: readonly Canvas2DCommand[];
}
export function Canvas(props: CanvasProps) {
  return createElement("welt-canvas", props);
}

export interface WebViewProps extends CommonProps {
  readonly source: string | { readonly uri?: string; readonly html?: string; readonly baseUrl?: string };
  readonly injectedJavaScript?: string;
  readonly allowsBackForwardNavigationGestures?: boolean;
  readonly onLoad?: (e: { url: string; title: string }) => void;
  readonly onError?: (e: { message: string }) => void;
  readonly onMessage?: (e: { data: string }) => void;
}
export function WebView(props: WebViewProps) {
  return createElement("welt-webview", props);
}

export interface MapRegion {
  readonly latitude: number;
  readonly longitude: number;
  readonly latitudeDelta: number;
  readonly longitudeDelta: number;
}

export interface MapAnnotation {
  readonly id: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly title?: string;
  readonly subtitle?: string;
}

export interface MapProps extends CommonProps {
  readonly region?: MapRegion;
  readonly annotations?: readonly MapAnnotation[];
  readonly mapType?: "standard" | "satellite" | "hybrid";
  readonly showsUserLocation?: boolean;
  readonly zoomEnabled?: boolean;
  readonly scrollEnabled?: boolean;
  readonly onRegionChange?: (region: MapRegion) => void;
  readonly onAnnotationPress?: (e: { id: string; title: string }) => void;
}
export function Map(props: MapProps) {
  return createElement("welt-map", props);
}

export interface VideoProps extends CommonProps {
  readonly source: string;
  readonly paused?: boolean;
  readonly muted?: boolean;
  readonly loop?: boolean;
  readonly rate?: number;
  readonly resizeMode?: "contain" | "cover" | "stretch";
  readonly onLoad?: (e: { duration?: number }) => void;
  readonly onError?: (e: { message: string }) => void;
}
export function Video(props: VideoProps) {
  return createElement("welt-video", props);
}

export interface SegmentedControlProps extends CommonProps {
  readonly segments: readonly string[];
  readonly selectedIndex: number;
  readonly disabled?: boolean;
  readonly momentary?: boolean;
  readonly onChange?: (e: { index: number; value: string }) => void;
  readonly onValueChange?: (value: string) => void;
}
export function SegmentedControl(props: SegmentedControlProps) {
  return createElement("welt-segmentedcontrol", props);
}

export interface StepperProps extends CommonProps {
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly wraps?: boolean;
  readonly autorepeat?: boolean;
  readonly disabled?: boolean;
  readonly onValueChange?: (value: number) => void;
}
export function Stepper(props: StepperProps) {
  return createElement("welt-stepper", props);
}

export interface MenuItem {
  readonly id: string;
  readonly title: string;
  readonly icon?: string;
  readonly role?: "default" | "destructive";
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly children?: readonly MenuItem[];
}

export interface MenuProps extends Omit<CommonProps, "onAction"> {
  readonly title: string;
  readonly icon?: string;
  readonly variant?: "glass" | "prominentGlass" | "filled" | "tinted" | "gray" | "plain";
  readonly items: readonly MenuItem[];
  readonly disabled?: boolean;
  readonly onAction?: (e: { id: string; title: string; index: number }) => void;
}
export function Menu(props: MenuProps) {
  return createElement("welt-menu", props);
}

export interface ContextMenuProps extends Omit<CommonProps, "onAction"> {
  readonly title?: string;
  readonly items: readonly MenuItem[];
  readonly onAction?: (e: { id: string; title: string; index: number }) => void;
}
export function ContextMenu(props: ContextMenuProps) {
  return createElement("welt-contextmenu", props);
}

export interface ToolbarItem {
  readonly id: string;
  readonly title?: string;
  readonly icon?: string;
  readonly kind?: "button" | "flexibleSpace" | "fixedSpace";
  readonly style?: "plain" | "prominent" | "done";
  readonly disabled?: boolean;
  readonly width?: number;
}

export interface ToolbarProps extends Omit<CommonProps, "onAction"> {
  readonly items: readonly ToolbarItem[];
  readonly onAction?: (e: { id: string; title: string; index: number }) => void;
}
export function Toolbar(props: ToolbarProps) {
  return createElement("welt-toolbar", props);
}

export interface SearchFieldProps extends CommonProps {
  readonly value?: string;
  readonly placeholder?: string;
  readonly showsCancelButton?: boolean;
  readonly disabled?: boolean;
  readonly onChangeText?: (text: string) => void;
  readonly onSubmit?: (e: { value: string }) => void;
  readonly onCancel?: () => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
}
export function SearchField(props: SearchFieldProps) {
  return createElement("welt-searchfield", props);
}

export interface ProgressViewProps extends CommonProps {
  readonly value?: number;
  readonly total?: number;
  readonly indeterminate?: boolean;
}
export function ProgressView(props: ProgressViewProps) {
  return createElement("welt-progressview", props);
}

export interface ColorPickerProps extends CommonProps {
  readonly value: string;
  readonly title?: string;
  readonly supportsAlpha?: boolean;
  readonly disabled?: boolean;
  readonly onValueChange?: (hex: string) => void;
}
export function ColorPicker(props: ColorPickerProps) {
  return createElement("welt-colorpicker", props);
}

export interface ShareLinkProps extends Omit<CommonProps, "onAction"> {
  readonly title?: string;
  readonly icon?: string;
  readonly variant?: "glass" | "prominentGlass" | "filled" | "tinted" | "gray" | "plain";
  readonly url?: string;
  readonly text?: string;
  readonly subject?: string;
  readonly onAction?: (e: { completed: boolean; activityType?: string }) => void;
}
export function ShareLink(props: ShareLinkProps) {
  return createElement("welt-sharelink", props);
}

export interface GaugeProps extends CommonProps {
  readonly value: number;
  readonly min?: number;
  readonly max?: number;
  readonly label?: string;
  readonly currentValueLabel?: string;
  readonly minimumValueLabel?: string;
  readonly maximumValueLabel?: string;
  readonly gaugeStyle?:
    | "linearCapacity"
    | "accessoryLinear"
    | "accessoryLinearCapacity"
    | "accessoryCircular"
    | "accessoryCircularCapacity";
}
export function Gauge(props: GaugeProps) {
  return createElement("welt-gauge", props);
}
