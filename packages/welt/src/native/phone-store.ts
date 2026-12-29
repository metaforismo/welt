import type { files as deviceFiles } from "../device/files.js";

type Route = { phoneCache?: boolean };
type Values = Record<string, unknown>;
type Answer = { headers: Headers; status: number; route?: Route; values: Values };
type Entry = { address: string; size: number; time: number; used: number; build: number };
type Options = { files: typeof deviceFiles; now: () => number; build: number; limit?: number };
const index = "welt-answers/index.json";
const max = 1024 * 1024;

export function mayKeep(headers: Headers, status: number, route: Route) {
  if (status !== 200 || headers.get("x-welt-shared") !== "1" || headers.has("set-cookie")) return false;
  const vary = headers.get("vary") ?? "";
  if (vary.split(",").some((name) => /^(cookie|authorization|\*)$/i.test(name.trim()))) return false;
  const directives = (headers.get("cache-control") ?? "").split(",").map((d) => d.trim());
  if (directives.some((d) => /^(private|no-store|no-cache)\b/i.test(d))) return false;
  return route.phoneCache === true || directives.some((d) => /^max-age\s*=\s*0*[1-9]\d*$/i.test(d));
}

// FNV-1a names the file. The address inside it is still checked on every read.
function file(address: string) {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(address))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return "welt-answers/" + hash.toString(16).padStart(16, "0") + ".json";
}
export function createPhoneStore({ files, now, build, limit = 20 * max }: Options) {
  const entries = new Map<string, Entry>();
  async function read(path: string) {
    const result = await files({ action: "read", path });
    if (result.ok) return JSON.parse(result.value);
  }
  async function restore() {
    const rows = await read(index);
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (
        typeof row?.address === "string" &&
        [row.size, row.time, row.used, row.build].every(Number.isFinite) &&
        row.size > 0
      )
        entries.set(row.address, row);
    }
  }
  const ready = restore().catch(() => {});
  async function get(address: string) {
    await ready;
    const entry = entries.get(address);
    if (!entry || entry.build !== build || entry.time < build) return;
    try {
      const data = await read(file(address));
      if (
        data?.address !== address ||
        data.build !== build ||
        data.time !== entry.time ||
        !data.values ||
        typeof data.values !== "object" ||
        Array.isArray(data.values)
      )
        return;
      entry.used = now();
      return { values: data.values as Values, savedAt: entry.time };
    } catch {
      return;
    }
  }
  async function remove(address: string) {
    if (entries.delete(address)) await files({ action: "delete", path: file(address) });
  }
  let tail = ready;
  function enqueue(change: () => Promise<void>) {
    tail = tail
      .then(async () => {
        for (const row of entries.values()) if (row.build !== build) await remove(row.address);
        await change();
        if (entries.size)
          await files({ action: "write", path: index, data: JSON.stringify([...entries.values()]) });
        else await files({ action: "delete", path: index });
      })
      .catch(() => {});
    return tail;
  }
  const forget = (address: string) => enqueue(() => remove(address));
  function put(address: string, { headers, status, values, route = {} }: Answer) {
    if (!mayKeep(headers, status, route))
      return headers.get("x-welt-shared") === "0" ? forget(address) : Promise.resolve();
    return enqueue(async () => {
      const time = now();
      const data = JSON.stringify({ address, time, build, values });
      const size = new TextEncoder().encode(data).length;
      if (size > max || size > limit) return;
      if (!(await files({ action: "write", path: file(address), data })).ok) return;
      entries.set(address, { address, size, time, used: time, build });
      const rows = [...entries.values()];
      let total = rows.reduce((sum, row) => sum + row.size, 0);
      if (total > limit) {
        for (const row of rows.sort((a, b) => a.used - b.used)) {
          await remove(row.address);
          total -= row.size;
          if (total <= limit * 0.8) break;
        }
      }
    });
  }
  const clear = () =>
    enqueue(async () => {
      for (const key of entries.keys()) await remove(key);
    });
  return { get, put, forget, clear };
}
