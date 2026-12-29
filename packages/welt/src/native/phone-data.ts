import { createClientDeferredRegistry, hydrateDeferredValues } from "../runtime/deferred.js";

import { createElement, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { network } from "../device/network.js";
import { files } from "../device/files.js";
import { createPhoneStore } from "./phone-store.js";
import { encodeFields, type Fields } from "./html.js";
class Unreachable extends Error {}

type Values = Record<string, unknown>;
export async function plainValues(values: Values): Promise<Values> {
  async function unwrap(value: unknown): Promise<unknown> {
    value = await value;
    if (Array.isArray(value)) return Promise.all(value.map(unwrap));
    if (value && typeof value === "object")
      return Object.fromEntries(
        await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await unwrap(v)])),
      );
    return value;
  }
  return (await unwrap(values)) as Values;
}

function screenStatus(appStoreId?: string, onExternal?: (to: string) => void) {
  const outdated = new Set<string>();
  function Update() {
    return createElement(
      "section",
      null,
      createElement("p", null, "Update the app to open this page."),
      appStoreId
        ? createElement(
            "button",
            { onClick: () => onExternal?.("https://apps.apple.com/app/id" + appStoreId) },
            "Update",
          )
        : null,
    );
  }
  const listeners = new Set<() => void>();
  const entries = new Map<string, { offline: boolean; savedAt: number }>();
  const custom = new Map<string, number>();
  const emit = () => listeners.forEach((f) => f());
  function subscribe(f: () => void) {
    listeners.add(f);
    return () => {
      listeners.delete(f);
    };
  }
  function Notice({ id, active, retry }: { id: string; active: boolean; retry: () => Promise<void> }) {
    const [ready, setReady] = useState(false);
    useEffect(() => setReady(true), []);
    const state = useSyncExternalStore(subscribe, () => entries.get(id));
    const hidden = useSyncExternalStore(subscribe, () => custom.has(id));
    const wasActive = useRef(active);
    const refresh = useRef(retry);
    refresh.current = retry;
    useEffect(() => {
      const back = !wasActive.current && active;
      wasActive.current = active;
      if (!active || !state) return;
      const ask = () => void refresh.current().catch(() => {});
      if (back) ask();
      if (!state.offline) return;
      const watch = network({
        action: "watch",
        listener: (s) => {
          if (s.connected) ask();
        },
      });
      if (watch.ok) return watch.value;
    }, [active, state]);
    if (!ready || !state || hidden) return null;
    const date = new Date(state.savedAt);
    const when =
      date.toDateString() === new Date().toDateString()
        ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
        : date.toLocaleDateString();
    return createElement(
      "small",
      { role: "status", style: { color: "secondaryLabel" } },
      (state.offline ? "Offline." : "Could not update.") + " Last updated " + when + ".",
    );
  }
  return {
    Notice,
    outdated,
    Update,
    subscribe,
    get: (id: string) => entries.get(id),
    delete(id: string) {
      outdated.delete(id);
      if (entries.delete(id)) emit();
    },
    failed(id: string, savedAt: number, error: unknown) {
      entries.set(id, { offline: error instanceof Unreachable, savedAt });
      emit();
    },
    custom(id: string) {
      custom.set(id, (custom.get(id) ?? 0) + 1);
      emit();
      return () => {
        const n = custom.get(id)! - 1;
        if (n) custom.set(id, n);
        else custom.delete(id);
        emit();
      };
    },
  };
}

type Page = () => Promise<{ phoneCache?: boolean }>;
type Options = {
  build?: number;
  versions?: Record<string, number>;
  appStoreId?: string;
  store?: ReturnType<typeof createPhoneStore>;
  staticAnswers?: Record<string, () => Promise<Values>>;
  server: string;
  buildId?: string;
  fetch?: typeof fetch;
  onExternal?: (to: string) => void;
};

export function appData(
  build: number,
  staticAnswers: Options["staticAnswers"],
  versions: Record<string, number>,
  appStoreId?: string,
) {
  const store = createPhoneStore({ files, now: Date.now, build });
  return {
    createPhoneData: (options: Options) =>
      createPhoneData({ ...options, staticAnswers, store, build, versions, appStoreId }),
  };
}

