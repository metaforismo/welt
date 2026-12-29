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
  variant?: "filled" | "tinted" | "plain" | "gray" | "primary" | "secondary";
  role?: "default" | "cancel" | "destructive";
  icon?: string;
  disabled?: boolean;
  onPress?: () => void;
}
export function Button(props: ButtonProps) {
  return createElement("welt-button", props);
}

export interface PickerProps extends CommonProps {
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
  value: number; // epoch ms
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
