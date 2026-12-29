import { createElement, type ReactNode } from "react";
import type { WeltStyleObject } from "./wire.js";

export interface SpringTransition {
  readonly kind: "spring";
  readonly response: number;
  readonly damping: number;
}

export type TimingEasing =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | readonly [number, number, number, number];

export interface TimingTransition {
  readonly kind: "timing";
  readonly duration: number; // milliseconds
  readonly easing: TimingEasing;
}

export interface ImmediateTransition {
  readonly kind: "none";
}

export type MotionTransition = SpringTransition | TimingTransition | ImmediateTransition;

export function spring(options?: { readonly response?: number; readonly damping?: number }): SpringTransition {
  return {
    kind: "spring",
    response: options?.response ?? 0.35,
    damping: options?.damping ?? 0.825,
  };
}

export function timing(options?: {
  readonly duration?: number;
  readonly easing?: TimingEasing;
}): TimingTransition {
  return {
    kind: "timing",
    duration: options?.duration ?? 250,
    easing: options?.easing ?? "easeOut",
  };
}

export interface MotionTarget {
  readonly opacity?: number;
  readonly translateX?: number;
  readonly translateY?: number;
  readonly scale?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly rotateDeg?: number;
  readonly borderRadius?: number;
  readonly transition?: MotionTransition;
}

export type AnimatedPropertyName =
  | "opacity"
  | "translateX"
  | "translateY"
  | "scaleX"
  | "scaleY"
  | "rotateDeg"
  | "borderRadius";

export interface ScrollLinkBinding {
  readonly sourceTestID?: string;
  readonly sourceSlot?: number;
  readonly axis?: "x" | "y";
  readonly property: AnimatedPropertyName;
  readonly inputRange: readonly number[];
  readonly outputRange: readonly number[];
  readonly extrapolate?: "clamp" | "extend" | "identity";
}

export interface GestureLinkBinding {
  readonly gesture: "pan" | "pinch" | "rotate";
  readonly axis?: "x" | "y" | "scale" | "rotation";
  readonly property?: AnimatedPropertyName;
  readonly targetTestID?: string;
  readonly inputRange?: readonly number[];
  readonly outputRange?: readonly number[];
  readonly extrapolate?: "clamp" | "extend" | "identity";
  readonly rubberBand?: readonly [number, number];
  readonly snapBack?: MotionTransition;
}

export interface PanGestureEvent {
  readonly state: "began" | "changed" | "ended" | "cancelled" | "failed";
  readonly translationX: number;
  readonly translationY: number;
  readonly velocityX: number;
  readonly velocityY: number;
}

export interface PinchGestureEvent {
  readonly state: "began" | "changed" | "ended" | "cancelled" | "failed";
  readonly scale: number;
  readonly velocity: number;
}

export interface RotateGestureEvent {
  readonly state: "began" | "changed" | "ended" | "cancelled" | "failed";
  readonly rotation: number;
  readonly rotationDeg: number;
  readonly velocity: number;
}

export interface HoverGestureEvent {
  readonly state: "entered" | "moved" | "exited";
  readonly x: number;
  readonly y: number;
}

export interface DragGestureEvent {
  readonly phase: "start" | "move" | "end" | "cancel";
  readonly payload: string;
  readonly dropped?: boolean;
  readonly x?: number;
  readonly y?: number;
}

export interface DropGestureEvent {
  readonly payload: string;
  readonly sourceSlot?: number;
  readonly x: number;
  readonly y: number;
}

/** Loads a Cordwain `CWHT` v1 binary style table bundle into the native host once at startup. */
export function loadStyleBundle(bytes: Uint8Array): string | null {
  const g = globalThis as Record<string, unknown>;
  const fn = g["__weltLoadStyleBundle"] as ((b: Uint8Array) => string | null) | undefined;
  if (typeof fn === "function") {
    return fn(bytes);
  }
  return null;
}

/** Switches the native host root theme directly without re-rendering React. */
export function setHostTheme(themeId: number): void {
  const g = globalThis as Record<string, unknown>;
  const fn = g["__weltSetTheme"] as ((id: number) => void) | undefined;
  if (typeof fn === "function") {
    fn(themeId | 0);
  }
}

export interface ThemeProps {
  readonly themeId: number;
  readonly style?: WeltStyleObject | readonly (WeltStyleObject | false | null | undefined)[];
  readonly testID?: string;
  readonly children?: ReactNode;
}

/** Nested subtree theme container matching Cordwain `CWHT` v1 Section 5. */
export function Theme(props: ThemeProps) {
  return createElement("welt-view", {
    themeId: props.themeId,
    style: props.style,
    testID: props.testID,
    children: props.children,
  });
}
