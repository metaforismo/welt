import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export function review(): Promise<DeviceResult<void>> {
  return invokeDevice<void>("review", "request", {}, () =>
    deviceRefused("unavailable", "App Store review prompt is only available on native phone hosts."),
  );
}
