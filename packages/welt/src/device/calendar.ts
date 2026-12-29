import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface CalendarEvent {
  readonly id: string;
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly notes?: string;
}

export type CalendarInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "listEvents"; readonly startMs?: number; readonly endMs?: number }
  | { readonly action: "createEvent"; readonly title: string; readonly startMs: number; readonly endMs: number; readonly notes?: string };

export function calendar(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function calendar(input: {
  readonly action: "listEvents";
  readonly startMs?: number;
  readonly endMs?: number;
}): Promise<DeviceResult<readonly CalendarEvent[]>>;
export function calendar(input: {
  readonly action: "createEvent";
  readonly title: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly notes?: string;
}): Promise<DeviceResult<CalendarEvent>>;
export function calendar(input: CalendarInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("calendar", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Calendar access requires native EKEventStore."),
  );
}