export function createPhoneData({
  build = Date.now(),
  versions,
  appStoreId,
  store,
  staticAnswers,
  server,
  buildId,
  fetch = globalThis.fetch,
  onExternal,
}: Options) {
  const status = screenStatus(appStoreId, onExternal);
  const incompatible = new Set<string>();
  const headers = { "x-welt-app": buildId || "welt" };
  async function send(address: string, init: RequestInit) {
    try {
      return await fetch(server + address, init);
    } catch {
      throw new Unreachable("The server could not be reached.");
    }
  }
  async function request(
    address: string,
    key: string,
    version: number,
    signal?: AbortSignal,
    page?: Page,
  ): Promise<Values> {
    const response = await send(address + (address.includes("?") ? "&" : "?") + "_welt_data=1", {
      method: "GET",
      signal,
      headers: { ...headers, "x-welt-data": "1", accept: "application/x-ndjson, application/json" },
    });
    if (Number(response.headers.get("x-welt-phone-data")) > version) {
      incompatible.add(address);
      status.delete(key);
      void store?.forget(address);
      if (!signal?.aborted) status.outdated.add(key);
      return {};
    }
    if (store && response.headers.get("x-welt-shared") === "0") void store.forget(address);
    const values = await parse(response, address);
    if (!signal?.aborted) {
      incompatible.delete(address);
      status.delete(key);
    }
    if (store && response.headers.get("x-welt-shared") === "1") {
      void Promise.all([plainValues(values), page?.()])
        .then(([plain, route]) => {
          if (!signal?.aborted)
            return store.put(address, {
              headers: response.headers,
              status: response.status,
              values: plain,
              route,
            });
        })
        .catch(() => {});
    }
    return values;
  }
  async function parse(response: Response, address: string): Promise<Values> {
    const type = response.headers.get("content-type") ?? "";
    const invalid = Error("Invalid response " + response.status + " for " + address);
    const registry = createClientDeferredRegistry();
    let initial: Values | undefined;
    const pending = new Set<string>();
    function line(text: string, json = false) {
      if (!text.trim()) return;
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        throw invalid;
      }
      if (!msg || typeof msg !== "object") throw invalid;
      const to = json ? msg.__weltRedirect : msg.type === "redirect" ? msg.to : null;
      if (typeof to === "string") throw { [Symbol.for("welt.redirect")]: true, to };
      if ((msg.error && msg.type !== "defer") || response.status >= 400) {
        if (response.status === 404 || msg.error?.status === 404) throw { [Symbol.for("welt.notFound")]: true };
        throw Error(msg.error?.message || invalid.message);
      }
      if (!initial && (json || msg.type === "initial") && msg.loaderData && typeof msg.loaderData === "object") {
        initial = hydrateDeferredValues(msg.loaderData, {
          ...registry,
          get(id) {
            pending.add(id);
            return registry.get(id);
          },
        }) as Values;
      } else if (!json && msg.type === "defer" && pending.delete(msg.id)) {
        if (msg.ok) registry.resolve(msg.id, msg.value);
        else registry.reject(msg.id, String(msg.error));
      } else throw invalid;
    }
    if (type.includes("application/json")) line(await response.text(), true);
    else if (type.includes("application/x-ndjson")) {
      const reader = response.body?.getReader?.();
      if (!reader) {
        for (const row of (await response.text()).split("\n")) line(row);
      } else {
        const decoder = new TextDecoder();
        let buffer = "";
        async function read() {
          const { done, value } = await reader!.read();
          const rows = (buffer + decoder.decode(value, { stream: !done })).split("\n");
          buffer = done ? "" : rows.pop()!;
          for (const row of rows) line(row);
          return !done;
        }
        while (!initial && (await read())) {}
        if (initial) {
          void (async () => {
            try {
              while (await read()) {}
            } catch {
              await reader.cancel().catch(() => {});
            } finally {
              for (const id of pending) registry.reject(id, invalid.message);
            }
          })();
          return initial;
        }
      }
    }
    if (!initial || pending.size) throw invalid;
    return initial;
  }
  async function load(
    address: string,
    signal?: AbortSignal,
    update?: (values: Values) => void,
    page?: Page,
    fresh = false,
    key = address,
    routeId = "",
  ) {
    async function fetchPage() {
      return request(address, key, versions?.[routeId] ?? 1, signal, page);
    }
    if (incompatible.has(address)) {
      try {
        return await fetchPage();
      } catch {
        status.outdated.add(key);
        return {};
      }
    }
    if (fresh && server) {
      const previous = status.get(key);
      try {
        return await fetchPage();
      } catch (error) {
        if (previous && !signal?.aborted) status.failed(key, previous.savedAt, error);
        throw error;
      }
    }
    const saved = await store?.get(address);
    const builtin = staticAnswers?.[address];
    if (saved || builtin) {
      const initial = saved?.values ?? (await builtin!());
      if (server)
        void fetchPage()
          .then(plainValues)
          .then((next) => {
            if (status.outdated.has(key) || JSON.stringify(next) !== JSON.stringify(initial)) update?.(next);
          })
          .catch((error) => {
            if (!signal?.aborted) status.failed(key, saved?.savedAt ?? build, error);
          });
      return initial;
    }
    if (!server) throw { [Symbol.for("welt.notFound")]: true };
    return fetchPage();
  }
  async function submit(address: string, fields: Fields) {
    if (!/^\/(?!\/)/.test(address) || address.includes("\\")) throw Error("Invalid form address.");
    const response = await send(address, {
      method: "POST",
      body: encodeFields(fields),
      headers: {
        ...headers,
        "x-welt-action": "1",
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
      },
    });
    const invalid = Error("Invalid response " + response.status + " for " + address);
    let result;
    try {
      result = JSON.parse(await response.text());
    } catch {
      throw invalid;
    }
    if (!result || typeof result !== "object" || result.error || response.status >= 400)
      throw Error(result?.error?.message || invalid.message);
    void store?.forget(address);
    const to = result.__weltRedirect;
    if (typeof to === "string" && (!/^\/(?!\/)/.test(to) || to.includes("\\"))) {
      onExternal?.(to);
      return { external: true, actionData: undefined, __weltRedirect: undefined };
    }
    return result as { actionData?: unknown; __weltRedirect?: string; external?: boolean };
  }
  return { load, submit, status };
}
