import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface KeyboardState {
  readonly visible: boolean;
  readonly height: number;
}

export type KeyboardInput =
  | { readonly action: "getState" }
  | { readonly action: "dismiss" }
  | { readonly action: "watch"; readonly listener: (state: KeyboardState) => void };

export function keyboard(input: { readonly action: "getState" }): Promise<DeviceResult<KeyboardState>>;
export function keyboard(input: { readonly action: "dismiss" }): Promise<DeviceResult<void>>;
export function keyboard(input: {
  readonly action: "watch";
  readonly listener: (state: KeyboardState) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function keyboard(
  input: KeyboardInput,
): Promise<DeviceResult<KeyboardState | void>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice("keyboard", "change", (p) => {
      const height = Number(p["height"] ?? 0);
      input.listener({ visible: height > 0, height });
    });
  }
  if (input.action === "dismiss") {
    return invokeDevice<void>("keyboard", "dismiss", {}, () => {
      if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      return deviceOk(undefined);
    });
  }
  return invokeDevice<KeyboardState>("keyboard", "getState", {}, () => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (vv) {
      const h = Math.max(0, window.innerHeight - vv.height);
      return deviceOk({ visible: h > 80, height: h > 80 ? h : 0 });
    }
    return deviceOk({ visible: false, height: 0 });
  });
}
