import { isForbiddenKey } from "./safety.js";
import { parsePathToSegments } from "./segments.js";

/**
 * Generated type map augmented by `welt types` in `.welt/routes.d.ts`.
 * Keys are route full patterns (e.g. "/posts/[id]") and values describe
 * params, search, loader data, and action data.
 */
export interface RouteTypeRegistry {}

export type RegisteredPath = keyof RouteTypeRegistry extends never
  ? string
  : keyof RouteTypeRegistry & string;

export type ParamsFor<Path extends string> = Path extends keyof RouteTypeRegistry
  ? RouteTypeRegistry[Path] extends { readonly params: infer P }
    ? { readonly [K in keyof P]: P[K] extends string ? string | number : P[K] | number | undefined }
    : Readonly<Record<string, string | number | undefined>>
  : Readonly<Record<string, string | number | undefined>>;

type RequiredKeys<T> = {
  [K in keyof T]-?: Record<never, never> extends Pick<T, K> ? never : K;
}[keyof T];

export type SearchValue = string | number | boolean | readonly string[] | undefined;

export type HrefParamsArg<Path extends string> = keyof RouteTypeRegistry extends never
  ? [params?: Readonly<Record<string, string | number | undefined>>, search?: Readonly<Record<string, SearchValue>>]
  : RequiredKeys<ParamsFor<Path>> extends never
    ? [params?: ParamsFor<Path>, search?: Readonly<Record<string, SearchValue>>]
    : [params: ParamsFor<Path>, search?: Readonly<Record<string, SearchValue>>];

export function href<Path extends RegisteredPath>(
  pattern: Path,
  ...rest: HrefParamsArg<Path>
): string {
  const params = rest[0] as Readonly<Record<string, string | number | undefined>> | undefined;
  const search = rest[1] as Readonly<Record<string, SearchValue>> | undefined;
  const segments = parsePathToSegments(pattern);
  const parts: string[] = [];

  for (const seg of segments) {
    if (seg.kind === "static") {
      parts.push(encodeURIComponent(seg.value));
      continue;
    }
    const raw = params?.[seg.name];
    if (seg.kind === "param") {
      if (raw === undefined || raw === "") {
        throw new Error(`Missing required route parameter "${seg.name}" for "${pattern}".`);
      }
      parts.push(encodeURIComponent(String(raw)));
    } else if (seg.kind === "optional") {
      if (raw !== undefined && raw !== "") {
        parts.push(encodeURIComponent(String(raw)));
      }
    } else if (seg.kind === "rest") {
      const value = raw === undefined ? "" : String(raw);
      if (!value && !seg.optional) {
        throw new Error(`Missing required rest parameter "${seg.name}" for "${pattern}".`);
      }
      if (value) {
        for (const piece of value.split("/").filter(Boolean)) {
          parts.push(encodeURIComponent(piece));
        }
      }
    }
  }

  let out = "/" + parts.join("/");
  if (search) {
    const sp = new URLSearchParams();
    for (const key of Object.keys(search)) {
      if (isForbiddenKey(key)) continue;
      const val = search[key];
      if (val === undefined) continue;
      if (Array.isArray(val)) {
        for (const item of val) {
          sp.append(key, String(item));
        }
      } else {
        sp.set(key, String(val));
      }
    }
    const qs = sp.toString();
    if (qs) out += "?" + qs;
  }

  return out;
}
