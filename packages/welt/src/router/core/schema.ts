import type { StandardSchemaIssue, StandardSchemaV1 } from "./types.js";
import { isForbiddenKey, safeRecord } from "./safety.js";

export type SchemaValidationResult<Output> =
  | { readonly ok: true; readonly value: Output }
  | { readonly ok: false; readonly issues: readonly StandardSchemaIssue[] };

export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== "object" || value === null) return false;
  const std = (value as Record<string, unknown>)["~standard"];
  if (typeof std !== "object" || std === null) return false;
  const rec = std as Record<string, unknown>;
  return rec.version === 1 && typeof rec.validate === "function";
}

function stripForbiddenDeep(value: unknown, depth = 0): unknown {
  if (depth > 16 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenDeep(item, depth + 1));
  }
  const src = value as Record<string, unknown>;
  const dst = safeRecord<unknown>();
  for (const key of Object.keys(src)) {
    if (isForbiddenKey(key)) continue;
    dst[key] = stripForbiddenDeep(src[key], depth + 1);
  }
  return dst;
}

export async function validateWithSchema<Output>(
  schema: StandardSchemaV1<unknown, Output> | undefined,
  input: unknown,
): Promise<SchemaValidationResult<Output>> {
  const clean = stripForbiddenDeep(input);
  if (!schema) {
    return { ok: true, value: clean as Output };
  }
  const result = await schema["~standard"].validate(clean);
  if (result.issues && result.issues.length > 0) {
    return { ok: false, issues: result.issues };
  }
  return { ok: true, value: result.value as Output };
}

export function validateWithSchemaSync<Output>(
  schema: StandardSchemaV1<unknown, Output> | undefined,
  input: unknown,
): SchemaValidationResult<Output> {
  const clean = stripForbiddenDeep(input);
  if (!schema) {
    return { ok: true, value: clean as Output };
  }
  const result = schema["~standard"].validate(clean);
  if (result instanceof Promise) {
    return {
      ok: false,
      issues: [{ message: "Async schema validator cannot be evaluated synchronously." }],
    };
  }
  if (result.issues && result.issues.length > 0) {
    return { ok: false, issues: result.issues };
  }
  return { ok: true, value: result.value as Output };
}
