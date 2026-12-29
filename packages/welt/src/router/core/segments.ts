import { isForbiddenKey } from "./safety.js";
import { RouteTreeError, type RenderMode, type RouteSegment } from "./types.js";

const VALID_MODES: ReadonlySet<string> = new Set(["static", "server", "client", "api"]);
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface ParsedSuffix {
  readonly base: string;
  readonly mode?: RenderMode;
}

export function parseModeSuffix(name: string, file?: string): ParsedSuffix {
  const plusIdx = name.lastIndexOf("+");
  if (plusIdx <= 0) {
    return { base: name };
  }
  const suffix = name.slice(plusIdx + 1);
  if (!VALID_MODES.has(suffix)) {
    throw new RouteTreeError(
      "WELT_ERR_ROUTE_MODE",
      `Unknown render mode "+${suffix}" in "${name}". Use +static, +server, +client, or +api.`,
      file,
    );
  }
  return {
    base: name.slice(0, plusIdx),
    mode: suffix as RenderMode,
  };
}

export function isGroupSegment(segment: string): string | null {
  if (segment.startsWith("(") && segment.endsWith(")") && segment.length > 2) {
    return segment.slice(1, -1);
  }
  return null;
}

export function parseSegmentToken(token: string, file?: string): RouteSegment {
  if (token.startsWith("[[...") && token.endsWith("]]")) {
    const name = token.slice(5, -2);
    validateParamName(name, token, file);
    return { kind: "rest", name, optional: true };
  }
  if (token.startsWith("[...") && token.endsWith("]")) {
    const name = token.slice(4, -1);
    validateParamName(name, token, file);
    return { kind: "rest", name, optional: false };
  }
  if (token.startsWith("[[") && token.endsWith("]]")) {
    const name = token.slice(2, -2);
    validateParamName(name, token, file);
    return { kind: "optional", name };
  }
  if (token.startsWith("[") && token.endsWith("]")) {
    const name = token.slice(1, -1);
    validateParamName(name, token, file);
    return { kind: "param", name };
  }
  if (token.includes("[") || token.includes("]")) {
    throw new RouteTreeError(
      "WELT_ERR_ROUTE_SEGMENT",
      `Invalid route segment "${token}". Parameters must occupy the full segment.`,
      file,
    );
  }
  return { kind: "static", value: token };
}

function validateParamName(name: string, token: string, file?: string): void {
  if (!PARAM_NAME_RE.test(name) || isForbiddenKey(name)) {
    throw new RouteTreeError(
      "WELT_ERR_ROUTE_PARAM",
      `Invalid parameter name "${name}" in segment "${token}".`,
      file,
    );
  }
}

export function parsePathToSegments(path: string, file?: string): readonly RouteSegment[] {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  if (!trimmed) return [];
  const parts = trimmed.split("/").filter(Boolean);
  const segments: RouteSegment[] = [];
  for (const part of parts) {
    if (isGroupSegment(part) !== null) continue;
    segments.push(parseSegmentToken(part, file));
  }
  validateSegmentSequence(segments, file);
  return segments;
}

export function validateSegmentSequence(
  segments: readonly RouteSegment[],
  file?: string,
): void {
  const seenParams = new Set<string>();
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (seg.kind === "rest" && i !== segments.length - 1) {
      throw new RouteTreeError(
        "WELT_ERR_ROUTE_REST",
        `Rest segment "[...${seg.name}]" must be the final segment.`,
        file,
      );
    }
    if (seg.kind !== "static") {
      if (seenParams.has(seg.name)) {
        throw new RouteTreeError(
          "WELT_ERR_ROUTE_DUP_PARAM",
          `Duplicate parameter name "${seg.name}" in route.`,
          file,
        );
      }
      seenParams.add(seg.name);
    }
  }
}

export function formatSegmentsPattern(segments: readonly RouteSegment[]): string {
  if (segments.length === 0) return "/";
  const parts = segments.map((s) => {
    switch (s.kind) {
      case "static":
        return s.value;
      case "param":
        return `[${s.name}]`;
      case "optional":
        return `[[${s.name}]]`;
      case "rest":
        return s.optional ? `[[...${s.name}]]` : `[...${s.name}]`;
    }
  });
  return "/" + parts.join("/");
}
