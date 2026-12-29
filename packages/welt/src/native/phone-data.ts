import { createClientDeferredRegistry, hydrateDeferredValues } from "../runtime/deferred.js";

export type Fields = { entries(): IterableIterator<[string, unknown]>; hasFile?: boolean };

export function encodeFields(fields: Fields) {
  const pairs: string[] = [];
  for (const [name, value] of fields.entries()) {
    if (typeof value !== "string") throw Error("Files cannot be sent from the phone yet.");
    pairs.push(encodeURIComponent(name) + "=" + encodeURIComponent(value));
  }
  if (fields.hasFile) throw Error("Files cannot be sent from the phone yet.");
  return pairs.join("&").replace(/%20/g, "+");
}

type Values = Record<string, unknown>;
type Options = { server: string; buildId?: string; fetch?: typeof fetch; onExternal?: (to: string) => void };

export function createPhoneData({ server, buildId, fetch = globalThis.fetch, onExternal }: Options) {
  const headers = { "x-welt-app": buildId || "welt" };
  async function send(address: string, init: RequestInit) {
    try {
      return await fetch(server + address, init);
    } catch {
      throw Error("The server could not be reached.");
    }
  }
  async function load(address: string, signal?: AbortSignal): Promise<Values> {
    const response = await send(address + (address.includes("?") ? "&" : "?") + "_welt_data=1", {
      method: "GET",
      signal,
      headers: { ...headers, "x-welt-data": "1", accept: "application/x-ndjson, application/json" },
    });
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
    const to = result.__weltRedirect;
    if (typeof to === "string" && (!/^\/(?!\/)/.test(to) || to.includes("\\"))) {
      onExternal?.(to);
      return { external: true };
    }
    return result as { actionData?: unknown; __weltRedirect?: string; external?: boolean };
  }
  return { load, submit };
}
