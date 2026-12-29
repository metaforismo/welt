import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export type LinkingInput =
  | { readonly action: "openUrl"; readonly url: string }
  | { readonly action: "canOpenUrl"; readonly url: string }
  | { readonly action: "getInitialUrl" }
  | { readonly action: "onUrl"; readonly listener: (url: string) => void };

export function linking(input: { readonly action: "openUrl"; readonly url: string }): Promise<DeviceResult<boolean>>;
export function linking(input: { readonly action: "canOpenUrl"; readonly url: string }): Promise<DeviceResult<boolean>>;
export function linking(input: { readonly action: "getInitialUrl" }): Promise<DeviceResult<string | null>>;
export function linking(input: {
  readonly action: "onUrl";
  readonly listener: (url: string) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function linking(
  input: LinkingInput,
): Promise<DeviceResult<boolean | string | null>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "onUrl") {
    return subscribeDevice(
      "linking",
      "url",
      (payload) => {
        if (typeof payload["url"] === "string") input.listener(payload["url"]);
      },
      () => {
        if (typeof window === "undefined") {
          return deviceRefused("unavailable", "Window linking events are unavailable.");
        }
        const handler = (): void => input.listener(window.location.href);
        window.addEventListener("popstate", handler);
        window.addEventListener("hashchange", handler);
        return deviceOk(() => {
          window.removeEventListener("popstate", handler);
          window.removeEventListener("hashchange", handler);
        });
      },
    );
  }

  if (input.action === "getInitialUrl") {
    return invokeDevice<string | null>("linking", "getInitialUrl", {}, () =>
      typeof window !== "undefined" ? deviceOk(window.location.href) : deviceOk(null),
    );
  }

  if (input.action === "canOpenUrl") {
    return invokeDevice<boolean>("linking", "canOpenUrl", { url: input.url }, () => {
      try {
        const u = new URL(input.url);
        return deviceOk(u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:");
      } catch {
        return deviceOk(false);
      }
    });
  }

  return invokeDevice<boolean>("linking", "openUrl", { url: input.url }, () => {
    if (typeof window === "undefined" || typeof window.open !== "function") {
      return deviceRefused("unavailable", "Cannot open URL in this environment.");
    }
    try {
      const u = new URL(input.url);
      if (u.protocol !== "http:" && u.protocol !== "https:" && u.protocol !== "mailto:") {
        return deviceRefused("denied", `Unsupported URL scheme "${u.protocol}".`);
      }
      window.open(u.toString(), "_blank", "noopener,noreferrer");
      return deviceOk(true);
    } catch {
      return deviceRefused("error", `Invalid URL "${input.url}".`);
    }
  });
}
